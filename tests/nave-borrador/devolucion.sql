-- Devolución en negativo, quitar lo añadido por error y cambiar un producto por otro. Todo hecho por un trabajador.
reset test.uid;
delete from repartos_jornada_lineas where contact_id=(select holded_contact_id from pedidos_wa_clientes where id='00000000-0000-0000-0000-0000000000d9'); -- cierres de las pruebas anteriores
create function pg_temp.err7(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.l7(p uuid, c jsonb) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('id',id,'cantidad',(c->>(n-1)::int)::numeric)) from (select id,row_number() over (order by orden,id) n from pedidos_wa_lineas where pedido_id=p) x $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; w uuid; l uuid; k uuid; r jsonb; num text; doc uuid; begin
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad,precio,iva) values (v,1,'Tomate','tom azul',10,'kg',2,4),(v,2,'Limon','limon',5,'kg',1,4);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert not (select is_admin()), 'es trabajador';
 -- Quitar lo añadido.
 perform pedidos_wa_nave_anadir(v,null,null,'[{"producto":"Mango","cantidad":3.69,"unidad":"kg"},{"producto":"Error","cantidad":1,"unidad":"kg"}]');
 select id into l from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Error';
 k:=pedidos_wa_nave_linea(l);
 assert k is null and not exists(select 1 from pedidos_wa_lineas where id=l), 'quitada';
 assert pg_temp.err7(format('select pedidos_wa_nave_linea(%L)',l)) like '%acaba de cambiar%';
 select id into l from pedidos_wa_lineas where pedido_id=v and orden=1;
 -- Cambiar: mismo sitio, misma cantidad, conserva lo que escribió el cliente.
 k:=pedidos_wa_nave_linea(l,' Tomate azul kg ');
 assert (select orden=1 and cantidad=10 and unidad='kg' and producto_normalizado='Tomate azul kg' and producto_raw='tom azul' and not anadida_equipo from pedidos_wa_lineas where id=k) and not exists(select 1 from pedidos_wa_lineas where id=l), 'cambiado';
 assert pedidos_wa_nave_linea(k,'tomate AZUL kg')=k, 'el mismo no hace nada';
 assert pg_temp.err7(format('select pedidos_wa_nave_linea(%L,'' '')',k)) like '%elige%';
 update pedidos_wa_lineas set precio=case orden when 1 then 3 when 2 then 1 else 4 end, iva=4 where pedido_id=v;
 -- Devolución: resta en el mismo papel.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l7(v,'[9.5,5,-3.69]'),0); num:=r->>'numero';
 assert num like 'F2027-%' and (r->>'base')::numeric=28.5+5-14.76 and (r->>'total')::numeric=18.74+0.75, r::text;
 assert (select sum(total_provisional) from facturacion_borrador_lineas b join facturacion_borradores f on f.id=b.borrador_id where f.pedido_wa_id=v)=(r->>'total')::numeric, 'borrador cuadra';
 select id into doc from facturacion_documentos where numero=num;
 assert (select sum(units) from manager_lineas where factura_id='ao-'||doc)=9.5+5-3.69 and (select total from manager_facturas where doc_number=num)=(r->>'total')::numeric, 'Manager';
 select x into r from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert (r->>'abierto')::boolean and (select (x->>'servido')::numeric=-3.69 and (x->>'anadida')::boolean and x->>'medida'='kg' from jsonb_array_elements(r->'lineas') x where x->>'producto'='Mango'), r::text;
 -- Con papel de hoy se puede cambiar un producto.
 select id into l from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Mango';
 k:=pedidos_wa_nave_linea(l,'Papaya'); update pedidos_wa_lineas set precio=4, iva=4 where id=k;
 r:=pedidos_wa_nave_guardar(v,pg_temp.l7(v,'[9.5,5,-1]'),1);
 assert r->>'numero'=num and (r->>'base')::numeric=29.5 and jsonb_array_length(r->'lineas')=3, r::text;
 assert (select total from facturacion_documentos where id=doc)=(r->>'total')::numeric and (select sum(total_provisional) from facturacion_borrador_lineas b join facturacion_borradores f on f.id=b.borrador_id where f.pedido_wa_id=v)=(r->>'total')::numeric, 'borrador cuadra tras cambiar';
 -- Cerrado: no se cambia ni se pone una devolución nueva; la que había se puede corregir y sale en su rectificativa.
 insert into repartos_jornada(id,empleado_id,fecha) select '00000000-0000-0000-0000-0000000000f7',id,h from empleados limit 1;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) select '00000000-0000-0000-0000-0000000000f7',contact_id,'x',(r->>'total')::numeric,'efectivo' from manager_facturas where doc_number=num;
 assert not facturacion_documento_editable(doc), 'cerrado';
 assert pg_temp.err7(format('select pedidos_wa_nave_linea(%L,''Otro'')',k)) like '%ya está cerrado%';
 assert pg_temp.err7(format('select pedidos_wa_nave_guardar(%L,%L,2)',v,pg_temp.l7(v,'[9.5,-5,-1]'))) like '%Venta nueva%';
 assert pg_temp.err7(format('select pedidos_wa_nave_guardar(%L,%L,2)',v,pg_temp.l7(v,'[9.5,5,-2]'))) like '%Venta nueva%', 'cerrado: la devolución no crece';
 assert pg_temp.err7(format('select pedidos_wa_nave_guardar(%L,%L,2)',v,pg_temp.l7(v,'[0,0,-1]'))) like '%más de lo que se facturó%', 'nunca en negativo';
 r:=pedidos_wa_nave_guardar(v,pg_temp.l7(v,'[9.5,5,-0.5]'),2);
 assert r->>'numero' like 'R2027-%' and (r->>'base')::numeric=2, r::text;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 if (select is_admin()) then
   assert pg_temp.err7(format('select facturacion_rectificar_interno(%L,%L,''prueba'',null)',doc,(select jsonb_agg(jsonb_build_object('id',x.id,'precio',x.precio,'cantidad',case when x.cantidad<0 then -50 else x.cantidad end)) from facturacion_lineas_vigentes(doc) x))) like '%más de lo que se facturó%', 'ni administración';
 else raise exception 'la prueba necesita una cuenta de administración'; end if;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 -- Solo devolución: se guarda, pero no sale una factura en negativo.
 w:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Limon","cantidad":2,"unidad":"kg"}]'); update pedidos_wa_lineas set precio=1, iva=4 where pedido_id=w;
 r:=pedidos_wa_nave_guardar(w,pg_temp.l7(w,'[-2]'),0);
 assert r->>'numero' is null and r->>'emision_pendiente' like '%rectificativa%' and not exists(select 1 from facturacion_documentos where pedido_wa_id=w), r::text;
 -- Venta nueva vacía: se anula.
 w:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Limon","cantidad":2,"unidad":"kg"}]');
 perform pedidos_wa_nave_linea((select id from pedidos_wa_lineas where pedido_id=w));
 assert (select estado from pedidos_wa where id=w)='cancelado', 'anulada';
 -- Días pasados y sin permiso.
 perform set_config('test.uid','',false);
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-6,'confirmado',c) returning id into w;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad) values (w,1,'Limon','limon',1,'kg') returning id into l;
 assert pg_temp.err7(format('select pedidos_wa_nave_linea(%L,''Kiwi'')',l)) like '%sin permiso%';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert pg_temp.err7(format('select pedidos_wa_nave_linea(%L,''Kiwi'')',l)) like '%ya está cerrado%';
