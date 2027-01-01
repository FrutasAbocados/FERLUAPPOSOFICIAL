-- La app aprende de lo que se corrige, y no de lo que se cambia porque no queda.
reset test.uid;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; w uuid; l uuid; begin
 insert into pedidos_wa_productos_holded(producto_normalizado,holded_product_id,holded_product_name) values
  ('zpera','z1','ZPERA KG'),('zpera limonera','z2','ZPERA LIMONERA KG'),('zpera roja','z3','ZPERA ROJA KG'),('zuva','z4','ZUVA BLANCA KG'),('zlima fina','z5','ZLIMA FINA') on conflict do nothing;
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into w;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad,metodo) values
  (v,1,'Zpera','zper Limonera gratis',1,'kg','regex'),(v,2,'Zpera','zpera',1,'kg','regex'),(v,3,'Zuva','zuva gorda',1,'kg','regex'),
  (v,4,'Zpera','zpera dulce',1,'kg','regex'),(w,1,'Zpera','zpera dulce',1,'kg','regex'),(v,5,'Zpera','zpera /3 limonera',1,'kg','regex'),
  (v,6,'Zlimita','zlimita',1,'kg','regex'),(v,7,'Zpera','zpera roj',1,'kg','regex'),(v,8,'Zpera','zpera limon',1,'kg','regex');
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 update pedidos_wa_lineas set producto_normalizado='Zpera limonera' where pedido_id=v and orden=1;
 assert (select producto_normalizado='Zpera limonera' and creada_por_user and aprendida_antes='Zpera' and aprendida_at is not null from pedidos_wa_abreviaturas where abreviatura='zper limonera'), 'aprende lo que faltaba por entender';
 update pedidos_wa_lineas set producto_normalizado='Zuva' where pedido_id=v and orden=2;
 assert not exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zpera'), 'estaba bien entendido: no aprende';
 update pedidos_wa_lineas set producto_normalizado='Zpera roja' where pedido_id=v and orden=3;
 assert not exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zuva gorda'), 'otro producto que no tiene que ver: no aprende';
 update pedidos_wa_lineas set producto_normalizado='Zpera roja' where pedido_id=v and orden=4;
 assert not exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zpera dulce'), 'en duda, a la primera no';
 update pedidos_wa_lineas set producto_normalizado='Zpera roja' where pedido_id=w and orden=1;
 assert exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zpera dulce' and producto_normalizado='Zpera roja'), 'a la segunda sí';
 update pedidos_wa_lineas set producto_normalizado='Zpera limonera' where pedido_id=v and orden=5;
 update pedidos_wa_lineas set producto_normalizado='Zlima fina' where pedido_id=v and orden=6;
 assert exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zlimita' and producto_normalizado='Zlima fina'), 'lo que no existía se aprende';
 update pedidos_wa_lineas set producto_normalizado='No existe esto' where pedido_id=v and orden=8;
 assert not exists(select 1 from pedidos_wa_abreviaturas where abreviatura ~ '/|limon$'), 'ni líneas mal partidas ni productos inventados';
 -- Una palabra de base no la pisa el equipo, ni pasando por un nombre inventado; administración sí.
 insert into pedidos_wa_abreviaturas(abreviatura,producto_normalizado,creada_por_user) values ('zbase','Zpera',false);
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad,metodo) values (v,9,'Zinventado','zbase',1,'kg','regex');
 update pedidos_wa_lineas set producto_normalizado='Zuva' where pedido_id=v and orden=9;
 assert (select producto_normalizado='Zpera' and aprendida_at is null from pedidos_wa_abreviaturas where abreviatura='zbase'), 'la de base se queda';
 update pedidos_wa_lineas set producto_normalizado='Zinventado' where pedido_id=v and orden=9;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 assert (select is_admin()), 'es administración';
 update pedidos_wa_lineas set producto_normalizado='Zuva' where pedido_id=v and orden=9;
 assert (select producto_normalizado='Zuva' from pedidos_wa_abreviaturas where abreviatura='zbase'), 'administración sí';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 -- Al pesar, la línea se hace de nuevo: también enseña.
 select id into l from pedidos_wa_lineas where pedido_id=v and orden=7;
 perform pedidos_wa_nave_linea(l,'Zpera roja');
 assert exists(select 1 from pedidos_wa_abreviaturas where abreviatura='zpera roj' and producto_normalizado='Zpera roja'), 'al pesar también';
 perform set_config('test.uid','',false);
end $$;
reset test.uid;
do $$ begin assert not has_function_privilege('authenticated','public.pedidos_wa_aprender()','execute'); end $$;
delete from pedidos_wa_abreviaturas where abreviatura like 'z%'; delete from pedidos_wa_productos_holded where producto_normalizado like 'z%';
select 'aprender ok';
