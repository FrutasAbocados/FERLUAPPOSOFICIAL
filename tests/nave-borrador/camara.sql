-- Lista de cámara: qué sacar, qué no llega, qué mirar y qué dejar dentro. Día suelto.
reset role;
insert into pedidos_wa(id,fecha,estado,cliente_id) values ('00000000-0000-0000-0000-0000000000f1','2026-02-10','confirmado','00000000-0000-0000-0000-0000000000d1'),('00000000-0000-0000-0000-0000000000f2','2026-02-10','confirmado','00000000-0000-0000-0000-0000000000d2'),('00000000-0000-0000-0000-0000000000f3','2026-02-10','cancelado','00000000-0000-0000-0000-0000000000d2');
insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad)
 select '00000000-0000-0000-0000-0000000000f1'::uuid,* from (values (1,'Col x',3,'unidad'),(2,'Brócoli x',2,'unidad'),(3,'Banana x',1,'kg'),(4,'Perejil x',6,'unidad'),(5,'Apio',1,'unidad')) v
 union all select '00000000-0000-0000-0000-0000000000f2',* from (values (1,'Col x',4,'unidad'),(2,'Brócoli x',3,'unidad'),(3,'Nabo x',2,'kg'),(4,'Ajo x',2,'caja')) v
 union all select '00000000-0000-0000-0000-0000000000f3',* from (values (1,'Brócoli x',90,'unidad')) v;
create function pg_temp.c(k text) returns jsonb language sql as $$ select x from jsonb_array_elements(pedidos_wa_lista_camara('2026-02-11')->'productos') x where lower(x->>'producto')=lower(k) $$;
set role authenticated;
set test.uid='00000000-0000-0000-0000-00000000000a';
do $$ begin
 assert pedidos_wa_lista_camara('2026-02-11')->>'inventario' is null and pg_temp.c('Nabo x')->>'estado'='sacar', 'sin inventario, se saca todo lo pedido';
 perform pedidos_wa_inventario_guardar('2026-02-10','x','[{"producto":"Col x","unidad":"unidad","cantidad":5},{"producto":"Brócoli x","unidad":"unidad","cantidad":19},{"producto":"Banana x","unidad":"caja","cantidad":3},{"producto":"Perejil x","unidad":"unidad","cantidad":0,"mucho":true},{"producto":"Papaya x","unidad":"caja","cantidad":1},{"producto":"Ajo x","unidad":"caja","cantidad":5},{"producto":"Apio bolsa","unidad":"unidad","cantidad":6}]');
 assert (pedidos_wa_lista_camara('2026-02-11')->>'pedidos')::int=2, 'el anulado no cuenta';
 assert pg_temp.c('Col x')->>'estado'='todo' and (pg_temp.c('Col x')->>'falta')::numeric=2, pg_temp.c('Col x')::text;
 assert pg_temp.c('Brócoli x')->>'estado'='sacar' and (pg_temp.c('Brócoli x')->'pide'->0->>'cantidad')::numeric=5, 'junta los dos clientes: '||pg_temp.c('Brócoli x')::text;
 assert pg_temp.c('Banana x')->>'estado'='mirar', 'kilos contra cajas sin peso conocido';
 assert pg_temp.c('Ajo x')->>'estado'='sacar', 'misma unidad y hay de sobra: no hace falta saber el peso';
 assert pg_temp.c('Perejil x')->>'estado'='sacar' and (pg_temp.c('Perejil x')->>'sobra')::boolean, 'mucho';
 assert pg_temp.c('Nabo x')->>'estado'='fuera' and pg_temp.c('Papaya x')->>'estado'='queda';
 assert (select count(*) from jsonb_array_elements(pedidos_wa_lista_camara('2026-02-11')->'productos') x where x->>'producto' ilike 'apio%')=1, 'apio bolsa = apio';
end $$;
set test.uid='00000000-0000-0000-0000-0000000000ff';
do $$ begin perform pedidos_wa_lista_camara('2026-02-11'); assert false,'ajeno'; exception when insufficient_privilege then null; end $$;
reset role; reset test.uid;
do $$ begin assert not has_function_privilege('anon','public.pedidos_wa_lista_camara(date)','execute'); end $$;
select 'camara ok';
