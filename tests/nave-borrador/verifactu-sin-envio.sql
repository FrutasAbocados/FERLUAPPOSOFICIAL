-- Modalidad sin envío, con la firma real: cada factura y cada evento nacen firmados, o no nacen.
set client_min_messages=warning;
create temp table programa(p text); insert into programa values (:'programa');
create function public.prueba_node(p_accion text, p_datos jsonb) returns jsonb language plpgsql as $$
declare r jsonb; begin
  create temp table if not exists salida(j text); truncate salida;
  execute format('copy salida from program %L', (select p from programa)||' '||p_accion||' '||replace(encode(convert_to(p_datos::text,'UTF8'),'base64'),E'\n',''));
  select j::jsonb into r from salida; return r;
end $$;
-- Solo se cambia el viaje por red; lo demás es lo que se publica.
create or replace function public.verifactu_firmar_remoto(p_registro jsonb) returns jsonb language plpgsql as $$
declare r jsonb; begin
  if current_setting('test.firma_rota', true) = '1' then raise exception 'No se ha podido firmar: prueba' using errcode='58000'; end if;
  r := public.prueba_node('firmar', p_registro); if r ? 'error' then raise exception '%', r; end if; return r;
end $$;
reset test.uid;
update app_settings set value='true' where key='facturacion_emision_propia_enabled';
do $$ begin
 perform set_config('test.firma_rota','1',false);
 begin perform verifactu_activar_sin_envio('pruebas','PRODUCTOR','12345678Z','Calle 1, Málaga'); assert false,'sin firma no se enciende'; exception when system_error then null; end;
 assert not exists (select 1 from verifactu_config) and not exists (select 1 from verifactu_cadena), 'nada a medias';
 perform set_config('test.firma_rota','',false);
 perform verifactu_activar_sin_envio('pruebas','PRODUCTOR','12345678Z','Calle 1, Málaga');
 assert (select modalidad='sin_envio' from verifactu_config) and (select count(*)=1 and max(tipo)='01' from verifactu_eventos), 'arranque';
 assert (select certificado_caduca > now()+interval '600 days' from verifactu_cadena), 'caducidad';
end $$;
insert into manager_contactos(id,nombre) values ('vf','Cliente VF');
insert into pedidos_wa_clientes(id,nombre,holded_contact_id,holded_doc_type) values ('00000000-0000-0000-0000-0000000000f1','Cliente VF','vf','invoice');
insert into facturacion_clientes(holded_contact_id,nombre_fiscal,tipo_identificacion,numero_identificacion,direccion,codigo_postal,poblacion,provincia,pais_codigo,origen,revisado_at,revisado_por)
 values ('vf','FISCAL & VF <SL>','NIF','B12345674','Calle 1','29640','Fuengirola','Málaga','ES','holded',now(),'00000000-0000-0000-0000-00000000000a');
insert into pedidos_wa(id,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid,(now() at time zone 'Europe/Madrid')::date-1,'confirmado','00000000-0000-0000-0000-0000000000f1' from generate_series(1,3) i;
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio)
 select ('00000000-0000-0000-0000-00000000f2'||right(id::text,2))::uuid,id,1,'Tomate',5,'kg',2 from pedidos_wa where id::text like '%0000f1__';
