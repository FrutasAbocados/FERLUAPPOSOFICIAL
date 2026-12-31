-- Paquete del mes: el IVA factura a factura suma lo mismo que el resumen; gastos sin nombres; un aviso por mes.
begin;
reset test.uid;
do $$ begin
 begin perform * from gestoria_gastos(current_date,current_date); assert false,'sin sesión'; exception when insufficient_privilege then null; end;
 assert not has_function_privilege('authenticated','gestoria_iva_por_documento(date,date)','execute') and not has_function_privilege('anon','gestoria_documentos(date,date,text)','execute')
  and not has_function_privilege('authenticated','gestoria_avisar_mes()','execute') and has_function_privilege('authenticated','gestoria_documentos(date,date,text)','execute'), 'permisos';
end $$;
insert into gastos_categorias(id,nombre) values ('00000000-0000-0000-0000-00000000ca01','Combustible');
insert into gastos_variables(fecha,categoria_id,descripcion,metodo_pago,iva_pct,total) values
 (current_date,'00000000-0000-0000-0000-00000000ca01','Ruta Nombre Apellido 02/12 · Gasolinera','tarjeta',0,50),(current_date,null,'Ferretería','efectivo',21,12.1),
 (current_date,null,'Ruta Nombre Apellido 02/12','efectivo',0,3);
set test.uid='00000000-0000-0000-0000-0000000000f1';
do $$ declare h date := current_date; a text; b text; begin
 assert not exists(select 1 from gestoria_gastos(h,h) where concepto ~ 'Nombre|Apellido'), 'nombre de empleado en gastos';
 select string_agg(tipo||' '||iva_pct::float||' '||base::float||' '||cuota::float||' '||documentos,'|' order by tipo,iva_pct) into a from gestoria_resumen_iva(h-300,h+2);
 select string_agg(tipo||' '||pct::float||' '||ba::float||' '||cu::float||' '||n,'|' order by tipo,pct) into b from
  (select g.tipo,(x->>'iva_pct')::numeric pct,sum((x->>'base')::numeric) ba,sum((x->>'cuota')::numeric) cu,count(*) n from gestoria_documentos(h-300,h+2,'AMBAS') g cross join lateral jsonb_array_elements(g.iva_desglose) x group by 1,2) z;
 assert a=b and a is not null, a||' <> '||coalesce(b,'nada');
 assert not exists (select 1 from gestoria_documentos(h-300,h+2,'AMBAS') g where iva_desglose is null
   or g.base_imponible<>(select sum((x->>'base')::numeric) from jsonb_array_elements(g.iva_desglose) x) or g.iva<>(select sum((x->>'cuota')::numeric) from jsonb_array_elements(g.iva_desglose) x)), 'cada factura suma su cabecera';
 assert exists (select 1 from gestoria_documentos(h-300,h+2,'AMBAS') where jsonb_array_length(iva_desglose)>1), 'hay alguna con dos tipos';
 assert (select string_agg(concepto||' '||categoria||' '||total::float,'|' order by total) from gestoria_gastos(h,h))=' Sin categoría 3|Ferretería Sin categoría 12.1|Gasolinera Combustible 50', 'gastos';
end $$;
reset test.uid;
do $$ begin
 assert gestoria_avisar_mes(), 'avisa';
 assert not gestoria_avisar_mes(), 'una vez';
 assert (select count(*)=1 from notificaciones where tipo='gestoria_mes' and cuerpo like '%Paquete del mes%'), 'un aviso por mes';
end $$;
rollback;
select 'paquete ok' as resultado;
