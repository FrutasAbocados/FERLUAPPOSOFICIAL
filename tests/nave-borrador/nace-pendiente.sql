-- Toda factura propia nace pendiente: en reparto, apuntada de madrugada, saldada por el cierre.
begin; -- al final se deshace todo
reset test.uid;
alter table facturacion_documentos drop constraint facturacion_documentos_origen;
create temp table np as select (now() at time zone 'Europe/Madrid')::date d;
-- Los papeles que dejan las pruebas anteriores, fuera de la cuenta.
insert into cobros_clientes(id,nombre) values ('00000000-0000-0000-0000-0000000000f8','RESTO') on conflict do nothing;
insert into cobros_movimientos(numero_factura,importe,pagado,importe_cobrado,cliente_id) select numero,falta,true,falta,'00000000-0000-0000-0000-0000000000f8' from cobros_documentos_sin_saldar();
insert into manager_contactos(id,nombre) values ('np1','PENDIENTE UNO SL'),('np2','PENDIENTE DOS SL');
insert into pedidos_wa_clientes(id,nombre,holded_contact_id) values ('00000000-0000-0000-0000-0000000000a1','PENDIENTE UNO','np1');
create function pg_temp.doc(n text, c text, t numeric, dias int, corrige text default null) returns void language plpgsql as $$ declare v uuid; h date; begin
 select d into h from np;
 insert into facturacion_documentos(clase,numero,fecha_expedicion,fecha_operacion,emisor,cliente,documento,base,cuota,total,corrige_id,emitido_por)
 values (case when corrige is null then 'factura' else 'rectificativa' end,n,h-dias,h-dias,'{}',jsonb_build_object('nombre',c),'{"lineas":[]}',t,0,t,(select id from facturacion_documentos where numero=corrige),'00000000-0000-0000-0000-00000000000a') returning id into v;
 insert into manager_facturas(id,tipo,subtipo,doc_number,contact_id,contact_name,fecha,total,payments_total,payments_pending,status)
 values ('ao-'||v,'VENTA',case when corrige is null then 'invoice' else 'creditnote' end,n,c,c||' SL',h-dias,t,0,t,0);
