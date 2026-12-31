-- El equipo corrige siempre: mismo número el mismo día, rectificativa sola después.
reset test.uid;
create function pg_temp.err5(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.ls(p uuid, c jsonb) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('id',id,'cantidad',(c->>(orden-1))::numeric)) from pedidos_wa_lineas where pedido_id=p $$;
create temp table h6 as select (now() at time zone 'Europe/Madrid')::date d;
grant select on h6 to public;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date; v uuid; w uuid; r jsonb; num text; doc uuid; n int; antes int; t numeric; begin
 select d into h from h6;
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (v,1,'Tomate',10,'kg',2,4),(v,2,'Papaya rara',1,'unidad',null,4);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 -- Sin precio: se guarda el peso y se pide el precio.
 r:=pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[9.5,1.2]'),0);
 assert r->>'numero' is null and (select (lineas->1->>'sin_precio')::boolean or (lineas->0->>'sin_precio')::boolean from pedidos_wa_nave where pedido_id=v), r::text;
 -- El trabajador pone el precio que falta; mandar el que ya había no cuenta como cambio.
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(l||jsonb_build_object('precio',case when p.orden=1 then 2 else 3.95 end)) from jsonb_array_elements(pg_temp.ls(v,'[9.5,1.2]')) l join pedidos_wa_lineas p on p.id=(l->>'id')::uuid),1);
 num:=r->>'numero'; assert num like 'F2027-%' and (r->>'base')::numeric=19+4.74, r::text;
 assert (select count(*) from notificaciones where tipo='precio_equipo' and cuerpo like '%Papaya rara a 3,95%')=1, 'aviso a administración';
 -- Repetir el mismo envío (sin cobertura) no hace nada; otro móvil con la pantalla vieja no pisa.
 assert pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[9.5,1.2]'),1)->>'numero'=num;
 assert (select veces from pedidos_wa_nave where pedido_id=v)=2;
 assert pg_temp.err5(format('select pedidos_wa_nave_guardar(%L,%L,1)',v,pg_temp.ls(v,'[7,1]'))) like '%acaba de cambiar%';
 -- Se equivocó: mismo número, importe nuevo, versión anterior guardada y Manager al día.
 select id into doc from facturacion_documentos where numero=num;
 select siguiente into antes from facturacion_series where clase='factura';
 r:=pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[8,1.2]'),2);
 assert r->>'numero'=num and (r->>'base')::numeric=16+4.74 and r->>'clase'='factura' and r->'emisor' is not null, r::text;
 assert (select siguiente from facturacion_series where clase='factura')=antes, 'no gasta número';
 assert (select total from facturacion_documentos where id=doc)=(r->>'total')::numeric and (select total from manager_facturas where doc_number=num)=(r->>'total')::numeric;
 assert (select count(*) from manager_facturas where doc_number=num)=1 and (select sum(units) from manager_lineas where factura_id='ao-'||doc)=9.2;
 assert (select count(*)=1 and min(base)=23.74 from facturacion_documentos_versiones where documento_id=doc), 'versión anterior';
 -- Puso mal el precio que él mismo puso: lo cambia.
 r:=pedidos_wa_nave_guardar(v,(select jsonb_agg(l||jsonb_build_object('precio',case when p.orden=2 then 4 end)) from jsonb_array_elements(pg_temp.ls(v,'[8,1.2]')) l join pedidos_wa_lineas p on p.id=(l->>'id')::uuid),3);
 assert (r->>'base')::numeric=20.8, r::text;
 -- Olvidó un producto: entra en el mismo papel.
 assert pedidos_wa_nave_anadir(v,null,null,'[{"producto":"Limon","cantidad":2,"unidad":"kg"}]')=v;
 update pedidos_wa_lineas set precio=1 where pedido_id=v and producto_normalizado='Limon';
 assert pg_temp.err5(format('select pedidos_wa_nave_guardar(%L,%L,4)',v,(select jsonb_agg(l) from jsonb_array_elements(pg_temp.ls(v,'[8,1.2,2]')) with ordinality x(l,o) where o<3))) like '%acaba de cambiar%';
 r:=pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[8,1.2,2]'),4);
 assert r->>'numero'=num and (r->>'base')::numeric=22.8, r::text;
 -- Fuera de este camino el documento sigue sin poder tocarse.
 assert pg_temp.err5(format('update facturacion_documentos set total=1 where id=%L',doc)) like '%no se modifica%';
 assert pg_temp.err5('delete from facturacion_documentos_versiones') like '%no se modifica%';
 -- Ya en un cierre: sale una rectificativa sola por la diferencia.
 t:=(r->>'total')::numeric;
 insert into repartos_jornada(id,empleado_id,fecha) select '00000000-0000-0000-0000-0000000000c6',id,h from empleados limit 1;
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) select '00000000-0000-0000-0000-0000000000c6',contact_id,'x',t,'efectivo' from manager_facturas where doc_number=num;
 assert (select count(*) from repartos_jornada_lineas where numero_documento=num)=1, 'unida al cierre';
 r:=pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[7,1.2,0]'),5);
 assert r->>'numero' like 'R2027-%' and (r->>'base')::numeric=-4 and r->'corrige'->>'numero'=num, r::text;
 assert (select total from facturacion_documentos where id=doc)=t, 'la original no cambia';
 assert jsonb_array_length(pedidos_wa_nave_documentos(v))=2;
 -- Y otra vez: lo marcado «Falta» sí había ido.
 r:=pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[7,1.2,2]'),6);
 assert r->>'numero' like 'R2027-%' and (r->>'base')::numeric=2, r::text;
 -- Repetir ese envío no saca otra.
 select count(*) into n from facturacion_documentos where corrige_id=doc;
 perform pedidos_wa_nave_guardar(v,pg_temp.ls(v,'[7,1.2,2]'),6);
 assert (select count(*) from facturacion_documentos where corrige_id=doc)=n and n=2, 'sin duplicar';
 -- Producto de más con el pedido ya cerrado: abre otra venta del mismo cliente.
 w:=pedidos_wa_nave_anadir(v,null,null,'[{"producto":"Limon","cantidad":1,"unidad":"kg"}]');
 assert w<>v and (select cliente_id=c and fecha=h-1 from pedidos_wa where id=w), 'venta aparte';
 -- Todo falta: se guarda y no lleva factura.
 assert pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[0]'),0)->>'numero' is null;
 perform set_config('test.uid','',false);
 -- Albarán con la ficha a medias: sale igual.
 insert into manager_contactos(id,nombre) values ('ctalb','ALBARAN SIN FICHA');
 insert into pedidos_wa_clientes(id,nombre,tipo_factura,holded_doc_type,holded_contact_id) values ('00000000-0000-0000-0000-0000000000a6','ALBARAN SIN FICHA','HOLDED','waybill','ctalb');
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado','00000000-0000-0000-0000-0000000000a6') returning id into w;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (w,1,'Tomate',1,'kg',2,4);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 r:=pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[1.5]'),0);
 assert r->>'numero' like 'A2027-%', r::text;
 -- La pantalla recibe lo que necesita.
 assert (select p->>'veces'='1' and p->'lineas'->0 ? 'sin_precio' from jsonb_array_elements(pedidos_wa_nave_listar(h)) p where p->>'id'=w::text), 'lista';
 -- Administración corrige precio y peso: el equipo parte de ahí y no lo deshace.
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into w;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (w,1,'Tomate',10,'kg',2,4);
 delete from repartos_jornada_lineas where jornada_id='00000000-0000-0000-0000-0000000000c6' and numero_documento is null;
 assert pg_temp.err5(format('select pedidos_wa_nave_guardar(%L,%L,0)',w,(select jsonb_agg(l||'{"precio":-1}') from jsonb_array_elements(pg_temp.ls(w,'[10]')) l))) like '%negativo%';
 num:=pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[10]'),0)->>'numero'; assert num is not null;
 select id into doc from facturacion_documentos where numero=num;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 perform facturacion_rectificar(doc,(select jsonb_agg(l||'{"precio":1.5}') from jsonb_array_elements(pg_temp.ls(w,'[9]')) l),'precio mal');
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert (select veces=2 and base=13.5 from pedidos_wa_nave where pedido_id=w), 'sincronizado';
 assert pg_temp.err5(format('select pedidos_wa_nave_guardar(%L,%L,1)',w,pg_temp.ls(w,'[8]'))) like '%acaba de cambiar%', 'pantalla antigua';
 assert pg_temp.err5(format('select pedidos_wa_nave_guardar(%L,%L)',w,pg_temp.ls(w,'[8]'))) like '%acaba de cambiar%', 'sin versión';
 r:=pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[8]'),2);
 assert (r->>'base')::numeric=-1.5, 'conserva el precio de administración: '||r::text;
 assert (select count(*) from notificaciones where tipo='documento_corregido' and titulo like num||'%')=1, 'aviso';
 -- Cerrado con un importe retocado: ya no conserva el número.
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into w;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (w,1,'Tomate',10,'kg',2,4);
 num:=pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[10]'),0)->>'numero';
 select id into doc from facturacion_documentos where numero=num;
 assert facturacion_documento_editable(doc);
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago) select '00000000-0000-0000-0000-0000000000c6',contact_id,'x',777,'efectivo' from manager_facturas where doc_number=num;
 assert not facturacion_documento_editable(doc);
 assert pedidos_wa_nave_guardar(w,pg_temp.ls(w,'[9]'),1)->>'numero' like 'R2027-%', 'rectifica';
end $$;
-- Cierre revisado: pide el cambio y llega a administración.
insert into repartos_jornada(id,empleado_id,fecha) select '00000000-0000-0000-0000-0000000000c7',id,(select d from h6)-20 from empleados where user_id='00000000-0000-0000-0000-00000000000b' limit 1;
set test.uid='00000000-0000-0000-0000-00000000000b';
do $$ begin
 perform repartos_cierre_pedir_correccion((select d from h6)-20,'Bar Pepe pagó en tarjeta');
 assert (select count(*) from notificaciones where tipo='cierre_correccion' and audience='admin' and cuerpo like 'Bar Pepe%')=1;
 assert pg_temp.err5('select repartos_cierre_pedir_correccion((select d from h6)-20,'' '')') like '%escribe qué%';
 assert pg_temp.err5('select repartos_cierre_pedir_correccion((select d from h6)-40,''x'')') like '%no hay cierre%';
end $$;
reset test.uid;
select 'corregir ok';
