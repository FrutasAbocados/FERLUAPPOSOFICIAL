-- VERI*FACTU: apagado no cambia nada; encendido, cada factura y rectificativa deja su registro encadenado.
do $$ begin
 assert (select count(*) from verifactu_registros)=0 and not exists (select 1 from facturacion_documentos where documento ? 'verifactu'), 'apagado: ni registros ni QR';
 -- Huella: ejemplo oficial de la AEAT (primer registro).
 assert (select huella from facturacion_verifactu_hash_alta('89890001K','12345678/G33','2024-01-01','F1',12.35,123.45,'','2024-01-01T19:20:30+01:00'))
  ='3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60', 'huella oficial';
 assert verifactu_fecha_hora('2027-01-14 23:30:05+00')='2027-01-15T00:30:05+01:00' and verifactu_fecha_hora('2027-07-01 10:00:00+00')='2027-07-01T12:00:00+02:00', 'hora de Madrid';
end $$;
reset test.uid;
update app_settings set value='true' where key='facturacion_emision_propia_enabled';
select verifactu_activar('pruebas','PRODUCTOR DE PRUEBA','12345678Z','Calle Inventada 1, Málaga') is not null as activado;
insert into manager_contactos(id,nombre) values ('vf','Cliente VF');
insert into pedidos_wa_clientes(id,nombre,holded_contact_id,holded_doc_type) values ('00000000-0000-0000-0000-0000000000f1','Cliente VF','vf','invoice');
insert into facturacion_clientes(holded_contact_id,nombre_fiscal,tipo_identificacion,numero_identificacion,direccion,codigo_postal,poblacion,provincia,pais_codigo,origen,revisado_at,revisado_por)
 values ('vf','FISCAL VF SL','NIF','B12345674','Calle 1','29640','Fuengirola','Málaga','ES','holded',now(),'00000000-0000-0000-0000-00000000000a');
insert into pedidos_wa(id,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid,(now() at time zone 'Europe/Madrid')::date-1,'confirmado','00000000-0000-0000-0000-0000000000f1' from generate_series(1,3) i;
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio)
 select ('00000000-0000-0000-0000-00000000f2'||right(id::text,2))::uuid,id,1,'Tomate',5,'kg',2 from pedidos_wa where id::text like '%0000f1__';
select count(facturacion_crear_borrador_desde_pedido_internal(id)) from pedidos_wa where id::text like '%0000f1__';
create function pg_temp.vf(i int, c numeric) returns jsonb language sql as $$
 select pedidos_wa_nave_guardar(('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid,
  jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-00000000f2'||lpad(i::text,2,'0'),'cantidad',c)),
  coalesce((select n.veces from pedidos_wa_nave n where n.pedido_id=('00000000-0000-0000-0000-00000000f1'||lpad(i::text,2,'0'))::uuid),0)) $$;
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ declare j jsonb; n text; r jsonb; antes int; begin
 j := pg_temp.vf(1,5); n := j->>'numero';
 assert n like 'F2027-%', j::text;
 assert j->'verifactu'->>'qr' = 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B22560510&numserie='||n||'&fecha='||to_char((now() at time zone 'Europe/Madrid')::date,'DD-MM-YYYY')||'&importe=10.40', 'QR al imprimir: '||j::text;
 select registro into strict r from verifactu_registros where seq=1;
 assert r->>'tipo'='F1' and r->'anterior'='null'::jsonb and r->'destinatario'->>'nif'='B12345674' and r->>'importe_total'='10.40' and r->>'cuota_total'='0.40', r::text;
 -- Corregir el peso el mismo día: la factura queda igual y sale una rectificativa.
 perform pg_temp.vf(1,4);
 assert (select total from facturacion_documentos where numero=n)=10.40, 'la registrada no cambia';
 select registro into strict r from verifactu_registros where seq=2;
 assert r->>'tipo'='R1' and r->'rectifica'->>'numero'=n and r->>'importe_total'='-2.08', r::text;
 perform pg_temp.vf(2,3);
 assert (select count(*)=3 and max(seq)=3 from verifactu_registros) and (select count(*)=3 from verifactu_envios where estado='pendiente'), 'uno por factura';
 -- Cadena: cada huella se recalcula con la anterior.
 assert not exists (select 1 from (select v.*, lag(v.huella) over (order by seq) as previa from verifactu_registros v) x
  cross join lateral facturacion_verifactu_hash_alta(x.registro->>'nif',x.registro->>'numero',to_date(x.registro->>'fecha','DD-MM-YYYY'),x.registro->>'tipo',
   (x.registro->>'cuota_total')::numeric,(x.registro->>'importe_total')::numeric,x.previa,x.registro->>'generado') h
  where h.huella<>x.huella or x.registro->'anterior'->>'huella' is distinct from x.previa), 'cadena';
 -- Si el registro no puede existir, la factura tampoco y no gasta número.
 select siguiente into antes from facturacion_series where clase='factura';
 update facturacion_clientes set numero_identificacion='B00', revisado_at=now(), revisado_por='00000000-0000-0000-0000-00000000000a' where holded_contact_id='vf';
 begin j := pg_temp.vf(3,1); assert j->>'numero' is null, 'NIF malo no factura: '||j::text; exception when invalid_parameter_value then assert sqlerrm like '%NIF%', sqlerrm; end;
 assert (select siguiente from facturacion_series where clase='factura')=antes and (select count(*) from verifactu_registros)=3, 'ni número ni registro';
 begin update verifactu_registros set huella=repeat('A',64); assert false,'inalterable'; exception when object_not_in_prerequisite_state then null; end;
 begin delete from verifactu_registros; assert false,'inalterable'; exception when object_not_in_prerequisite_state then null; end;
 begin perform verifactu_activar('produccion','OTRO','12345678Z','Calle 1'); assert false,'dos veces'; exception when raise_exception then null; end;
end $$;
do $$ begin
 assert not has_function_privilege('authenticated','verifactu_activar(text,text,text,text)','execute') and not has_function_privilege('service_role','verifactu_activar(text,text,text,text)','execute'), 'solo el propietario';
 assert not has_table_privilege('authenticated','verifactu_registros','insert') and not has_table_privilege('anon','verifactu_registros','select'), 'permisos';
end $$;
select 'verifactu ok' as resultado;
