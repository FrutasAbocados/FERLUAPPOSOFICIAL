-- Venta sin WhatsApp y producto de más, hechos por un trabajador.
reset test.uid;
create function pg_temp.err4(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
insert into manager_facturas(id,tipo,subtipo,fecha) values ('fv','VENTA','invoice',current_date);
insert into manager_lineas(id,factura_id,tipo,fecha,nombre,product_id,units,price) values ('1','fv','VENTA',current_date,'CESTA FRUTA 6,5 KG','prodcesta',1,13),
 ('2','fv','VENTA',current_date,'DOBLE','d1',1,1),('3','fv','VENTA',current_date,'DOBLE','d2',1,1),
 ('4','fv','VENTA',current_date-400,'VIEJO','viejo',1,1),('5','fv','VENTA',current_date,'CESTA OTRO NOMBRE','prodcesta',1,1);
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; r jsonb; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert not (select is_admin()) and pedidos_wa_nave_puede(), 'es trabajador';
 r:=pedidos_wa_nave_catalogo();
 assert r->'productos' @> '[{"nombre":"CESTA FRUTA 6,5 KG","unidad":"unidad"}]' and r->'clientes' @> '[{"nombre":"BAR NUEVO","papel":"factura"}]', r::text;
 assert pg_temp.err4(format('select pedidos_wa_nave_anadir(null,%L,%L,''[{"producto":"X","cantidad":1,"unidad":"kg"}]'')',c,h-3)) like '%hoy o mañana%';
 assert pg_temp.err4(format('select pedidos_wa_nave_anadir(null,%L,%L,''[{"producto":"X","cantidad":0,"unidad":"kg"}]'')',c,h)) like '%cantidad%';
 v:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"CESTA FRUTA 6,5 KG","cantidad":3,"unidad":"unidad"}]');
 assert (select estado='confirmado' and fecha=h-1 and created_by is not null from pedidos_wa where id=v), 'pedido';
 assert (select holded_product_id from pedidos_wa_productos_holded where producto_normalizado='cesta fruta 6,5 kg')='prodcesta', 'enlazado a su precio';
 assert pedidos_wa_nave_anadir(v,null,null,'[{"producto":"Limon","cantidad":2.5,"unidad":"kg"}]')=v;
 assert (select string_agg(orden||producto_normalizado,';' order by orden) from pedidos_wa_lineas where pedido_id=v)='1CESTA FRUTA 6,5 KG;2Limon';
 -- Nombre ambiguo, producto viejo o ya enlazado: el equipo no crea enlaces.
 perform pedidos_wa_nave_anadir(null,c,h,'[{"producto":"DOBLE","cantidad":1,"unidad":"kg"},{"producto":"VIEJO","cantidad":1,"unidad":"kg"},{"producto":"CESTA OTRO NOMBRE","cantidad":1,"unidad":"kg"}]');
 assert not exists (select 1 from pedidos_wa_productos_holded where producto_normalizado in ('doble','viejo','cesta otro nombre')), 'enlaces indebidos';
 -- El precio lo pone aquí la prueba (en real lo resuelve la función de precios).
 update pedidos_wa_lineas set precio=case orden when 1 then 13 else 2 end where pedido_id=v;
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',cantidad)) from pedidos_wa_lineas where pedido_id=v));
 assert r->>'numero' like 'F2027-%' and (r->>'base')::numeric=44, r::text;
 assert pg_temp.err4(format('select pedidos_wa_nave_anadir(%L,null,null,''[{"producto":"X","cantidad":1,"unidad":"kg"}]'')',v)) is null, 'el mismo día se añade al mismo';
 delete from pedidos_wa_lineas where pedido_id=v and producto_normalizado='X';
 -- Una venta suelta en albarán, aunque el cliente vaya con factura. Solo administración, y solo antes de salir el papel.
 v:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Limon","cantidad":1,"unidad":"kg"}]');
 assert pg_temp.err4(format('select pedidos_wa_cambiar_papel(%L,''albaran'')',v)) like '%solo administración%';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 perform pedidos_wa_cambiar_papel(v,'albaran');
 assert (select x->>'papel'='albaran' from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text), 'se ve en el pedido';
 update pedidos_wa_lineas set precio=2 where pedido_id=v;
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',cantidad)) from pedidos_wa_lineas where pedido_id=v));
 assert r->>'numero' like 'A2027-%' and r->>'clase'='albaran', r::text;
 assert (select m.subtipo='waybill' from manager_facturas m join facturacion_documentos d on m.id='ao-'||d.id where d.pedido_wa_id=v), 'Manager lo ve como albarán';
 assert pg_temp.err4(format('select pedidos_wa_cambiar_papel(%L,''factura'')',v)) like '%ya tiene su documento%';
 perform set_config('test.uid','',false);
 assert pg_temp.err4('select pedidos_wa_nave_catalogo()') like '%sin permiso%';
