reset test.uid;
insert into pedidos_wa_productos_holded(producto_normalizado,holded_product_id,holded_product_name) values
 ('patata torcal','pt','PATATA AGRIA TORCAL KG'),('banana p','bp','BANANA KG'),('perejil p','pp','PEREJIL MANOJO') on conflict do nothing;
insert into manager_lineas(id,factura_id,tipo,fecha,nombre,units,price) values
 ('p1','fv','VENTA',current_date,'Pitaya p',3.32,8),('p2','fv','VENTA',current_date,'Pitaya p',2.51,8),
 ('p3','fv','VENTA',current_date,'Bimi p',4,3),('p4','fv','VENTA',current_date,'Bimi p',2,3);
do $$ begin
 assert pedidos_wa_nave_sugerida('Patata torcal','saco',2)=30, 'saco fijo';
 assert pedidos_wa_nave_sugerida('Banana p','unidad',3) is null, 'pieza que va por kilo';
 assert pedidos_wa_nave_sugerida('Banana p','caja',1) is null and pedidos_wa_nave_sugerida('Bimi p','caja',1) is null, 'cajas';
 assert pedidos_wa_nave_sugerida('Banana p','kg',2.5)=2.5;
 assert pedidos_wa_nave_sugerida('Pitaya p','unidad',10) is null, 'sin KG en el nombre, pero al peso';
 assert pedidos_wa_nave_sugerida('Bimi p','unidad',4)=4 and pedidos_wa_nave_sugerida('Perejil p','unidad',1)=1 and pedidos_wa_nave_sugerida('Nuevo','unidad',1)=1, 'piezas';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 assert (select bool_and(l ? 'sugerida') from jsonb_array_elements(pedidos_wa_nave_listar((now() at time zone 'Europe/Madrid')::date)) p, jsonb_array_elements(p->'lineas') l), 'llega a la pantalla';
end $$;
reset test.uid;
select 'pesar ok';
