-- El Abuelo cobra su último precio, la caja de huevos son 30 docenas y la bolsa de zanahoria 5 kg.
reset test.uid;
begin;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; r jsonb; l jsonb; begin
 assert pedidos_wa_clave_producto('Docenas Huevo M')=pedidos_wa_clave_producto('HUEVOS M DOCENA') and pedidos_wa_clave_producto('Champiñón  Entero KG')=pedidos_wa_clave_producto('champiñon entero');
 assert pedidos_wa_clave_producto('Huevos L')<>pedidos_wa_clave_producto('Huevos M') and pedidos_wa_clave_producto('Cebolla morada')<>pedidos_wa_clave_producto('Cebolla');
 assert pedidos_wa_envase_fijo('Huevos l','caja')=30 and pedidos_wa_envase_fijo('Huevos','carton') is null and pedidos_wa_envase_fijo('Docena huevos xl','caja') is null
   and pedidos_wa_envase_fijo('Tomate huevo de toro','caja') is null and pedidos_wa_envase_fijo('Zanahoria','bolsa')=5 and pedidos_wa_envase_fijo('Zanahoria baby','bolsa') is null;
 assert pedidos_wa_nave_medida('Huevos l','caja')='doc' and pedidos_wa_nave_medida('Tomate huevo de toro KG','caja')='kg';
 assert pedidos_wa_nave_sugerida('Huevos l','caja',2)=60 and pedidos_wa_nave_sugerida('Zanahoria','bolsa',2)=10 and pedidos_wa_nave_sugerida('Fresas KG','kg',2)=2;
 assert pedidos_wa_nave_habitual('Huevos l','caja')->>'normal'='30' and pedidos_wa_nave_habitual('Huevos l','caja')->>'maximo' is null;
 insert into manager_contactos(id,nombre) values ('abuelo','PRUEBA PROPIA');
 insert into manager_facturas(id,tipo,contact_id,fecha) values ('ab1','VENTA','abuelo',current_date-9),('ab2','VENTA','abuelo',current_date-3);
 insert into manager_lineas(id,factura_id,tipo,contact_id,fecha,nombre,price,tax_rate,units) values
  ('ab1l','ab1','VENTA','abuelo',current_date-9,'Docena Huevos L',2.5,4,30),('ab2l','ab2','VENTA','abuelo',current_date-3,'Docena Huevos L',2.99,4,30);
 insert into pedidos_wa(cliente_id,fecha,texto_original,estado) values (c,h,'x','confirmado') returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,cantidad,unidad,producto_normalizado,producto_raw,metodo) values (v,1,1,'caja','Huevos l','Huevos l','manual');
 r:=pedidos_wa_albaran_valorado_interno(v,null,false);
 assert not r ? 'sin_membrete' and (r->'lineas'->0->>'precio')::numeric<>2.99, 'los demás clientes no ven sus precios: '||r::text;
 update pedidos_wa_clientes set tipo_factura='DRIVE' where id=c;
 assert not pedidos_wa_albaran_valorado_interno(v,null,false) ? 'sin_membrete', 'facturar aparte no basta';
 update pedidos_wa_clientes set contacto_ventas_a_mano='abuelo' where id=c;
 r:=pedidos_wa_albaran_valorado_interno(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',30)) from pedidos_wa_lineas where pedido_id=v),false); l:=r->'lineas'->0;
 assert (l->>'precio')::numeric=2.99 and (r->>'base')::numeric=89.70 and (r->>'cuota')::numeric=3.59 and (r->>'total')::numeric=93.29 and (r->>'sin_membrete')::boolean, r::text;
end $$;
rollback;
select 'abuelo ok';