end $$;
reset test.uid;
-- Kilo o unidad: por el nombre de la factura o por cómo se vende, no por cómo se pidió.
insert into pedidos_wa_productos_holded(producto_normalizado,holded_product_id,holded_product_name,source) values ('lima','plima','LIMA KG','manual'),('carbon','pcarbon','CARBON','manual');
insert into manager_facturas(id,tipo,subtipo,fecha) values ('fm','VENTA','invoice',current_date);
insert into manager_lineas(id,factura_id,tipo,fecha,nombre,product_id,units,price) values ('m1','fm','VENTA',current_date,'CARBON','pcarbon',3,26),('m2','fm','VENTA',current_date,'RARO SUELTO','ps',1.35,5),('m3','fm','VENTA',current_date,'TOMATE AZUL KG',null,4.1,7),('m4','fm','VENTA',current_date,'TOMATE AZUL KG','0',4.2,7),('m5','fm','VENTA',current_date,'TOMATE AZUL KG',null,4.3,7),('m6','fm','VENTA',current_date,'ESCRITO UNA VEZ',null,1,7);
do $$ declare r jsonb; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',true);
 r:=pedidos_wa_nave_catalogo()->'productos';
 assert r @> '[{"nombre":"Tomate azul kg","unidad":"kg"}]' and not r @> '[{"nombre":"ESCRITO UNA VEZ"}]', r::text;
 assert pedidos_wa_nave_medida('PATATA N3 CLASIFICADA','saco')='kg' and pedidos_wa_nave_sugerida('PATATA N3 CLASIFICADA','saco',2)=50, 'saco de 25';
 assert pedidos_wa_nave_medida('PATATA VITACRESS','unidad')='kg' and pedidos_wa_nave_sugerida('Vitacress','unidad',2) is null, 'vitacress al peso';
 assert pedidos_wa_nave_medida('CESTA FRUTA 6,5 KG','unidad')='ud' and pedidos_wa_nave_medida('Lima','unidad')='kg' and pedidos_wa_nave_medida('Carbon','saco')='ud' and pedidos_wa_nave_medida('Raro suelto','caja')='kg' and pedidos_wa_nave_medida('Nuevo','kg')='kg' and pedidos_wa_nave_medida('Nuevo','caja')='ud' and pedidos_wa_nave_medida('HUEVOS M DOCENA','carton')='doc';
 assert not has_function_privilege('anon','pedidos_wa_nave_linea(uuid,text,text)','execute') and not has_function_privilege('authenticated','pedidos_wa_nave_medida(text,text)','execute');
 raise notice 'devolucion ok';
end $$;