select count(facturacion_crear_borrador_desde_pedido_internal(id)) from pedidos_wa where id::text like '%0000f1__';
create function pg_temp.vf(i int, c numeric) returns jsonb language sql as $$
 select pedidos_wa_nave_guardar(('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid,
  jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-00000000f2'||lpad(i::text,2,'0'),'cantidad',c)),
  coalesce((select n.veces from pedidos_wa_nave n where n.pedido_id=('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid),0)) $$;
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ declare j jsonb; antes int; docs int; begin
 j := pg_temp.vf(1,5);
 assert j->'verifactu'->>'qr' like 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQRNoVerifactu?nif=B22560510&numserie=F2027-%' and j->'verifactu'->>'modalidad'='sin_envio', 'QR: '||j::text;
 perform pg_temp.vf(1,4); -- corrección: rectificativa firmada
 assert (select count(*)=2 and bool_and(xml like '%<ds:SignatureValue%') and bool_and(xml like '%TipoUsoPosibleSoloVerifactu>N<%') and bool_and(xml like '%Version>1.1.0<%') from verifactu_registros), 'firmadas';
 assert not exists (select 1 from verifactu_envios), 'sin cola hacia Hacienda';
 -- Sin firma: ni factura, ni registro, ni número gastado.
 select siguiente into antes from facturacion_series where clase='factura'; select count(*) into docs from facturacion_documentos;
 perform set_config('test.firma_rota','1',false);
 begin j := pg_temp.vf(2,3); assert j->>'numero' is null, 'factura sin firmar: '||j::text; exception when system_error then null; end;
 perform set_config('test.firma_rota','',false);
 assert (select siguiente from facturacion_series where clase='factura')=antes and (select count(*) from facturacion_documentos)=docs and (select count(*) from verifactu_registros)=2, 'todo o nada';
 j := pg_temp.vf(2,3); assert j->>'numero' is not null, 'al volver la firma se emite';
 begin update verifactu_eventos set xml='x'; assert false,'inalterable'; exception when object_not_in_prerequisite_state then null; end;
 begin delete from verifactu_eventos; assert false,'inalterable'; exception when object_not_in_prerequisite_state then null; end;
end $$;
reset test.uid;
do $$ declare t jsonb; h jsonb; n int; e jsonb; begin
 -- Lo guardado pasa la comprobación completa, y queda apuntada.
 t := verifactu_tramo('facturas'); h := prueba_node('comprobar', t->'filas'); assert jsonb_array_length(t->'filas')=3 and h='[]', 'facturas: '||h::text;
 perform verifactu_comprobado('facturas',3,1,3,h);
 t := verifactu_tramo('eventos'); h := prueba_node('comprobar', t->'filas'); assert jsonb_array_length(t->'filas')=2 and h='[]', 'eventos: '||h::text;
 perform verifactu_comprobado('eventos',2,1,2,h);
 assert (select string_agg(tipo,',' order by seq)='01,03,05' from verifactu_eventos), 'eventos';
 assert jsonb_array_length(verifactu_tramo('facturas',null,null,0,2)->'filas')=2 and jsonb_array_length(verifactu_tramo('facturas',null,null,2,2)->'filas')=1, 'por tandas';
 assert verifactu_tramo('facturas',current_date+2)->'filas'='[]', 'fechas';
 -- Resumen: ahora no toca; cuando toca, cuenta lo ocurrido.
 assert verifactu_resumen() is null, 'aún no';
 alter table verifactu_eventos disable trigger verifactu_eventos_inalterables; update verifactu_eventos set creado_at=creado_at-interval '5 hours'; alter table verifactu_eventos enable trigger verifactu_eventos_inalterables;
 assert verifactu_resumen()=4 and verifactu_resumen() is null, 'uno y no más';
 select registro->'datos' into e from verifactu_eventos where seq=4;
 assert e->>'altas'='3' and jsonb_array_length(e->'tipos')=3 and e->'inicial'->>'huella'=(select huella from verifactu_registros where seq=1) and e->>'hasta_seq'='3', e::text;
 -- Alguien con acceso a la base cambia un registro: se detecta antes de la siguiente factura y no se para de facturar.
 alter table verifactu_registros disable trigger verifactu_registros_inalterables;
 update verifactu_registros set registro=jsonb_set(registro,'{importe_total}','"1.00"') where seq=3;
 alter table verifactu_registros enable trigger verifactu_registros_inalterables;
 h := prueba_node('comprobar', verifactu_tramo('facturas')->'filas');
 assert (select string_agg(x->>'tipo',',')='01,02' from jsonb_array_elements(h) x), 'detecta: '||h::text;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert pg_temp.vf(3,1)->>'numero' is not null, 'sigue facturando';
 perform set_config('test.uid','',false);
 assert (select tipo='04' from verifactu_eventos where seq=5) and (select alarma_seq=3 from verifactu_comprobaciones where que='facturas') and (select count(*)=1 from notificaciones where tipo='verifactu_alarma'), 'alarma';
 -- La alarma no se quita mirando solo lo estropeado; sí cuando lo posterior está bien.
 perform verifactu_comprobado('facturas',3,1,3,h); assert (select alarma_seq=3 from verifactu_comprobaciones where que='facturas') and (select count(*)=1 from notificaciones where tipo='verifactu_alarma'), 'sigue, sin repetir aviso';
 h := prueba_node('comprobar', verifactu_tramo('facturas')->'filas'); assert (select bool_and((x->>'seq')::int=3) from jsonb_array_elements(h) x), h::text;
 -- Una revisión a medias (solo lo posterior, o con saltos) no apaga la alarma.
 perform verifactu_comprobado('facturas',1,4,4,'[]'); perform verifactu_comprobado('facturas',2,1,4,'[]'); perform verifactu_comprobado('facturas',0,0,0,'[]');
 assert (select alarma_seq=3 from verifactu_comprobaciones where que='facturas'), 'a medias no se quita';
 perform verifactu_comprobado('facturas',4,1,4,h); assert (select alarma_seq is null from verifactu_comprobaciones where que='facturas'), 'se quita';
 h := prueba_node('comprobar', verifactu_tramo('eventos')->'filas'); assert h='[]', 'la cadena de eventos, bien: '||h::text;
end $$;
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ begin
 begin perform verifactu_exportar('facturas',current_date-1,current_date+1); assert false,'equipo no'; exception when insufficient_privilege then null; end;
 begin perform verifactu_cadena_ver('facturas'); assert false,'equipo no'; exception when insufficient_privilege then null; end;
end $$;
set test.uid = '00000000-0000-0000-0000-00000000000a';
do $$ declare e jsonb; v jsonb; n int; begin
 v := verifactu_exportar('facturas',current_date-1,current_date+1);
 assert jsonb_array_length(v)=4 and v->0->>'xml' like '<sum1:RegistroAlta%' and v->0->>'nombre' like '00000001-alta-F2027-%.xml' and v->3->>'xml'=(select xml from verifactu_registros where seq=4), 'exporta facturas';
 select registro->'datos' into e from verifactu_eventos where tipo='08'; assert e->>'altas'='4' and e->>'numero'='4', e::text;
 select max(seq) into n from verifactu_eventos;
 assert jsonb_array_length(verifactu_exportar('eventos',current_date-1,current_date+1))=n, 'exporta eventos';
 assert (select count(*)=1 from verifactu_eventos where tipo='09'), 'y lo apunta';
 assert verifactu_exportar('facturas',current_date+5,current_date+6)='[]' and (select count(*)=1 from verifactu_eventos where tipo='08'), 'vacío sin apuntar';
 v := verifactu_cadena_ver('facturas'); assert jsonb_array_length(v)=4 and (select bool_and((x->>'enlaza')::boolean and (x->>'en_hora')::boolean) from jsonb_array_elements(v) x), v::text;
 assert jsonb_array_length(verifactu_cadena_ver('facturas',3))=2, 'hacia atrás';
 v := verifactu_estado(); assert v->>'modalidad'='sin_envio' and v->'sistema'->>'version'='1.1.0' and v->'comprobaciones'->'facturas'->>'registros'='4' and v->>'pendientes'='0', v::text;
end $$;
reset test.uid;
do $$ declare h jsonb; begin
 perform verifactu_evento_otros('Prueba'); perform verifactu_pasar_a_envio();
 assert (select modalidad='con_envio' from verifactu_config) and (select tipo='02' from verifactu_eventos order by seq desc limit 1), 'fin';
 h := prueba_node('comprobar', verifactu_tramo('eventos')->'filas'); assert h='[]', h::text;
 assert not exists (select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'verifactu%' and has_function_privilege('anon',p.oid,'execute')), 'anon nada';
 assert not has_function_privilege('authenticated','verifactu_evento(text,jsonb,text)','execute') and not has_function_privilege('authenticated','verifactu_comprobado(text,int,bigint,bigint,jsonb)','execute')
  and not has_function_privilege('service_role','verifactu_activar_sin_envio(text,text,text,text)','execute') and not has_function_privilege('service_role','verifactu_pasar_a_envio()','execute'), 'permisos';
end $$;
select 'verifactu-sin-envio ok' as resultado;
