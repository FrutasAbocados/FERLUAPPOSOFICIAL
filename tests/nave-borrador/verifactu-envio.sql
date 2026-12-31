-- Cola de envío: sigue a verifactu.sql, que deja 3 registros pendientes.
reset test.uid;
do $$ declare l jsonb; n bigint; r jsonb; ant text; begin
 assert has_function_privilege('service_role','verifactu_lote()','execute') and not has_function_privilege('authenticated','verifactu_lote()','execute')
  and not has_function_privilege('authenticated','verifactu_guardar_respuesta(jsonb,text,int)','execute') and not has_function_privilege('anon','verifactu_estado()','execute'), 'permisos';
 l := verifactu_lote();
 assert jsonb_array_length(l->'filas')=3 and l->>'entorno'='pruebas' and l->>'incidencia'='false', l::text;
 assert verifactu_lote() is null, 'reservado: no sale dos veces';
 perform verifactu_fallo('Hacienda no responde'), verifactu_fallo('Hacienda no responde');
 assert (select fallos=2 and proximo_at<=now()+interval '1 hour' and fallando_desde is not null from verifactu_emisor), 'fallo';
 assert (select count(*)=3 from verifactu_envios where estado='pendiente'), 'nada se pierde';
 update verifactu_emisor set proximo_at=now();
 l := verifactu_lote(); assert l->>'incidencia'='true', 'avisa de la incidencia';
 assert verifactu_guardar_respuesta('[{"seq":1,"estado":"aceptado"},{"seq":2,"estado":"rechazado","codigo":"1110","detalle":"NIF no censado"}]','CSV1',60)=2, 'dos contestados';
 assert (select estado='pendiente' from verifactu_envios where seq=3) and (select fallos=0 and fallando_desde is null and proximo_at>now()+interval '50 seconds' from verifactu_emisor), 'el no contestado sigue';
 begin perform verifactu_corregir(2,'FISCAL BUENO SL','B12345674'); assert false,'sin sesión'; exception when insufficient_privilege then null; end;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 begin perform verifactu_estado(); assert false,'equipo no'; exception when insufficient_privilege then null; end;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 assert (verifactu_estado()->'rechazados'->0->>'codigo')='1110' and verifactu_estado()->>'pendientes'='1', verifactu_estado()::text;
 begin perform verifactu_corregir(1,'FISCAL BUENO SL','B12345674'); assert false,'aceptado no se corrige'; exception when object_not_in_prerequisite_state then null; end;
 begin perform verifactu_corregir(2,'FISCAL BUENO SL','B00'); assert false,'nif'; exception when invalid_parameter_value then null; end;
 select huella into ant from verifactu_registros where seq=3;
 n := verifactu_corregir(2,'FISCAL BUENO SL','b-12345674'); select registro into r from verifactu_registros where seq=n;
 assert n=4 and r->>'subsanacion'='true' and r->>'rechazo_previo'='X' and r->'destinatario'->>'nif'='B12345674' and r->'anterior'->>'huella'=ant and r->>'tipo'='R1', r::text;
 assert (select estado='corregido' from verifactu_envios where seq=2) and (select ultimo_seq=4 and ultimo->>'huella'=r->>'huella' from verifactu_cadena), 'cadena sigue';
 assert (select jsonb_array_length(verifactu_estado()->'rechazados'))=0, 'sin rechazados';
end $$;
do $$ declare a text; f uuid; n int; begin
 assert verifactu_huella_anulacion('89890001K','12345679/G34','01-01-2024','F7B94CFD8924EDFF273501B01EE5153E4CE8F259766F88CF6ACB8935802A2B97','2024-01-01T19:20:40+01:00')
  ='177547C0D57AC74748561D054A9CEC14B4C4EA23D1BEFD6F2E69E3A388F90C68', 'huella oficial de anulación';
 assert (select count(*)=1 from notificaciones where tipo='verifactu_rechazo' and cuerpo like '%NIF no censado%'), 'avisa del rechazo';
 assert not has_function_privilege('authenticated','verifactu_anular(uuid)','execute') and not has_function_privilege('service_role','verifactu_anular(uuid)','execute'), 'anular: nadie desde la app';
 select documento_id, registro->>'numero' into f, a from verifactu_registros where seq=1;
 begin perform verifactu_anular(f); assert false,'con saldo'; exception when object_not_in_prerequisite_state then assert sqlerrm like 'Primero%', sqlerrm; end;
 perform facturacion_rectificar(f,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',0,'precio',precio)) from facturacion_lineas_vigentes(f)),'no era de este cliente');
 begin perform verifactu_anular(f); assert false,'sin aceptar'; exception when object_not_in_prerequisite_state then assert sqlerrm like 'Hacienda todavía%', sqlerrm; end;
 update verifactu_envios set estado='aceptado' where estado='pendiente';
 n := verifactu_anular(f);
 assert n=3 and (select count(*)=3 from verifactu_registros where registro->>'clase'='anulacion'), 'la factura y sus dos rectificativas: '||n;
 assert (select documento_id=f and registro->>'numero'=a from verifactu_registros order by seq desc limit 1), 'la factura, la última';
 assert not exists (select 1 from (select v.*, lag(huella) over (order by seq) previa from verifactu_registros v) x where x.previa is not null and x.registro->'anterior'->>'huella' is distinct from x.previa), 'misma cadena';
 assert not exists (select 1 from verifactu_registros where registro->>'clase'='anulacion' and huella<>verifactu_huella_anulacion(registro->>'nif',registro->>'numero',registro->>'fecha',registro->'anterior'->>'huella',registro->>'generado')), 'huellas';
 assert (select ultimo_seq=(select max(seq) from verifactu_registros) from verifactu_cadena), 'cadena al día';
 begin perform verifactu_anular(f); assert false,'dos veces'; exception when object_not_in_prerequisite_state then assert sqlerrm like '%ya está anulada', sqlerrm; end;
 perform verifactu_fallo('x') from generate_series(1,7);
 assert (select count(*)=1 from notificaciones where tipo='verifactu_fallo'), 'un solo aviso por corte';
 assert verifactu_estado()->'sistema'->>'nombre'='AbocadosOS' and verifactu_estado()->>'pendientes'='3', verifactu_estado()::text;
end $$;
reset test.uid;
select 'verifactu-envio ok' as resultado;