end $$;
-- Lo marcado como «Falta» no va en el papel y queda apuntado al cliente; si al final se sirve, se borra.
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=date '2027-01-02'; v uuid; r jsonb; a uuid; b uuid; z uuid; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 insert into pedidos_wa(cliente_id,fecha,estado) values (c,h-1,'confirmado') returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,cantidad,unidad,producto_normalizado,producto_raw,precio) values (v,1,8,'unidad','Limon','x',2) returning id into a;
 insert into pedidos_wa_lineas(pedido_id,orden,cantidad,unidad,producto_normalizado,producto_raw,precio) values (v,2,1.5,'kg','Lima','x',2) returning id into b;
 perform pedidos_wa_nave_guardar(v,jsonb_build_array(jsonb_build_object('id',a,'cantidad',0),jsonb_build_object('id',b,'cantidad',2)));
 assert (select descripcion='Debemos 8 ud Limon' and tipo='falta' and estado='pendiente' and fecha=h from incidencias where origen_pedido_id=v), (select descripcion from incidencias where origen_pedido_id=v);
 r:=pedidos_wa_nave_documentos(v)->0;
 assert jsonb_array_length(r->'lineas')=1 and r->'lineas'->0->>'id'=b::text and r->>'numero' is not null, r::text;
 assert (select jsonb_array_length(documento->'lineas')=2 from facturacion_documentos where pedido_wa_id=v), 'el documento guardado lo conserva para poder corregirlo';
 -- Lo corrige otra persona: el apunte cambia igual.
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 perform pedidos_wa_nave_guardar(v,jsonb_build_array(jsonb_build_object('id',a,'cantidad',0),jsonb_build_object('id',b,'cantidad',0.5)),1);
 assert (select count(*)=1 and min(descripcion)='Debemos 8 ud Limon' from incidencias where origen_pedido_id=v);
 perform pedidos_wa_nave_guardar(v,jsonb_build_array(jsonb_build_object('id',a,'cantidad',8),jsonb_build_object('id',b,'cantidad',2)),2);
 assert not exists (select 1 from incidencias where origen_pedido_id=v), 'servido: se borra';
 -- A medias: por unidades se apunta la diferencia; al peso o con decimales, no.
 perform pedidos_wa_nave_guardar(v,jsonb_build_array(jsonb_build_object('id',a,'cantidad',5),jsonb_build_object('id',b,'cantidad',1)),3);
 assert (select descripcion='Debemos 3 ud Limon' from incidencias where origen_pedido_id=v), coalesce((select descripcion from incidencias where origen_pedido_id=v),'nada')||' '||pedidos_wa_nave_medida('Limon','unidad');
 perform pedidos_wa_nave_guardar(v,jsonb_build_array(jsonb_build_object('id',a,'cantidad',7.5),jsonb_build_object('id',b,'cantidad',1)),4);
 assert not exists (select 1 from incidencias where origen_pedido_id=v), 'con decimales es peso';
 -- El papel lleva el lote del registro; sin compra de 15 días va en blanco y avisa una sola vez.
 delete from notificaciones where tipo='sin_lote';
 insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura) values ('00000000-0000-0000-0000-0000000000e9','P',h-40,'VIEJA');
 insert into pedidos_wa_compras_lineas(compra_id,orden,descripcion,unidad,cantidad,importe,lote) values ('00000000-0000-0000-0000-0000000000e9',1,'Producto ZQ','unidad',100,50,'L-VIEJO');
 insert into pedidos_wa_lineas(pedido_id,orden,cantidad,unidad,producto_normalizado,producto_raw,precio) values (v,3,2,'unidad','Producto ZQ','x',2) returning id into z;
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',cantidad,'precio',2)) from pedidos_wa_lineas where pedido_id=v),5);
 assert (select l->>'lote' is null from jsonb_array_elements(r->'lineas') l where l->>'id'=z::text), 'viejo: en blanco '||r::text;
 assert (select count(*)=1 from notificaciones where tipo='sin_lote' and payload->'productos' ? 'Producto ZQ'), 'avisa';
 insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura) values ('00000000-0000-0000-0000-0000000000ea','P',h-2,'NUEVA');
 insert into pedidos_wa_compras_lineas(compra_id,orden,descripcion,unidad,cantidad,importe,lote) values ('00000000-0000-0000-0000-0000000000ea',1,'Producto ZQ','unidad',100,50,'L-BUENO');
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',case when id=z then 1 else cantidad end,'precio',2)) from pedidos_wa_lineas where pedido_id=v),6);
 assert (select l->>'lote'='L-BUENO' from jsonb_array_elements(r->'lineas') l where l->>'id'=z::text), r::text;
 assert (select count(*)=1 from notificaciones where tipo='sin_lote' and payload->'productos' ? 'Producto ZQ'), 'una vez';
end $$;
reset test.uid;
-- Supabase rechaza desde la app los UPDATE y DELETE sin WHERE; aquí no salta solo, así que se busca en el código.
do $$ declare f record; d text; m text; begin
 for f in select proname, pg_get_functiondef(oid) as d from pg_proc where pronamespace='public'::regnamespace and prokind='f' loop
  d := regexp_replace(f.d,'--[^\n]*','','g');
  while d ~ '\([^()]*\)' loop d := regexp_replace(d,'\([^()]*\)','#','g'); end loop;
  for m in select r[1] from regexp_matches(d,'((?:\mupdate\s+(?:only\s+)?[a-z_.]+(?:\s+(?:as\s+)?[a-z_]+)?\s+set\s|\mdelete\s+from\s)[^;]*;)','gi') r loop
   assert m ~* '\mwhere\M', f.proname || ' sin WHERE: ' || m;
  end loop;
 end loop;
end $$;
select 'anadir ok';
