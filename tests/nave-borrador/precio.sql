-- Resolver real de producción + precio por nombre.
drop function pedidos_wa_resolver_completo_interno(uuid, boolean);
\i supabase/migrations/20261224120000_precio_por_nombre.sql
\i supabase/migrations/20270101014858_agrupada_sin_precio.sql
insert into manager_facturas(id,tipo,contact_id,fecha) values ('v1','VENTA','h2','2026-12-01'),('v2','VENTA','h3',current_date-5);
insert into manager_lineas(id,factura_id,tipo,contact_id,fecha,nombre,price,tax_rate) values
 ('a','v1','VENTA','h2','2026-12-01','Micro cilantro',3.99,10),('b','v2','VENTA','h3',current_date-5,'BIMI',2.95,4);
insert into pedidos_wa(id,fecha,estado,cliente_id) values ('00000000-0000-0000-0000-000000000301',current_date,'borrador','00000000-0000-0000-0000-0000000000c2');
insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad) select '00000000-0000-0000-0000-000000000301',n,p,1,'unidad'
 from unnest(array['Micro cilantro','micro cilantro','Bimi','Nunca vendido']) with ordinality as t(p,n);
do $$ begin
 assert (select string_agg(precio_resuelto::numeric(9,2)||':'||precio_fuente||':'||iva_pct::int,' ' order by orden) from pedidos_wa_resolver_completo_interno('00000000-0000-0000-0000-000000000301'))
  = '3.99:historico_cliente:10 3.99:historico_cliente:10 2.95:tarifa_base:4 0.00:no_resuelto:4',
  (select string_agg(orden||'='||precio_resuelto||':'||precio_fuente||':'||iva_pct,' ' order by orden) from pedidos_wa_resolver_completo_interno('00000000-0000-0000-0000-000000000301'));
end $$;
-- Aguacate terreno: sale con su nombre y con el último precio del cliente, que está a nombre del Trops (sin ficha), no con uno viejo de la ficha.
insert into pedidos_wa_productos_holded(producto_normalizado,holded_product_id,holded_product_name) values ('aguacate terreno','trops','AGUACATE EXTRA TROPS KG') on conflict do nothing;
\i supabase/migrations/20270101102042_articulo_del_pedido.sql
insert into manager_facturas(id,tipo,contact_id,fecha) values ('v3','VENTA','h2','2026-05-01'),('v4','VENTA','h2','2026-12-20');
insert into manager_lineas(id,factura_id,tipo,contact_id,fecha,nombre,price,tax_rate,product_id) values
 ('c','v3','VENTA','h2','2026-05-01','AGUACATE EXTRA TROPS KG',9.99,4,'trops'),('d','v4','VENTA','h2','2026-12-20','AGUACATE EXTRA TROPS KG',4.99,4,'0');
insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad) values ('00000000-0000-0000-0000-000000000301',9,'Aguacate terreno',1,'caja');
do $$ begin
 assert (select holded_product_name||' '||precio_resuelto::numeric(9,2) from pedidos_wa_resolver_completo_interno('00000000-0000-0000-0000-000000000301') where orden=9) = 'AGUACATE TERRENO KG 4.99',
  (select holded_product_name||' '||precio_resuelto from pedidos_wa_resolver_completo_interno('00000000-0000-0000-0000-000000000301') where orden=9);
end $$;
select 'OK precio por nombre' as resultado;
