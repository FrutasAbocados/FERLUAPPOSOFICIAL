-- El equipo cambia cualquier precio y quita cualquier producto; administración recibe el aviso.
reset test.uid;
delete from repartos_jornada_lineas where contact_id=(select holded_contact_id from pedidos_wa_clientes where id='00000000-0000-0000-0000-0000000000d9');
create function pg_temp.err8(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.l8(p uuid, c jsonb, e jsonb default '[]') returns jsonb language sql as $$ select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'cantidad',(c->>(n-1)::int)::numeric,'precio',(e->>(n-1)::int)::numeric))) from (select id,row_number() over (order by orden,id) n from pedidos_wa_lineas where pedido_id=p) x $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; l uuid; r jsonb; j jsonb; num text; doc uuid; n int; begin
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva,es_gratis) values (v,1,'Tomate',10,'kg',2,4,false),(v,2,'Limon',5,'kg',1,4,false),(v,3,'Pera',4,'kg',3,4,false),(v,4,'Perejil',1,'ud',null,4,true);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert not (select is_admin()), 'es trabajador';
 delete from notificaciones;
 -- La lista enseña el precio antes de pesar.
 select x into j from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert (j->'lineas'->0->>'precio')::numeric=2 and j->'lineas'->3->>'precio' is null, j::text;
 -- Cambia el tomate, repite el del limón y lo gratis sigue gratis.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l8(v,'[10,5,4,1]','[2.5,1,null,9]'),0); num:=r->>'numero'; select id into doc from facturacion_documentos where numero=num;
 assert (r->>'base')::numeric=25+5+12, r::text;
 select lineas into j from pedidos_wa_nave where pedido_id=v;
 assert (select count(*) from jsonb_array_elements(j) x where (x->>'equipo')::boolean)=1 and not j->0 ? 'antes', j::text;
 assert (select count(*)=1 and bool_and(cuerpo like '%Tomate de 2 a 2,5 €%' and cuerpo not like '%Limon%' and cuerpo not like '%Perejil%') from notificaciones where tipo='precio_equipo'), (select string_agg(cuerpo,'|') from notificaciones);
 -- Con el papel hecho: corregir solo el peso conserva el precio y no avisa otra vez; corregir el precio rehace el mismo papel.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l8(v,'[9,5,4,1]'),1);
 assert (r->>'base')::numeric=22.5+17 and (select count(*) from notificaciones where tipo='precio_equipo')=1, r::text;
 r:=pedidos_wa_nave_guardar(v,pg_temp.l8(v,'[9,5,4,1]','[null,null,3.5]'),2);
 assert r->>'numero'=num and (r->>'base')::numeric=22.5+5+14 and (select total from manager_facturas where doc_number=num)=(r->>'total')::numeric, r::text;
 assert exists(select 1 from notificaciones where cuerpo like '%Pera de 3 a 3,5 €%');
 -- Quita lo que pidió el cliente: papel, Manager, borrador y total al momento, y aviso.
 select id into l from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Limon';
 assert pedidos_wa_nave_linea(l) is null;
 select documento into r from facturacion_documentos where id=doc;
 assert r->>'numero'=num and (r->>'base')::numeric=36.5 and jsonb_array_length(r->'lineas')=3, r::text;
 assert (select total from manager_facturas where doc_number=num)=(r->>'total')::numeric and (select total from pedidos_wa_nave where pedido_id=v)=(r->>'total')::numeric
   and (select sum(total_provisional) from facturacion_borrador_lineas b join facturacion_borradores f on f.id=b.borrador_id where f.pedido_wa_id=v)=(r->>'total')::numeric, 'cuadra todo';
 assert exists(select 1 from notificaciones where tipo='linea_quitada' and cuerpo like '%ha quitado Limon (5 kg)%');
 -- Con algo recién añadido sin pesar se quita igual, y el papel se rehace al confirmar.
 perform pedidos_wa_nave_anadir(v,null,null,'[{"producto":"Mango","cantidad":1,"unidad":"kg"}]'); update pedidos_wa_lineas set precio=4 where pedido_id=v and producto_normalizado='Mango';
 perform pedidos_wa_nave_linea((select id from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Pera'));
 select veces into n from pedidos_wa_nave where pedido_id=v;
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(jsonb_build_object('id',id,'cantidad',case producto_normalizado when 'Tomate' then 9 else 1 end)) from pedidos_wa_lineas where pedido_id=v),n);
 assert (r->>'base')::numeric=26.5, r::text;
 perform pedidos_wa_nave_linea((select id from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Mango'));
 -- Queda el tomate y lo gratis. Si se quita el tomate no se cobra nada: el papel no puede seguir igual.
 select id into l from pedidos_wa_lineas where pedido_id=v and producto_normalizado='Tomate';
 perform pedidos_wa_nave_linea(l);
 assert (select coalesce(sum(cantidad*precio),0) from facturacion_lineas_vigentes(doc))=0, 'devuelto entero';
 -- Lo último de un pedido no se quita.
 assert pg_temp.err8(format('select pedidos_wa_nave_linea(%L)',(select id from pedidos_wa_lineas where pedido_id=v))) is not null;
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (v,1,'Tomate',10,'kg',2,4) returning id into l;
 assert pg_temp.err8(format('select pedidos_wa_nave_linea(%L)',l)) like '%lo único del pedido%';
 -- Cerrado con el repartidor: no se quita; el precio sale en su corrección.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l8(v,'[13]'),0); num:=r->>'numero';
 insert into repartos_jornada(id,empleado_id,fecha) select '00000000-0000-0000-0000-0000000000f8',id,h from empleados order by id desc limit 1 on conflict do nothing;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) select '00000000-0000-0000-0000-0000000000f8',contact_id,'x',(r->>'total')::numeric,'efectivo' from manager_facturas where doc_number=num;
 assert pg_temp.err8(format('select pedidos_wa_nave_linea(%L)',l)) like '%ya está cerrado%';
 r:=pedidos_wa_nave_guardar(v,pg_temp.l8(v,'[13]','[1.5]'),1);
 assert r->>'numero' like 'R2027-%' and (r->>'base')::numeric=-6.5, r::text;
 raise notice 'equipo ok';
end $$;
reset test.uid;
