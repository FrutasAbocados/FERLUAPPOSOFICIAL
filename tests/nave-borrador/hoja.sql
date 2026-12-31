-- Hoja de ruta: faltas solo con inventario del día; tareas con permisos reales.
set test.uid='00000000-0000-0000-0000-00000000000a';
create temp table hoy as select (now() at time zone 'Europe/Madrid')::date d;
create function pg_temp.pedido() returns jsonb language sql as $$ select x from hoy, jsonb_array_elements(pedidos_wa_nave_listar(d)) x where x->>'id'='00000000-0000-0000-0000-000000000101' $$;
do $$ begin
 assert pg_temp.pedido()->>'faltas' is null, 'sin inventario no se inventa';
 assert pg_temp.pedido()->>'salida'='PRIMERA';
 perform pedidos_wa_inventario_guardar(d-1,'1 kg tomate','[{"producto":"Tomate","unidad":"kg","cantidad":1}]') from hoy;
 assert pg_temp.pedido()->>'faltas' is not null, 'con inventario se calcula';
 update pedidos_wa set faltas='1 caja lima' where id='00000000-0000-0000-0000-000000000101';
 assert pg_temp.pedido()->>'faltas'='1 caja lima', 'manda lo escrito';
end $$;
set role authenticated;
set test.uid='00000000-0000-0000-0000-00000000000a';
insert into pedidos_wa_tareas(fecha,texto) values (current_date,'Inventario');
set test.uid='00000000-0000-0000-0000-00000000000c';
do $$ declare n int; begin
 begin insert into pedidos_wa_tareas(fecha,texto) values (current_date,'x'); assert false,'solo admin'; exception when insufficient_privilege then null; end;
 perform pedidos_wa_tarea_marcar((select id from pedidos_wa_tareas),true);
 assert (select hecha_por='00000000-0000-0000-0000-00000000000c' and hecha_at is not null from pedidos_wa_tareas), 'marcada';
 delete from pedidos_wa_tareas; get diagnostics n=row_count; assert n=0, 'no borra';
end $$;
reset role;
-- Inventario del equipo: solo el de hoy, todo o nada, y nadie de fuera.
set role authenticated;
set test.uid='00000000-0000-0000-0000-00000000000c';
do $$ declare h date := (now() at time zone 'Europe/Madrid')::date; begin
 perform pedidos_wa_inventario_guardar(h,'a','[{"producto":"Fresa","unidad":"kg","cantidad":2},{"producto":"Lima","unidad":"caja","cantidad":1}]');
 begin perform pedidos_wa_inventario_guardar(h-1,'a','[{"producto":"Fresa","unidad":"kg","cantidad":2}]'); assert false,'solo hoy'; exception when insufficient_privilege then null; end;
 begin perform pedidos_wa_inventario_guardar(h,'b','[{"producto":"Mango","unidad":"kg","cantidad":2},{"producto":"","unidad":"kg","cantidad":1}]'); assert false,'línea mala'; exception when invalid_parameter_value then null; end;
 begin perform pedidos_wa_inventario_guardar(h,'b','[]'); assert false,'vacío'; exception when invalid_parameter_value then null; end;
end $$;
set test.uid='00000000-0000-0000-0000-0000000000ff';
do $$ begin perform pedidos_wa_inventario_guardar((now() at time zone 'Europe/Madrid')::date,'x','[{"producto":"X","unidad":"kg","cantidad":1}]'); assert false,'ajeno'; exception when insufficient_privilege then null; end $$;
reset role;
do $$ begin
 assert (select string_agg(producto_normalizado,',' order by orden) from pedidos_wa_inventario_lineas l, hoy where l.fecha=d)='Fresa,Lima','se conserva el bueno';
 assert (select guardado_por='00000000-0000-0000-0000-00000000000c' from pedidos_wa_inventario i, hoy where i.fecha=d);
end $$;
-- El equipo edita pedidos, pero no puede ponerse de repartidor escribiendo en la tabla.
set test.uid='00000000-0000-0000-0000-00000000000c';
do $$ begin
 update pedidos_wa set notas_admin='ok' where id='00000000-0000-0000-0000-000000000101';
 begin update pedidos_wa set repartidor_empleado_id='00000000-0000-0000-0000-0000000000f2' where id='00000000-0000-0000-0000-000000000101'; assert false,'update'; exception when insufficient_privilege then null; end;
 begin insert into pedidos_wa(fecha,estado,repartidor_empleado_id) values (current_date,'confirmado','00000000-0000-0000-0000-0000000000f2'); assert false,'insert'; exception when insufficient_privilege then null; end;
end $$;
select 'OK hoja de ruta' as resultado;
