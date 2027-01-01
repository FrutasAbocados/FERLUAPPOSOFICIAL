-- Sin número se borra, aunque ya tenga lotes; con número, no. Y el precio que se pone al añadir es el que se cobra.
reset test.uid;
begin;
-- precio.sql deja el resolver real sin el interruptor del lote: aquí se llama con él.
create function public.pedidos_wa_resolver_completo_interno(p_pedido_id uuid, p_lote boolean) returns table(linea_id uuid, orden int, producto_normalizado text, cantidad numeric, unidad text, es_gratis boolean, iva_pct numeric, precio_resuelto numeric, precio_fuente text, precio_fecha date, total_estimado numeric, holded_product_id text, holded_product_name text, trazabilidad text) language sql stable as $$ select * from public.pedidos_wa_resolver_completo_interno(p_pedido_id) $$;
create or replace function public.pedidos_wa_resolver_completo(p_pedido_id uuid) returns table(linea_id uuid, orden int, producto_normalizado text, holded_product_id text, holded_product_name text, unidad text, es_gratis boolean, trazabilidad text, precio_fuente text, cantidad numeric, iva_pct numeric, precio_resuelto numeric, precio_fecha date) language sql stable as $$ select linea_id, orden, producto_normalizado, holded_product_id, holded_product_name, unidad, es_gratis, trazabilidad, precio_fuente, cantidad, iva_pct, precio_resuelto, precio_fecha from public.pedidos_wa_resolver_completo_interno(p_pedido_id) $$;
create function public.puede_operar_pedidos_wa() returns boolean language sql stable as $$ select public.pedidos_wa_nave_puede() $$;
create table if not exists public.facturacion_verifactu_simulaciones(borrador_id uuid);
grant usage on schema public to authenticated; grant select, insert, update, delete on public.pedidos_wa_lineas, public.pedidos_wa to authenticated;
create function pg_temp.err10(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; w uuid; b uuid; bl uuid; n int; r jsonb; x text; begin
 delete from repartos_jornada where fecha>=h-1;
 insert into manager_facturas(id,tipo,contact_id,fecha) select 'pv','VENTA',holded_contact_id,current_date-3 from pedidos_wa_clientes where id=c;
 insert into manager_lineas(id,factura_id,tipo,contact_id,fecha,nombre,price,tax_rate,units) select 'pv1','pv','VENTA',holded_contact_id,current_date-3,'Fresas KG',4.5,4,1 from pedidos_wa_clientes where id=c;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',true);
 assert not (select is_admin()), 'es trabajador';
 -- Precio del cliente, sin dejar rastro.
 select count(*) into n from pedidos_wa;
 r:=pedidos_wa_nave_precio(null,c,'Fresas KG','kg');
 assert (r->>'precio')::numeric=4.5 and r->>'medida'='kg', r::text;
 assert pedidos_wa_nave_precio(null,c,'Nunca vendido jamás','unidad')->>'precio' is null, 'sin precio, lo dice';
 assert (select count(*) from pedidos_wa)=n, 'no queda el pedido de la consulta';
 assert has_function_privilege('authenticated','pedidos_wa_precio_de_cliente(uuid,text,text)','execute')=false;
 -- Precio puesto por el equipo: se ve, avisa y se cobra.
 delete from notificaciones;
 v:=pedidos_wa_nave_anadir(null,c,h+1,'[{"producto":"Fresas KG","cantidad":2,"unidad":"kg","precio":5},{"producto":"Nunca vendido jamás","cantidad":1,"unidad":"unidad","precio":3},{"producto":"Fresas KG","cantidad":1,"unidad":"kg"}]');
 select string_agg(l->>'precio',' ') into x from jsonb_array_elements(pedidos_wa_nave_listar(h+1)) p, jsonb_array_elements(p->'lineas') l where p->>'id'=v::text;
 assert x in ('5 3 4.5','5 3 4.50'), x;
 assert (select count(*)=1 and min(cuerpo) like '%Fresas KG de 4,5 a 5 €%' and min(cuerpo) like '%Nunca vendido jamás a 3 €%' from notificaciones where tipo='precio_equipo'), (select string_agg(cuerpo,'|') from notificaciones);
 assert pg_temp.err10(format('select pedidos_wa_nave_anadir(null,%L,%L,''[{"producto":"X","cantidad":1,"unidad":"kg","precio":0}]'')',c,h+1)) is not null, 'a cero no';
 -- Escribiendo en la tabla, sin «Añadir», el equipo no pone precio; lo demás de la línea sí.
 set local role authenticated;
 assert pg_temp.err10(format('update pedidos_wa_lineas set precio_puesto=1 where pedido_id=%L',v)) like '%desde «Pedidos»%', 'precio directo';
 assert pg_temp.err10(format('insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad,precio_puesto) values (%L,9,''x'',''x'',1,''kg'',1)',v)) like '%desde «Pedidos»%', 'línea con precio directo';
 assert pg_temp.err10(format('update pedidos_wa_lineas set cantidad=cantidad where pedido_id=%L',v)) is null, 'la cantidad sí';
 assert pg_temp.err10(format('delete from pedidos_wa where id=%L',v)) like '%desde «Eliminar pedido»%', 'borrado directo';
 update pedidos_wa_lineas set unidad='caja' where pedido_id=v and orden=1;
 assert (select precio_puesto is null from pedidos_wa_lineas where pedido_id=v and orden=1), 'otra unidad: vuelve el precio de siempre';
 reset role;
 -- Con documento de Holded tampoco se borra, aunque se llame sin la pantalla.
 update pedidos_wa set holded_invoice_num='F-PRUEBA' where id=v;
 assert pg_temp.err10(format('select pedidos_wa_eliminar(%L)',v)) like '%documento en Holded%';
 update pedidos_wa set holded_invoice_num=null where id=v;
 -- Borrarlo, de mañana: desaparece y queda apuntado quién.
 perform pedidos_wa_eliminar(v);
 assert not exists(select 1 from pedidos_wa where id=v);
 assert (select por::text='00000000-0000-0000-0000-00000000000b' and jsonb_array_length(lineas)=3 and fecha_reparto=h+1 from pedidos_wa_borrados where pedido_id=v), 'apunte';

 -- Pesado y sin número (le falta un precio): ya tiene borrador con sus productos y lotes. Antes no se dejaba borrar.
 v:=pedidos_wa_nave_anadir(null,c,h+1,'[{"producto":"Fresas KG","cantidad":2,"unidad":"kg"},{"producto":"Sin precio ninguno","cantidad":1,"unidad":"unidad"}]');
 perform pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',cantidad)) from pedidos_wa_lineas where pedido_id=v));
 assert not exists(select 1 from facturacion_documentos where pedido_wa_id=v), 'sin número';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',true);
 perform pedidos_wa_cambiar_papel(v,'albaran');
 select f.id, l.id into b, bl from facturacion_borradores f join facturacion_borrador_lineas l on l.borrador_id=f.id where f.pedido_wa_id=v limit 1;
 assert bl is not null, 'hay borrador';
 insert into facturacion_linea_trazas(borrador_linea_id,borrador_id,fuente,manager_factura_id,manager_linea_id,cantidad_imputada,unidad,proveedor_nombre,fecha_compra,metodo,confianza)
  select bl,b,'compra_holded','pv','pv1',1,'kg','Proveedor',current_date-3,'manual','alta' where not exists(select 1 from facturacion_linea_trazas where borrador_id=b);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',true);
 perform pedidos_wa_eliminar(v);
 assert not exists(select 1 from pedidos_wa where id=v), 'borrado con lotes';
 assert (select estado='cancelled' and pedido_wa_id is null from facturacion_borradores where id=b);
 assert (select count(*) filter (where anula_traza_id is null)=count(*) filter (where anula_traza_id is not null) and count(*)>0 from facturacion_linea_trazas where borrador_id=b), 'lotes libres';

 -- Con número no se borra.
 v:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Fresas KG","cantidad":2,"unidad":"kg","precio":5}]');
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',2)) from pedidos_wa_lineas where pedido_id=v));
 assert r->>'numero' is not null and (r->>'base')::numeric=10, r::text;
 assert pg_temp.err10(format('select pedidos_wa_eliminar(%L)',v)) like '%no se borra, se corrige%';

 -- Hoy: pasadas las 4:00 se anula y los demás siguen con quien estaban.
 v:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Fresas KG","cantidad":1,"unidad":"kg"}]');
 w:=pedidos_wa_nave_anadir(null,c,h,'[{"producto":"Fresas KG","cantidad":1,"unidad":"kg"}]');
 perform pedidos_wa_eliminar(v);
 assert not exists(select 1 from jsonb_array_elements(pedidos_wa_nave_listar(h)) p where p->>'id'=v::text), 'ya no sale';
 assert exists(select 1 from pedidos_wa where id=v) = ((now() at time zone 'Europe/Madrid')::time >= '04:00'), 'anulado con el reparto en marcha';

 -- Reparto cerrado: el equipo no; administración sí.
 insert into repartos_jornada(fecha,empleado_id,enviado_at) select h,empleado_id,now() from pedidos_wa_ruta_del_dia(h) where pedido_id=w;
 if not pedidos_wa_nave_en_ventana(w) then
  assert pg_temp.err10(format('select pedidos_wa_eliminar(%L)',w)) like '%ya está cerrado%';
 else raise exception 'la prueba no llegó a cerrar el reparto'; end if;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',true);
 perform pedidos_wa_eliminar(w);
 perform set_config('test.uid','',true);
 assert pg_temp.err10(format('select pedidos_wa_nave_precio(null,%L,''x'',''kg'')',c)) like '%sin permiso%';
end $$;
rollback;
select 'borrar ok';
