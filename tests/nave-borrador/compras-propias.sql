-- Compras y contactos sin Holded. El interruptor llega encendido de las pruebas anteriores.
reset test.uid;
create temp table hoy5 as select (now() at time zone 'Europe/Madrid')::date d;
insert into manager_contactos(id,nombre,nif) values ('prov1','ALCALDE PRUEBA SL','B11111111');
insert into pedidos_wa_compras(id,proveedor_holded_id,proveedor_nombre,fecha,num_factura,total_bruto,total_iva,total,origen,pdf_path) select '00000000-0000-0000-0000-0000000000e2','prov1','Alcalde',d,'1142/71',193.28,7.73,201.01,'pdf','b.pdf' from hoy5;
insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura,total) select '00000000-0000-0000-0000-0000000000e3','Sin enlazar',d,'X',1 from hoy5;
insert into pedidos_wa_compras_lineas(compra_id,descripcion,codigo_proveedor,cantidad,unidad,precio_unitario,iva_pct,importe) values
 ('00000000-0000-0000-0000-0000000000e2','AGUACATES Aprox.4kg','227.53',9.000,'bulto',18.5,4,166.50),
 ('00000000-0000-0000-0000-0000000000e2','BERENJENAS',null,20.600,'kg',0,4,26.78);
create function pg_temp.err3(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000e2'; r jsonb; h date; n int; g record; begin
 select d into h from hoy5;
 -- Apagado: no registra nada y Holded sigue mandando.
 update app_settings set value='false' where key='facturacion_emision_propia_enabled';
 assert facturacion_compra_registrar(c)='{"activa": false}' and not exists (select 1 from manager_facturas where id='aoc-'||c), 'apagado';
 update app_settings set value='true' where key='facturacion_emision_propia_enabled';
 r:=facturacion_compra_registrar(c); assert r->>'id'='aoc-'||c and r->>'numero'='1142/71', r::text;
 r:=facturacion_compra_registrar(c); assert r->>'id'='aoc-'||c, 'dos veces, una sola compra';
 select count(*), max(subtotal) base, max(total) total, max(contact_name) nombre into g from manager_facturas where tipo='COMPRA' and doc_number='1142/71';
 assert g.count=1 and g.base=193.28 and g.total=201.01 and g.nombre='ALCALDE PRUEBA SL', g::text;
 assert (select string_agg(descripcion||'='||price::float||'='||subtotal::float,';' order by nombre) from manager_lineas where factura_id='aoc-'||c)='9 bulto · ref 227.53=18.5=166.5;20.6 kg=1.3=26.78', 'líneas';
 assert pg_temp.err3('select facturacion_compra_registrar(''00000000-0000-0000-0000-0000000000e3'')') like '%proveedor%';
 -- Gestoría la ve una vez, con su NIF, su PDF y el IVA del papel.
 perform set_config('test.uid','00000000-0000-0000-0000-0000000000f1',false);
 select count(*), max(nif) nif, max(pdf_path) pdf, max(iva) iva into g from gestoria_documentos(h,h,'COMPRA') where numero='1142/71';
 assert g.count=1 and g.nif='B11111111' and g.pdf='b.pdf' and g.iva=7.73, g::text;
 perform set_config('test.uid','',false);
 delete from pedidos_wa_compras where id=c;
 assert not exists (select 1 from manager_facturas where id='aoc-'||c) and not exists (select 1 from manager_lineas where factura_id='aoc-'||c), 'borrada también de las cuentas';
end $$;
-- Altas.
do $$ declare r jsonb; f record; cli uuid:='00000000-0000-0000-0000-0000000000d9'; n int; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert pg_temp.err3('select facturacion_contacto_crear(''{"nombre_fiscal":"X SL","nif":"B12345678"}'',true)') like '%sin permiso%';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 assert pg_temp.err3('select facturacion_contacto_crear(''{"nombre_fiscal":"X SL"}'',true)') like '%NIF%';
 r:=facturacion_contacto_crear('{"nombre_fiscal":"Proveedor Nuevo SL","nif":"b-22.222.222"}',false);
 assert r->>'nif'='B22222222' and not exists (select 1 from facturacion_clientes where holded_contact_id=r->>'id'), r::text;
 assert pg_temp.err3('select facturacion_contacto_crear(''{"nombre_fiscal":"proveedor nuevo sl","nif":"B22222222"}'',false)') like '%ya existe%';
 -- Cliente con pedido previo y ficha a medias: se completa esa, no se crea otra, y al revisarla ya factura.
 insert into pedidos_wa_clientes(id,nombre,tipo_factura) values (cli,'BAR NUEVO','HOLDED');
 insert into pedidos_wa(id,fecha,estado,cliente_id) select '00000000-0000-0000-0000-0000000000d8',d-1,'confirmado',cli from hoy5;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values ('00000000-0000-0000-0000-0000000000d8',1,'Tomate',10,'kg',2,4);
 perform facturacion_crear_borrador_desde_pedido_internal('00000000-0000-0000-0000-0000000000d8');
 select count(*) into n from facturacion_clientes;
 r:=facturacion_contacto_crear('{"nombre_fiscal":"Bar Nuevo SL","nombre_comercial":"BAR NUEVO","nif":"B33333333","direccion":"Calle 1","cp":"29640","poblacion":"Fuengirola","provincia":"Málaga"}',true,cli);
 assert (select count(*) from facturacion_clientes)=n, 'no duplica ficha';
 select * into f from facturacion_clientes where holded_contact_id=r->>'id';
 assert f.estado_validacion='validado' and f.nombre_comercial='BAR NUEVO', f::text;
 perform facturacion_recalcular_borrador_estado(b.id) from facturacion_borradores b where b.cliente_id=f.id;
 -- Sin vincular el contacto no se emite, porque no llegaría a Cobros.
 r:=r||(select jsonb_build_object('a',pedidos_wa_nave_guardar('00000000-0000-0000-0000-0000000000d8',(select jsonb_agg(jsonb_build_object('id',id,'cantidad',10)) from pedidos_wa_lineas where pedido_id='00000000-0000-0000-0000-0000000000d8'))));
 assert r->'a'->>'emision_pendiente' like '%vinculado%', r::text;
 update pedidos_wa_clientes set holded_contact_id=r->>'id' where id=cli;
 r:=pedidos_wa_nave_guardar('00000000-0000-0000-0000-0000000000d8',(select jsonb_agg(jsonb_build_object('id',id,'cantidad',10)) from pedidos_wa_lineas where pedido_id='00000000-0000-0000-0000-0000000000d8'));
 assert r->>'numero' like 'F2027-%' and r->'cliente'->>'nif'='B33333333', r::text;
end $$;
reset test.uid;
select 'compras y contactos ok';
