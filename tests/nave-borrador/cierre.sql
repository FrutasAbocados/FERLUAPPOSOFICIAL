-- Cierre prehecho y factura cobrada sola. Usa las facturas de emision.sql (F2027-00001 = 11,44 €, cliente h2).
reset test.uid;
create temp table dia as select (now() at time zone 'Europe/Madrid')::date d;
create temp table ana as select id, user_id from empleados where nombre='Ana';
update pedidos_wa set repartidor_empleado_id=(select id from ana) where id::text like '%0001__' and right(id::text,1) in ('1','3','5');
insert into manager_contactos(id,nombre) values ('h5','EL ABUELO'); update pedidos_wa_clientes set holded_contact_id='h5' where nombre='EL ABUELO';
insert into repartos_jornada(id,fecha,empleado_id) select '00000000-0000-0000-0000-0000000000b0',d-1,(select id from ana) from dia;
insert into repartos_jornada_lineas(jornada_id,contact_id,importe,forma_pago) values ('00000000-0000-0000-0000-0000000000b0','h2',5,'tarjeta');
select set_config('test.uid',(select user_id::text from ana),false);
do $$ declare r record; begin
 select * into r from dia, pedidos_wa_cierre_prehecho(d) where numero_documento='F2027-00001';
 assert r.importe=11.44 and r.contact_id='h2' and r.habitual='tarjeta' and r.pesado, r::text;
 assert (select importe>0 and numero_documento is null from dia, pedidos_wa_cierre_prehecho(d) where contact_nombre='EL ABUELO'), 'el Abuelo sale, sin factura';
 assert not exists (select 1 from dia, pedidos_wa_cierre_prehecho(d) where numero_documento='F2027-00002') or (select repartidor_empleado_id is null from pedidos_wa where id='00000000-0000-0000-0000-000000000102'), 'solo los suyos';
end $$;
-- Administración hace el cierre de cualquiera; nadie más ve el de otro.
set test.uid='00000000-0000-0000-0000-00000000000a';
do $$ begin
 assert (select count(*)>0 and bool_or(numero_documento='F2027-00001') from dia, ana, pedidos_wa_cierre_prehecho(d, ana.id)), 'administración ve el de Ana';
 assert (select r.pedidos>0 and r.pesados<=r.pedidos and r.total>=11.44 from dia, ana, pedidos_wa_repartos_del_dia(d) r where r.empleado_id=ana.id), 'quién reparte';
 assert (select cobro='reparto' and falta=11.44 from dia, facturacion_documentos_lista(d-30,d+30) where numero='F2027-00001'), 'aún en reparto';
 assert (select (j->>'cuantos')::int>=1 and j->'filas'->0 ? 'cobro' and jsonb_array_length(facturacion_documentos_pagina(d-30,d+30,'facturas','f2027-00001')->'filas')=1 and jsonb_array_length(facturacion_documentos_pagina(d-30,d+30,'facturas',null,9)->'filas')=0 from dia, facturacion_documentos_pagina(d-30,d+30,'facturas') j), 'por páginas';
end $$;
select set_config('test.uid',(select user_id::text from ana),false);
do $$ begin
 begin perform pedidos_wa_cierre_prehecho(d, ana.id) from dia, ana; assert false, 'un repartidor no pide el de otro'; exception when insufficient_privilege then null; end;
 begin perform pedidos_wa_repartos_del_dia(d) from dia; assert false, 'ni la lista'; exception when insufficient_privilege then null; end;
 begin perform facturacion_documentos_lista(d,d) from dia; assert false, 'ni los documentos'; exception when insufficient_privilege then null; end;
end $$;
create function pg_temp.co() returns text language plpgsql as $$ declare u text:=current_setting('test.uid',true); v text; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 select concat_ws('|',cobro,forma,falta::float) into v from dia, facturacion_documentos_lista(d-30,d+30) where numero='F2027-00001';
 perform set_config('test.uid',u,false); return v; end $$;
create function pg_temp.f(n text) returns text language sql as $$ select concat_ws('|',status,payments_total::float,payments_pending::float) from manager_facturas where doc_number=n $$;
insert into repartos_jornada(id,fecha,empleado_id) select '00000000-0000-0000-0000-0000000000b1',d,(select id from ana) from dia;
insert into repartos_jornada_lineas(jornada_id,contact_id,importe,forma_pago,numero_documento) values
 ('00000000-0000-0000-0000-0000000000b1','h2',11.44,'efectivo',null),('00000000-0000-0000-0000-0000000000b1','h2',999,'efectivo','F2027-00002');
do $$ begin
 assert (select count(*)=1 and min(numero_documento)='F2027-00001' from repartos_jornada_lineas where numero_documento is not null), 'se une sola; la inventada no cuela';
 assert pg_temp.f('F2027-00001')='0|0|11.44', 'sin revisar sigue pendiente';
 assert pg_temp.co()='cierre|efectivo|11.44', pg_temp.co();
 update repartos_jornada set revisado=true where id='00000000-0000-0000-0000-0000000000b1';
 assert pg_temp.f('F2027-00001')='1|11.44|0', pg_temp.f('F2027-00001');
 assert pg_temp.co()='cobrado|efectivo|0', pg_temp.co();
 update repartos_jornada_lineas set forma_pago='deuda' where numero_documento='F2027-00001';
 assert pg_temp.f('F2027-00001')='0|0|11.44', 'si se corrige a deuda, vuelve a pendiente';
 assert pg_temp.co()='deuda|deuda|11.44', pg_temp.co();
 insert into cobros_movimientos(id,numero_factura,importe) values ('00000000-0000-0000-0000-0000000000cc','F2027-00001',11.44);
 assert pg_temp.f('F2027-00001')='0|0|11.44';
 update cobros_movimientos set pagado=true, importe_cobrado=5; assert pg_temp.f('F2027-00001')='2|5|6.44', 'cobro parcial'; assert pg_temp.co() like 'parte|%|6.44', pg_temp.co();
 update cobros_movimientos set importe_cobrado=11.44; assert pg_temp.f('F2027-00001')='1|11.44|0', 'cobrada desde Cobros';
 delete from cobros_movimientos; assert pg_temp.f('F2027-00001')='0|0|11.44';
 delete from repartos_jornada where id='00000000-0000-0000-0000-0000000000b1';
 update app_settings set value='false'; assert not exists (select 1 from dia, pedidos_wa_cierre_prehecho(d)), 'apagado: nada'; update app_settings set value='true';
end $$;
select 'OK cierre prehecho' as resultado;
