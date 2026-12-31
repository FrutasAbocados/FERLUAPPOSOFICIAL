-- Lista de compra con pesos medidos: día suelto, sin mezclar con el resto de pruebas.
insert into pedidos_wa_productos_holded values ('naranja','n','NARANJA ZUMO  KG'),('limones','l','LIMÓN VERNA KG'),('aguacate','a','AGUACATE EXTRA TROPS KG'),('mango','m','MANGO PRUEBA KG'),('mezclum','z','LECHUGA ENSALADA MEZCLUM 500GR') on conflict do nothing;
insert into pedidos_wa_clientes(id,nombre,horario) values ('00000000-0000-0000-0000-0000000000d1','Uno','9:00'),('00000000-0000-0000-0000-0000000000d2','Dos','10:00');
insert into pedidos_wa(id,fecha,estado,cliente_id) values ('00000000-0000-0000-0000-0000000000e1','2026-01-10','confirmado','00000000-0000-0000-0000-0000000000d1'),('00000000-0000-0000-0000-0000000000e2','2026-01-10','confirmado','00000000-0000-0000-0000-0000000000d2');
insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad)
 select '00000000-0000-0000-0000-0000000000e1'::uuid,* from (values (1,'Naranja',1,'caja'),(2,'Aguacate',9,'unidad'),(3,'Mango',14,'unidad'),(4,'Fruta pasion',8,'unidad'),(5,'Cebolla blanca x',8,'kg'),(6,'Cebolla blanca x',1,'saco')) v
 union all select '00000000-0000-0000-0000-0000000000e2',* from (values (1,'Naranja',24,'kg'),(2,'Mezclum',2,'unidad'),(3,'Carbón',5,'unidad'),(4,'Limones',6.5,'kg')) v;
set role authenticated;
set test.uid='00000000-0000-0000-0000-00000000000a';
select pedidos_wa_inventario_guardar('2026-01-10','x','[{"producto":"Naranja","unidad":"caja","cantidad":1},{"producto":"Aguacate consumo trops","unidad":"caja","cantidad":8},{"producto":"Limones","unidad":"caja","cantidad":0.5},{"producto":"Mango","unidad":"caja","cantidad":6},{"producto":"Maracuyá","unidad":"unidad","cantidad":3},{"producto":"Mezclum","unidad":"bolsa","cantidad":1},{"producto":"Carbón","unidad":"unidad","cantidad":0,"mucho":true}]');
create function pg_temp.f(k text) returns text language sql as $$ select concat_ws('|',estado,cantidad::float,unidad) from pedidos_wa_lista_compra('2026-01-10') where producto_key=k $$;
do $$ begin
 assert pg_temp.f('naranja zumo kg')='comprar|2|caja', pg_temp.f('naranja zumo kg');
 assert pg_temp.f('aguacate extra trops kg') like 'cubierto%', '9 aguacates con 8 cajas';
 assert pg_temp.f('limón verna kg')='comprar|0.5|kg', pg_temp.f('limón verna kg');
 assert (select pedido='6.5 kg' and inventario='0.5 caja' from pedidos_wa_lista_compra('2026-01-10') where producto_key='limón verna kg'), 'decimales';
 assert pg_temp.f('mango prueba kg') like 'revisar%', 'sin peso de caja: no se supone';
 assert pg_temp.f('fruta pasion')='comprar|5|unidad', pg_temp.f('fruta pasion');
 assert pg_temp.f('lechuga ensalada mezclum 500gr')='comprar|1|unidad', 'bolsa = unidad';
 assert pg_temp.f('carbón') like 'cubierto%', 'mucho';
 assert (select pedido='8 kg + 1 saco' and estado='comprar' from pedidos_wa_lista_compra('2026-01-10') where producto_key='cebolla blanca x'), 'sin inventario se compra todo';
 -- Luis pide de más, quita y vuelve a lo automático.
 perform pedidos_wa_compra_ajustar('2026-01-10','Iceberg',10,'caja');
 perform pedidos_wa_compra_ajustar('2026-01-10','NARANJA ZUMO  KG',5,'caja');
 assert pg_temp.f('iceberg')='comprar|10|caja' and pg_temp.f('naranja zumo kg')='comprar|5|caja';
 perform pedidos_wa_compra_ajustar('2026-01-10','naranja',0,'caja');
 assert pg_temp.f('naranja zumo kg') like 'cubierto%';
 perform pedidos_wa_compra_ajustar('2026-01-10','naranja',null,'');
 assert pg_temp.f('naranja zumo kg')='comprar|2|caja';
 insert into pedidos_wa_pesos(producto_key,unidad,equivale) values ('mango prueba kg','caja',4),('mango prueba kg','unidad',0.4);
 assert pg_temp.f('mango prueba kg') like 'cubierto%', 'al dar el peso se resuelve';
 -- Por pedido: el primero gasta la caja de naranja; al segundo le faltan sus 24 kg.
 assert (select faltas_sugeridas from pedidos_wa_faltas_sugeridas('2026-01-10') where pedido_id='00000000-0000-0000-0000-0000000000e2')='24 kg Naranja / 1 unidad Mezclum / 0.5 kg Limones', (select string_agg(faltas_sugeridas,' ## ') from pedidos_wa_faltas_sugeridas('2026-01-10'));
end $$;
set test.uid='00000000-0000-0000-0000-00000000000c';
do $$ begin
 begin perform * from pedidos_wa_lista_compra('2026-01-10'); assert false,'solo admin'; exception when insufficient_privilege then null; end;
 begin perform pedidos_wa_compra_ajustar('2026-01-10','x',1,'kg'); assert false,'solo admin'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'OK lista de compra' as resultado;
