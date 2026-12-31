-- Registro de ventas y control. Sigue a los demás: usa los documentos que ya han emitido.
begin;
set test.uid='00000000-0000-0000-0000-0000000000f1';
do $$ declare q text; begin
 foreach q in array array['select * from facturacion_nombres_parecidos(''x'')','select facturacion_enlazar_nombre(''x'',''y'')','select facturacion_documento_historia(gen_random_uuid())','select * from facturacion_control(current_date,current_date)'] loop
  begin execute q; assert false, 'la gestoría no entra: '||q; exception when insufficient_privilege then null; end;
 end loop; end $$;
select set_config('test.uid',(select id::text from profiles where role='admin_full' limit 1),false);
create temp table reg as select (now() at time zone 'Europe/Madrid')::date h;
do $$ declare hh date; d record; j jsonb; n int; m int; r record; f uuid; begin
 select h into hh from reg;
 assert not has_function_privilege('anon','facturacion_documento_historia(uuid)','execute') and not has_function_privilege('authenticated','facturacion_retrazar_recientes()','execute'), 'permisos';
 begin perform * from facturacion_control(hh,hh-1); assert false,'periodo'; exception when invalid_parameter_value then null; end;

 -- Todas las historias salen, con su emisión y en orden.
 for d in select * from facturacion_documentos loop
  j := facturacion_documento_historia(d.id);
  assert (select count(*)=1 from jsonb_array_elements(j->'eventos') e where e->>'que'='emitido'), d.numero||' '||j::text;
  assert (select bool_and(x.c>=x.p or x.p is null) from (select (e.v->>'cuando')::timestamptz c, lag((e.v->>'cuando')::timestamptz) over (order by e.n) p from jsonb_array_elements(j->'eventos') with ordinality e(v,n)) x), 'orden '||d.numero;
  if d.corrige_id is not null then assert exists (select 1 from jsonb_array_elements(j->'eventos') e where e->>'que'='correccion' and e->>'texto' like 'Corregido por '||d.numero||'%'), 'corrección '||d.numero; end if;
  if d.mensual then assert (select count(*) from jsonb_array_elements(j->'eventos') e where e->>'que'='albaran')=(select count(*) from facturacion_mensual_albaranes where factura_id=d.id)
    and jsonb_array_length(j->'lineas')>0, 'del mes '||d.numero; end if;
  if exists (select 1 from facturacion_documentos_versiones v where v.documento_id=d.id) then
   assert (select (array_agg((e->>'importe')::numeric order by (e->>'cuando')::timestamptz desc))[1] from jsonb_array_elements(j->'eventos') e where e->>'que'='cambio') is not null, 'cambio '||d.numero; end if;
 end loop;

 -- Se vende con un nombre y se compra con otro: sin enlace no hay lote; al enlazar, aparece y sale del control.
 select x.* into d from facturacion_documentos x where x.pedido_wa_id is not null and x.corrige_id is null and x.fecha_operacion>=hh-10
   and exists (select 1 from facturacion_borrador_lineas l join jsonb_array_elements(x.documento->'lineas') v on v->>'id'=l.pedido_wa_linea_id::text
     where l.borrador_id=x.borrador_id and (v->>'cantidad')::numeric>0 and not exists (select 1 from facturacion_linea_trazas_vigentes z where z.borrador_linea_id=l.id)) limit 1;
 assert d.id is not null, 'hay venta sin compra';
 select l.descripcion, l.unidad into r from facturacion_borrador_lineas l join jsonb_array_elements(d.documento->'lineas') v on v->>'id'=l.pedido_wa_linea_id::text
   where l.borrador_id=d.borrador_id and (v->>'cantidad')::numeric>0 and not exists (select 1 from facturacion_linea_trazas_vigentes z where z.borrador_linea_id=l.id) limit 1;
 assert exists (select 1 from facturacion_control(hh-400,hh) where tipo='sin_compra' and referencia=r.descripcion), 'sale en control: '||r.descripcion;
 begin perform facturacion_enlazar_nombre(r.descripcion,'NO EXISTE'); assert false,'inventada'; exception when invalid_parameter_value then null; end;
 insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura,total_bruto,total,pdf_path) values ('00000000-0000-0000-0000-0000000000e7','Proveedor',d.fecha_operacion-1,'P-7',50,52,'x.pdf');
 insert into pedidos_wa_compras_lineas(compra_id,orden,descripcion,unidad,cantidad,importe,lote) values ('00000000-0000-0000-0000-0000000000e7',1,'NOMBRE DEL PROVEEDOR ZZ',r.unidad,100000,50,'L-77');
 perform facturacion_retrazar_recientes();
 assert not exists (select 1 from facturacion_linea_trazas_vigentes where lote='L-77'), 'sin enlace no se inventa';
 n := facturacion_enlazar_nombre(r.descripcion,'Nombre del proveedor zz');
 assert n>0, 'enlaza '||n;
 j := facturacion_documento_historia(d.id);
 assert exists (select 1 from jsonb_array_elements(j->'lineas') l where l->'compras'->0->>'lote'='L-77' and l->'compras'->0->>'archivo'='true' and l->'compras'->0->>'factura'='P-7'), j::text;
 assert (select bool_and(confianza='alta' and alcance='cantidad') from facturacion_linea_trazas where lote='L-77'), 'por cantidad y segura';
 assert facturacion_enlazar_nombre(r.descripcion,'NOMBRE DEL PROVEEDOR ZZ')=0 and (select count(*)=1 from facturacion_traza_nombres), 'repetir no duplica';
 -- Lo que se compre después con ese nombre lo encuentra el repaso, y una segunda pasada no añade nada.
 perform facturacion_retrazar_recientes(); assert facturacion_retrazar_recientes()=0, 'segunda pasada';

 -- Sugerencias: singular y plural, tildes, y la más parecida primero.
 insert into pedidos_wa_compras_lineas(compra_id,descripcion,importe) select '00000000-0000-0000-0000-0000000000e7',x,0 from unnest(array['CHAMPIÑON PORTOBELLO','BROCOLI (BIMI)','FRUTA DE LA PASION','FRUTAS VARIADAS','NABOS','FRESA 1ª']) x;
 assert (select compra from facturacion_nombres_parecidos('Portobello') limit 1)='CHAMPIÑON PORTOBELLO' and (select compra from facturacion_nombres_parecidos('bimi') limit 1)='BROCOLI (BIMI)'
   and (select compra from facturacion_nombres_parecidos('Fruta pasión') limit 1)='FRUTA DE LA PASION' and (select compra from facturacion_nombres_parecidos('nabo') limit 1)='NABOS'
   and (select compra from facturacion_nombres_parecidos('FRESAS KG') limit 1)='FRESA 1ª' and not exists (select 1 from facturacion_nombres_parecidos('carbón')), 'parecidos';

 -- Compras: sin archivo, que no cuadra y repetida.
 delete from pedidos_wa_compras_lineas where compra_id in (select id from pedidos_wa_compras where num_factura='RG-1');
 insert into pedidos_wa_compras(id,proveedor_nombre,fecha,num_factura,total_bruto,total) values (gen_random_uuid(),'RG',hh,'RG-1',100,104),(gen_random_uuid(),'RG',hh,'RG-1',100,104);
 insert into pedidos_wa_compras_lineas(compra_id,descripcion,importe) select id,'x',90 from pedidos_wa_compras where num_factura='RG-1';
 assert (select string_agg(tipo||':'||importe::float,' ' order by tipo,importe) from facturacion_control(hh,hh) where referencia='RG-1')
   = 'compra_no_cuadra:10 compra_no_cuadra:10 compra_repetida:208 compra_sin_archivo:104 compra_sin_archivo:104', (select string_agg(tipo||':'||importe,' ') from facturacion_control(hh,hh) where referencia='RG-1');

 -- Un salto en la numeración se ve.
 select count(*) into n from facturacion_control(hh,hh) where tipo='numeracion';
 update facturacion_series set siguiente=siguiente+1 where clase='factura';
 select count(*) into m from facturacion_control(hh,hh) where tipo='numeracion';
 assert m=n+1, 'salto '||n||' '||m;
end $$;
rollback;
reset test.uid;
select 'registro ok' as resultado;