end $$;
create function pg_temp.est(n text) returns text language sql as $$ select concat_ws('|',estado,importe::float,en_cobros) from cobros_en_reparto() where numero=n $$;
create function pg_temp.mov(n text) returns text language sql as $$ select string_agg(concat_ws('|',m.importe::float,m.pagado,m.metodo_cobro,c.nombre),' ') from cobros_movimientos m join cobros_clientes c on c.id=m.cliente_id where numero_factura=n $$;
create function pg_temp.pend(n text) returns float language sql as $$ select payments_pending::float from manager_facturas where doc_number=n $$;
create function pg_temp.err9(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare h date; j uuid; j2 uuid; r jsonb; ana uuid; begin
 select d into h from np; select id into ana from empleados where nombre='Ana';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert pg_temp.err9('select * from cobros_en_reparto()') like '%sin permiso%', 'el equipo no lo ve';
 assert pg_temp.err9('select cobros_sin_cierre_visto(''x'')') like '%sin permiso%';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);

 -- Hoy: se ve y todavía no se apunta. Dos del mismo cliente, cada una por su lado.
 perform pg_temp.doc('NP-1','np1',50,0); perform pg_temp.doc('NP-2','np1',20,0);
 assert pg_temp.est('NP-1')='reparto|50|f' and pg_temp.est('NP-2')='reparto|20|f', pg_temp.est('NP-1');
 r:=cobros_apuntar_pendientes(); assert r->>'apuntadas'='0' and pg_temp.mov('NP-1') is null, r::text;

 -- En el cierre: efectivo sin revisar sigue a la vista; al revisar se salda sin pasar por Cobros.
 insert into repartos_jornada(fecha,empleado_id) values (h,ana) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np1','x',50,'efectivo');
 assert pg_temp.est('NP-1')='cierre|50|f' and pg_temp.est('NP-2')='reparto|20|f';
 update repartos_jornada set revisado=true where id=j;
 assert pg_temp.est('NP-1') is null and pg_temp.pend('NP-1')=0 and pg_temp.est('NP-2')='reparto|20|f', 'la que no se metió no desaparece';
 update repartos_jornada set revisado=false where id=j; assert pg_temp.est('NP-1')='cierre|50|f' and pg_temp.pend('NP-1')=50;
 delete from repartos_jornada where id=j;

 -- De ayer y sin cierre: se apunta, crea la ficha una vez, avisa y no se repite.
 perform pg_temp.doc('NP-3','np1',30,1); perform pg_temp.doc('NP-4','np1',12,1); perform pg_temp.doc('NP-5','np2',9,1);
 assert pg_temp.est('NP-3')='sin_cierre|30|f';
 r:=cobros_apuntar_pendientes(); assert r->>'apuntadas'='3' and jsonb_array_length(r->'fallos')=0, r::text;
 assert pg_temp.mov('NP-3')='30|f|PENDIENTE UNO' and pg_temp.mov('NP-4')='12|f|PENDIENTE UNO' and pg_temp.mov('NP-5')='9|f|np2 SL', pg_temp.mov('NP-5');
 assert (select count(*) from cobros_clientes where nombre='PENDIENTE UNO')=1 and (select count(*) from cobros_cliente_enlace where contact_id in ('np1','np2'))=2;
 assert (select count(*) from notificaciones where tipo='cobros_ficha_nueva')=2 and (select cuerpo like '%NP-3, NP-4, NP-5%' from notificaciones where tipo='cobros_sin_cierre' order by expires_at desc limit 1);
 r:=cobros_apuntar_pendientes(); assert r->>'apuntadas'='0' and pg_temp.mov('NP-3')='30|f|PENDIENTE UNO', 'no se duplica';
 assert pg_temp.est('NP-3')='sin_cierre|30|t', 'sigue avisando hasta que alguien diga qué es';
 perform cobros_sin_cierre_visto('NP-4'); assert pg_temp.est('NP-4') is null and pg_temp.mov('NP-4')='12|f|PENDIENTE UNO', 'es deuda: calla y sigue pendiente';
 assert pg_temp.err9('select cobros_sin_cierre_visto(''NP-2'')') like '%todavía no%';

 -- El cierre llega tarde: salda lo ya apuntado, sin contar dos veces, y se puede deshacer.
 insert into repartos_jornada(fecha,empleado_id) values (h-1,ana) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np1','x',30,'efectivo'),(j,'np1','x',12,'deuda');
 assert (select count(*) from repartos_facturas_pendientes('np1') where numero='NP-3')=0, 'no se ofrece para cobrarla otra vez';
 assert (select count(*) from repartos_facturas_pendientes('np1') where numero='NP-4')=1;
 update repartos_jornada set revisado=true where id=j;
 assert pg_temp.mov('NP-3')='30|t|Efectivo|PENDIENTE UNO' and pg_temp.pend('NP-3')=0 and facturacion_cobrado('NP-3')=30, pg_temp.mov('NP-3');
 assert pg_temp.mov('NP-4')='12|f|PENDIENTE UNO' and pg_temp.pend('NP-4')=12 and pg_temp.est('NP-3') is null;
 update repartos_jornada_lineas set forma_pago='tarjeta' where numero_documento='NP-3'; assert pg_temp.mov('NP-3')='30|t|Otro|PENDIENTE UNO';
 update repartos_jornada_lineas set forma_pago='deuda' where numero_documento='NP-3'; assert pg_temp.mov('NP-3')='30|f|PENDIENTE UNO' and pg_temp.pend('NP-3')=30;
 update repartos_jornada_lineas set forma_pago='efectivo' where numero_documento='NP-3'; assert pg_temp.pend('NP-3')=0;
 delete from repartos_jornada_lineas where jornada_id=j; assert pg_temp.mov('NP-3')='30|f|PENDIENTE UNO', 'al quitar la línea vuelve a pendiente';
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np1','x',30,'efectivo');
 delete from repartos_jornada where id=j; assert pg_temp.mov('NP-3')='30|f|PENDIENTE UNO' and pg_temp.pend('NP-3')=30, 'y al borrar el cierre';

 -- Lo cobrado a mano en Cobros no lo toca un cierre.
 update cobros_movimientos set pagado=true,importe_cobrado=9,metodo_cobro='Bizum' where numero_factura='NP-5';
 insert into repartos_jornada(fecha,empleado_id,revisado) values (h-1,ana,true) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np2','x',9,'deuda');
 delete from repartos_jornada where id=j; assert pg_temp.mov('NP-5')='9|t|Bizum|np2 SL', pg_temp.mov('NP-5');

 -- Importe cambiado a mano en el cierre: no se da por cobrada.
 insert into repartos_jornada(fecha,empleado_id,revisado) values (h,ana,true) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np1','x',18,'efectivo');
 assert pg_temp.est('NP-2')='otro_importe|20|f', pg_temp.est('NP-2');
 delete from repartos_jornada where id=j;

 -- Con abono: apuntada con él, cobrada por el neto, las dos quedan saldadas.
 perform pg_temp.doc('NP-6','np1',40,1); perform pg_temp.doc('NP-6R','np1',-10,1,'NP-6');
 assert pg_temp.est('NP-6')='sin_cierre|30|f', pg_temp.est('NP-6');
 perform cobros_apuntar_pendientes();
 assert pg_temp.mov('NP-6')='40|f|PENDIENTE UNO' and pg_temp.mov('NP-6R')='-10|f|PENDIENTE UNO', pg_temp.mov('NP-6R');
 insert into repartos_jornada(fecha,empleado_id,revisado) values (h-1,ana,true) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np1','x',30,'efectivo');
 assert (select numero_documento in ('NP-3','NP-6') from repartos_jornada_lineas where jornada_id=j);
 delete from repartos_jornada_lineas where jornada_id=j;
 update cobros_movimientos set pagado=true,importe_cobrado=30 where numero_factura='NP-3';
 insert into repartos_jornada(fecha,empleado_id) values (h-1,ana) returning id into j2;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j2,'np1','x',30,'deuda'),(j,'np1','x',30,'efectivo');
 assert (select numero_documento from repartos_jornada_lineas where jornada_id=j)='NP-6', 'unida por el neto';
 assert pg_temp.mov('NP-6')='40|t|Efectivo|PENDIENTE UNO' and pg_temp.mov('NP-6R')='-10|t|Efectivo|PENDIENTE UNO', pg_temp.mov('NP-6R');
 assert pg_temp.pend('NP-6')=0, pg_temp.pend('NP-6')::text;
 delete from repartos_jornada where id in (j,j2);
 assert pg_temp.mov('NP-6')='40|f|PENDIENTE UNO' and pg_temp.mov('NP-6R')='-10|f|PENDIENTE UNO';

 -- Cobrada en el cierre y corregida después a más: solo se apunta la diferencia.
 perform pg_temp.doc('NP-7','np2',70,1);
 insert into repartos_jornada(fecha,empleado_id,revisado) values (h-1,ana,true) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np2','x',70,'efectivo');
 perform pg_temp.doc('NP-7R','np2',5,1,'NP-7');
 r:=cobros_apuntar_pendientes(); assert pg_temp.mov('NP-7') is null and pg_temp.mov('NP-7R')='5|f|np2 SL', r::text;
 assert pg_temp.est('NP-7') is null and facturacion_cobrado('NP-7')=70;

 -- Deuda de un cliente sin ficha al aprobar el cierre: entra sola. Una ficha archivada vuelve.
 insert into manager_contactos(id,nombre) values ('np3','PENDIENTE TRES'),('np4','PENDIENTE CUATRO'); insert into cobros_clientes(nombre,activo) values ('pendiente tres',false);
 perform pg_temp.doc('NP-8','np3',15,0); update manager_facturas set contact_name='PENDIENTE TRES' where doc_number='NP-8';
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np3','PENDIENTE UNO',15,'deuda');
 r:=repartos_jornada_volcar_deuda(j); assert pg_temp.mov('NP-8')='15|f|pendiente tres', r::text;
 assert (select activo from cobros_clientes where nombre='pendiente tres');

 -- Mismo nombre que la ficha de otro cliente: ficha aparte, no se mezclan.
 perform pg_temp.doc('NP-11','np4',6,1); update manager_facturas set contact_name='PENDIENTE UNO' where doc_number='NP-11';
 perform cobros_apuntar_pendientes(); assert pg_temp.mov('NP-11')='6|f|PENDIENTE UNO (NP-11)', pg_temp.mov('NP-11');

 -- Una factura no se cobra dos veces: ni como entrega y «otro día», ni al revés.
 perform pg_temp.doc('NP-12','np2',33,1); perform cobros_apuntar_pendientes();
 insert into repartos_jornada(fecha,empleado_id) values (h-1,ana) returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np2','x',33,'efectivo');
 insert into repartos_jornada(fecha,empleado_id) values (h,ana) returning id into j2;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago,cobro_anterior,facturas_cobradas) values (j2,'np2','x',33,'efectivo',true,array['NP-12']);
 assert pg_temp.err9(format('select repartos_facturas_cobradas_validar(%L)',j2)) like '%NP-12 ya está en otro cobro%', pg_temp.err9(format('select repartos_facturas_cobradas_validar(%L)',j2));
 update repartos_jornada_lineas set forma_pago='deuda' where jornada_id=j; assert pg_temp.err9(format('select repartos_facturas_cobradas_validar(%L)',j2)) is null, 'si quedó a deber, sí se cobra otro día';
 delete from repartos_jornada_lineas where jornada_id=j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) values (j,'np2','x',33,'efectivo');
 assert (select numero_documento is null from repartos_jornada_lineas where jornada_id=j), 'ya la cobra otro cierre';

 -- Dos iguales: la cobrada es la que se marcó, y la otra queda a deber. También si Caja lo vuelve a guardar.
 perform pg_temp.doc('NP-20','np2',61,0); perform pg_temp.doc('NP-21','np2',61,0);
 insert into repartos_jornada(fecha,empleado_id) values (h,ana) returning id into j;
 for i in 1..2 loop
  perform repartos_jornada_lineas_guardar(j,'[{"contact_id":"np2","contact_nombre":"x","importe":61,"forma_pago":"efectivo","numero_documento":"NP-21"},{"contact_id":"np2","contact_nombre":"x","importe":61,"forma_pago":"deuda","numero_documento":"NP-20"}]');
  update repartos_jornada set revisado=true where id=j; perform repartos_jornada_volcar_deuda(j);
  assert facturacion_cobrado('NP-21')=61 and facturacion_cobrado('NP-20')=0 and pg_temp.mov('NP-20')='61|f|np2 SL' and pg_temp.mov('NP-21') is null, pg_temp.mov('NP-20');
 end loop;
 -- Si una línea no vale, el cierre se queda como estaba.
 assert pg_temp.err9(format('select repartos_jornada_lineas_guardar(%L,%L)',j,'[{"contact_id":"np2","importe":"mal"}]')) is not null and (select count(*) from repartos_jornada_lineas where jornada_id=j)=2;
 delete from repartos_jornada where id=j;

 -- Una que falla no frena a las demás y se avisa.
 perform pg_temp.doc('NP-9','np1',3,1); perform pg_temp.doc('NP-10','np1',4,1);
 update manager_facturas set doc_number='roto' where doc_number='NP-9';
 r:=cobros_apuntar_pendientes(); assert r->>'apuntadas'='1' and r->'fallos'->>0 like 'NP-9%' and pg_temp.mov('NP-10') is not null, r::text;

 -- Apagado: nada.
 update app_settings set value='false' where key='facturacion_emision_propia_enabled';
 assert not exists (select 1 from cobros_en_reparto()) and cobros_apuntar_pendientes()->>'apuntadas'='0';
 update app_settings set value='true' where key='facturacion_emision_propia_enabled';
end $$;
do $$ begin
 assert not has_function_privilege('authenticated','cobros_apuntar_pendientes()','execute') and not has_function_privilege('anon','cobros_en_reparto()','execute')
  and not has_function_privilege('authenticated','cobros_ficha_de_documento(text)','execute') and not has_table_privilege('authenticated','cobros_sin_cierre_vistos','select');
end $$;
rollback;
select 'OK toda factura nace pendiente' as resultado;
