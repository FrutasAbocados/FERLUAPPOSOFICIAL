-- Luis mete el pedido por la noche; un trabajador corrige el peso en Nave.
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
insert into profiles values ('00000000-0000-0000-0000-00000000000a','admin_full'),('00000000-0000-0000-0000-00000000000b','empleado');
insert into empleados(user_id,activo) values ('00000000-0000-0000-0000-00000000000b',true);
insert into app_settings(key,value) values ('facturacion_shadow_borradores_enabled','true') on conflict (key) do update set value='true';
insert into pedidos_wa_clientes(id,nombre) values ('00000000-0000-0000-0000-0000000000c1','Bar de prueba');
insert into pedidos_wa(id,fecha,estado,cliente_id) values ('00000000-0000-0000-0000-0000000000d1',(now() at time zone 'Europe/Madrid')::date - 1,'confirmado','00000000-0000-0000-0000-0000000000c1');
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva,es_gratis) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000d1',1,'Tomate',5,'kg',2,4,false),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000d1',2,'Mango',3,'kg',4,4,false),
 ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000d1',3,'Perejil',1,'ud',null,4,true),
 ('00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-0000000000d1',4,'Raro',2,'kg',null,10,false);
select facturacion_crear_borrador_desde_pedido_internal('00000000-0000-0000-0000-0000000000d1');

set test.uid = '00000000-0000-0000-0000-00000000000b';
set role authenticated;
create temp table r1 as select pedidos_wa_nave_guardar('00000000-0000-0000-0000-0000000000d1','[
 {"id":"00000000-0000-0000-0000-0000000000e1","cantidad":5.35},
 {"id":"00000000-0000-0000-0000-0000000000e2","cantidad":0},
 {"id":"00000000-0000-0000-0000-0000000000e3","cantidad":1},
 {"id":"00000000-0000-0000-0000-0000000000e4","cantidad":2}]') a;
reset role;
do $$ declare t numeric; m text; begin
 select sum(total_provisional) into t from facturacion_borrador_lineas;
 assert t = 11.13, 'peso corregido: '||t;                       -- 5,35 × 2 = 10,70 + 0,43
 assert t = (select (a->>'total')::numeric from r1), 'borrador = albarán';
 assert (select precio_unitario from facturacion_borrador_lineas where orden=1) = 2, 'sin tocar, el precio de siempre';
 assert (select cantidad from facturacion_borrador_lineas where orden=2) = 0, 'falta queda a 0';
 select motivo_bloqueo into m from facturacion_borradores; assert m like '%1 linea(s) sin precio%', m;
 assert (select updated_by from facturacion_borrador_lineas where orden=1)='00000000-0000-0000-0000-00000000000b', 'queda quién';
end $$;

-- Corrige: sí había mango; administración pone precio al raro; se añade una línea y se quita otra.
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values ('00000000-0000-0000-0000-0000000000e5','00000000-0000-0000-0000-0000000000d1',5,'Lima',1,'kg',3,4);
delete from pedidos_wa_lineas where id='00000000-0000-0000-0000-0000000000e3';
set test.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
create temp table r2 as select pedidos_wa_nave_guardar('00000000-0000-0000-0000-0000000000d1','[
 {"id":"00000000-0000-0000-0000-0000000000e1","cantidad":5.35},
 {"id":"00000000-0000-0000-0000-0000000000e2","cantidad":2.9},
 {"id":"00000000-0000-0000-0000-0000000000e4","cantidad":2,"precio":1.5},
 {"id":"00000000-0000-0000-0000-0000000000e5","cantidad":1.2}]') a;
reset role;
do $$ declare t numeric; begin
 select sum(total_provisional) into t from facturacion_borrador_lineas;
 assert t = (select (a->>'total')::numeric from r2), 'segunda corrección: '||t;
 assert (select count(*) from facturacion_borrador_lineas)=5, 'sin duplicar';
 assert (select cantidad from facturacion_borrador_lineas where orden=3)=0, 'línea quitada a 0';
 assert (select motivo_bloqueo from facturacion_borradores) not like '%sin precio%', 'ya tiene precios';
 assert not exists (select 1 from facturacion_borrador_generacion_log where resultado='error'), 'sin errores';
end $$;

-- Un borrador cancelado no se toca, el peso se guarda igual y el fallo queda anotado.
update facturacion_borradores set estado='cancelled';
set role authenticated;
select 1 from pedidos_wa_nave_guardar('00000000-0000-0000-0000-0000000000d1','[
 {"id":"00000000-0000-0000-0000-0000000000e1","cantidad":7},{"id":"00000000-0000-0000-0000-0000000000e2","cantidad":7},
 {"id":"00000000-0000-0000-0000-0000000000e4","cantidad":7},{"id":"00000000-0000-0000-0000-0000000000e5","cantidad":7}]');
do $$ begin
 perform facturacion_aplicar_nave('00000000-0000-0000-0000-0000000000d1','{}');
 raise exception 'debería estar prohibida';
exception when insufficient_privilege then null; end $$;
reset role;
do $$ begin
 assert (select cantidad from facturacion_borrador_lineas where orden=1)=5.35, 'cancelado intacto';
 assert (select veces from pedidos_wa_nave)=3, 'peso guardado';
 assert (select count(*) from facturacion_borrador_generacion_log where resultado='error')=1, 'fallo anotado';
end $$;
select 'OK recorrido nave → borrador' as resultado;
