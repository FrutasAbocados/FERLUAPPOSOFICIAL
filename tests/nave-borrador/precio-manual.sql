-- El precio puesto a mano en el borrador manda al pesar, y sirve también para lo que nunca se ha vendido.
reset test.uid;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date; v uuid; r jsonb; begin
 h:=(now() at time zone 'Europe/Madrid')::date;
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'pendiente',c) returning id into v;
 assert (select estado from pedidos_wa where id=v)='confirmado', 'un pedido sin confirmar se pesaba y salía sin factura';
 update pedidos_wa set estado='cancelado' where id=v;  delete from facturacion_borradores where pedido_wa_id=v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (v,1,'Tomate',10,'kg',2,4),(v,2,'Grosella nueva',8,'unidad',null,4);
 update pedidos_wa set estado='confirmado' where id=v;
 perform facturacion_crear_borrador_desde_pedido_internal(v) where not exists(select 1 from facturacion_borradores where pedido_wa_id=v);
 update facturacion_borrador_lineas l set precio_unitario=case when p.orden=1 then 3.95 else 4.5 end, precio_estado='manual', precio_fuente='manual'
   from pedidos_wa_lineas p where p.id=l.pedido_wa_linea_id and p.pedido_id=v;
 assert found, 'sin borrador que probar';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',case when orden=1 then 9 else 8 end)) from pedidos_wa_lineas where pedido_id=v),0);
 assert (r->>'base')::numeric=9*3.95+8*4.5, r::text;
 assert not exists(select 1 from jsonb_array_elements(r->'lineas') l where (l->>'sin_precio')::boolean), r::text;
end $$;
reset test.uid;
