-- Avisa del precio por debajo de la última compra o casi, sin enseñar el coste.
reset test.uid;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; a uuid; b uuid; j jsonb; begin
 insert into manager_coste_factura_historial(tipo_clave,clave,fecha,coste_eur) values ('nombre','yuca f',h-1,2.5),('nombre','yuca f',h-30,1),('nombre','vieja f',h-90,9),('nombre','caja f',h,10),('producto','pf',h,4),('nombre','manual f',h,1);
 insert into manager_costes_manuales_nombre values ('manual f',3,null);
 insert into manager_costes_manuales values ('pcad',3,h-50,h-1);
 assert (select array_agg(coalesce(pedidos_wa_nave_precio_flojo(i,n,p),'-') order by o) from (values (1,null,'Yuca f',2.45),(2,null,'Yuca f',2.5),(3,null,'Yuca f',2.74),(4,null,'Yuca f',2.75),(5,null,'Vieja f',1),(6,null,'Caja f',2.49),(7,'pf','otra',3.99),(8,null,'Manual f',2.9),(9,null,'Yuca f',0),(10,'0','Nada',1),(11,'pcad','x',2)) t(o,i,n,p))
   = array['bajo','justo','justo','-','-','-','bajo','bajo','-','-','-'], 'límites';
 -- El nombre del pedido manda sobre el de la ficha.
 insert into pedidos_wa_productos_holded(producto_normalizado,holded_product_id,holded_product_name) values ('terreno f','pf','OTRA');
 assert pedidos_wa_nave_precio_flojo('pf','Terreno f',3.99)='bajo', 'sin coste propio';
 insert into manager_costes_manuales_nombre values ('terreno f',2,null);
 assert pedidos_wa_nave_precio_flojo('pf','Terreno f',3.99) is null and pedidos_wa_nave_precio_flojo('pf','Terreno f',1.99)='bajo', 'coste del terreno';
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva,es_gratis) values (v,1,'Yuca f',2,'kg',2.45,4,false) returning id into a;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva,es_gratis) values (v,2,'Yuca f',2,'kg',2.45,4,true) returning id into b;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 select x into j from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert j->'lineas'->0->>'precio_flojo'='bajo' and j->'lineas'->1->>'precio_flojo' is null, j::text;
 assert j::text !~ 'coste', 'el coste no sale';
 assert pedidos_wa_nave_revisar_precios(v,jsonb_build_array(jsonb_build_object('id',a,'precio',1.9),jsonb_build_object('id',b,'precio',1.9)))=jsonb_build_object(a,'bajo'), 'al escribirlo';
 assert pedidos_wa_nave_revisar_precios(v,jsonb_build_array(jsonb_build_object('id',a,'precio',3.99)))='{}', 'precio bueno';
 perform set_config('test.uid','',false); update pedidos_wa set fecha=h-20 where id=v; perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert pedidos_wa_nave_revisar_precios(v,jsonb_build_array(jsonb_build_object('id',a,'precio',1.9)))='{}', 'pedido viejo: no contesta';
 assert not has_function_privilege('authenticated','pedidos_wa_nave_precio_flojo(text,text,numeric)','execute') and not has_function_privilege('anon','pedidos_wa_nave_revisar_precios(uuid,jsonb)','execute');
 raise notice 'precio flojo ok';
end $$;
reset test.uid;
