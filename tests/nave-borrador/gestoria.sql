-- Gestoría y banco con facturas propias. Sigue a rectificar.sql (facturas, rectificativas y una agrupada ya emitidas).
reset test.uid;
create temp table hoy4 as select (now() at time zone 'Europe/Madrid')::date d;
insert into auth.users values ('00000000-0000-0000-0000-0000000000f1');
insert into profiles values ('00000000-0000-0000-0000-0000000000f1','gestor_gedofu');
insert into manager_clientes_alias select distinct contact_name, 'ALIAS COMERCIAL' from manager_facturas where id like 'ao-%' on conflict do nothing;
-- Una factura de Holded y una compra: no deben cambiar.
insert into manager_facturas(id,tipo,subtipo,doc_number,contact_id,contact_name,fecha,subtotal,impuestos,total,payments_pending,raw)
 select 'hol1','VENTA','invoice','F269999','h2','CLIENTE HOLDED',d,100,4,104,104,'{}' from hoy4;
insert into manager_lineas(id,factura_id,tipo,subtipo,fecha,nombre,descripcion,units,price,tax_rate,subtotal) select '1','hol1','VENTA','invoice',d,'Pera','Pera conferencia',50,2,4,100 from hoy4;
insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura,total_bruto,total_iva,total,origen,pdf_path) select '00000000-0000-0000-0000-0000000000e1','Proveedor',d,'P-1',50,2,52,'pdf','a.pdf' from hoy4;
insert into pedidos_wa_compras_lineas(compra_id,descripcion,cantidad,precio_unitario,iva_pct,importe) values ('00000000-0000-0000-0000-0000000000e1','Pera',25,2,4,50);
create function pg_temp.err2(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
set test.uid='00000000-0000-0000-0000-0000000000f1';
do $$ declare h date; n int; r record; x numeric; y numeric; j jsonb; a uuid; f text; begin
 select d into h from hoy4;
 -- Salen todas las facturas y rectificativas propias, ningún albarán, y suman lo emitido.
 select count(*), sum(total) into n, x from gestoria_documentos(h,h,'VENTA') where documento_id is not null;
 assert n=(select count(*) from facturacion_documentos where clase<>'albaran') and n>5, n::text;
 assert x=(select sum(total) from facturacion_documentos where clase<>'albaran'), x::text;
 assert not exists (select 1 from gestoria_documentos(h,h,'VENTA') where numero like 'A2027-%'), 'albaranes fuera';
 assert not exists (select 1 from gestoria_documentos(h,h,'VENTA') g join facturacion_documentos d on d.id=g.documento_id
   where g.tercero<>d.cliente->>'nombre' or g.nif<>d.cliente->>'nif' or g.base_imponible<>d.base or g.iva<>d.cuota), 'nombre y NIF de la factura';
 select * into r from gestoria_documentos(h,h,'AMBAS') where numero='F269999';
 assert r.tercero='CLIENTE HOLDED' and r.documento_id is null and r.total=104, r::text;
 select * into r from gestoria_documentos(h,h,'AMBAS') where numero='P-1';
 assert r.tipo='COMPRA' and r.pdf_path='a.pdf' and r.documento_id is null, r::text;
 -- Detalle: el producto, no el lote.
 assert not exists (select 1 from gestoria_lineas(h,h,'VENTA') where descripcion like 'lote%'), 'lote como concepto';
 assert exists (select 1 from gestoria_lineas(h,h,'VENTA') where numero='F2027-00001'), 'lineas';
 assert (select descripcion from gestoria_lineas(h,h,'VENTA') where numero='F269999')='Pera conferencia';
 assert (select sum(importe) from gestoria_lineas(h,h,'VENTA') where numero ~ '^[FR]2027')=(select sum(base) from facturacion_documentos where clase<>'albaran'), 'las líneas suman la base';
 -- IVA por tipo: exactamente el impreso.
 for r in select * from gestoria_resumen_iva(h,h) where tipo='VENTA' loop
  select sum((t->>'base')::numeric), sum((t->>'cuota')::numeric) into x, y from facturacion_documentos d, jsonb_array_elements(d.documento->'iva') t where d.clase<>'albaran' and (t->>'iva_pct')::numeric=r.iva_pct;
  if r.iva_pct=4 then x:=x+100; y:=y+4; end if;
  assert r.base=x and r.cuota=y, format('%s: %s/%s y es %s/%s',r.iva_pct,r.base,r.cuota,x,y);
 end loop;
 select sum(base+cuota) into x from gestoria_resumen_iva(h,h) where tipo='VENTA'; select sum(total) into y from gestoria_documentos(h,h,'VENTA');
 assert x=y, format('resumen %s, listado %s',x,y);
 -- PDF: sí facturas, no albaranes; con domicilio y sin notas internas.
 select id into a from facturacion_documentos where numero='F2027-00001'; j:=gestoria_documento_propio(a);
 assert j->'emisor'->>'direccion' is not null and j->'cliente'->>'nif' is not null and not j ? 'notas' and not j ? 'repartidor', j::text;
 assert (select emisor->>'cp' from facturacion_documentos where id=a)='29640';
 assert exists (select 1 from facturacion_documentos where mensual and documento->'emisor'->>'direccion' is not null), 'agrupada con domicilio';
 assert pg_temp.err2(format('select gestoria_documento_propio(%L)',(select id from facturacion_documentos where clase='albaran' limit 1))) like '%no encontrada%';
end $$;
set test.uid='00000000-0000-0000-0000-00000000000b';
do $$ begin
 assert pg_temp.err2(format('select gestoria_documento_propio(%L)',(select id from facturacion_documentos where clase='factura' limit 1))) like '%sin permiso%', 'un repartidor no baja facturas de la gestoría';
end $$;
-- Banco: una factura corregida cuadra por lo que quedó a pagar.
reset test.uid;
do $$ declare e uuid; c record; h date; begin
 select d into h from hoy4;
 select o.numero, o.total bruto, o.total+sum(r.total) neto into c from facturacion_documentos o join facturacion_documentos r on r.corrige_id=o.id where o.clase='factura' group by o.id having o.total+sum(r.total)>0 limit 1;
 insert into banco_extractos(banco,iban,desde,hasta,saldo_inicial,saldo_final,movimientos,archivo_nombre,archivo_sha256) values ('BBVA','ES0000000000000000000001',h,h,0,0,3,'x',repeat('a',64)) returning id into e;
 insert into banco_movimientos(extracto_id,iban,fecha,importe,saldo,categoria,facturas,huella) values
  (e,'ES0000000000000000000001',h,c.neto,0,'cobro_transferencia',array[c.numero],'1'),
  (e,'ES0000000000000000000001',h,c.bruto,0,'cobro_transferencia',array[c.numero],'2'),
  (e,'ES0000000000000000000001',h,104,0,'cobro_transferencia',array['F269999'],'3');
end $$;
set test.uid='00000000-0000-0000-0000-00000000000a';
do $$ declare s text; begin
 select string_agg(b.estado,',' order by m.huella) into s from hoy4, banco_conciliacion(d,d) b join banco_movimientos m on m.id=b.movimiento_id;
 assert s='cuadra,importe distinto,cuadra', s;
end $$;
reset test.uid;
select 'gestoria ok';
