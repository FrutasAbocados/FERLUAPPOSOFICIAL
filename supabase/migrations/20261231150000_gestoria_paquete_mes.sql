-- Paquete del mes para la gestoría: cada factura con su IVA por tipo (el mismo cálculo que el resumen del 303),
-- los gastos de ruta y un aviso el día 1. No envía nada a nadie: se descarga desde Gestoría.

create function pg_temp.cambia(p text, p_viejo text, p_nuevo text) returns text language plpgsql as $f$
begin
  if (length(p) - length(replace(p, p_viejo, ''))) <> length(p_viejo) then
    raise exception 'no encuentro una sola vez: %', p_viejo;
  end if;
  return replace(p, p_viejo, p_nuevo);
end $f$;

do $mig$
declare v_def text; v_i int;
begin
  -- Un solo cálculo del IVA: el desglose por factura es el del resumen, antes de sumarlo.
  v_def := pg_get_functiondef('public.gestoria_resumen_iva(date,date)'::regprocedure);
  v_def := pg_temp.cambia(v_def, 'FUNCTION public.gestoria_resumen_iva(', 'FUNCTION public.gestoria_iva_por_documento(');
  v_def := pg_temp.cambia(v_def, 'TABLE(tipo text, iva_pct numeric, documentos bigint, base numeric, cuota numeric)', 'TABLE(clave text, desglose jsonb)');
  v_i := strpos(v_def, 'select a.tipo, a.pct, count(distinct a.doc)');
  if v_i = 0 then raise exception 'el resumen de IVA no es el esperado'; end if;
  v_def := left(v_def, v_i - 1) || 'select a.doc, jsonb_agg(jsonb_build_object(''iva_pct'', a.pct, ''base'', round(a.b, 2), ''cuota'', round(a.c, 2)) order by a.pct)
  from ajustado a group by a.doc;
end;
$function$';
  execute v_def;

  v_def := pg_get_functiondef('public.gestoria_documentos(date,date,text)'::regprocedure);
  v_def := pg_temp.cambia(v_def, 'documento_id uuid)', 'documento_id uuid, iva_desglose jsonb)');
  v_def := pg_temp.cambia(v_def, 'd.foto_paths, d.documento_id', 'd.foto_paths, d.documento_id, x.desglose');
  v_def := pg_temp.cambia(v_def, E'  from documentos d\n  order by', E'  from documentos d\n  left join public.gestoria_iva_por_documento(p_desde, p_hasta) x on x.clave = d.clave\n  order by');
  -- Añadir una columna cambia el tipo devuelto: hay que recrearla.
  drop function public.gestoria_documentos(date, date, text);
  execute v_def;
end $mig$;
revoke all on function public.gestoria_iva_por_documento(date, date) from public, anon, authenticated;
revoke all on function public.gestoria_documentos(date, date, text) from public, anon;
grant execute on function public.gestoria_documentos(date, date, text) to authenticated, service_role;

-- Gastos pagados en ruta. Sin el nombre de quien los pagó: la gestoría no lo necesita.
create function public.gestoria_gastos(p_desde date, p_hasta date)
returns table (fecha date, categoria text, concepto text, metodo text, iva_pct numeric, total numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid()
                 and p.role::text in ('admin_full', 'admin_op', 'gestor_gedofu')) then
    raise exception 'sin permiso para consultar datos de gestoría' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or (p_hasta - p_desde) > 366 then
    raise exception 'rango de fechas no válido' using errcode = '22007';
  end if;
  return query select g.fecha, coalesce(c.nombre, 'Sin categoría'), regexp_replace(coalesce(g.descripcion, ''), '^Ruta .*? \d{2}/\d{2}( · |$)', ''),
      coalesce(g.metodo_pago::text, ''), coalesce(g.iva_pct, 0), g.total
    from public.gastos_variables g left join public.gastos_categorias c on c.id = g.categoria_id
    where g.fecha between p_desde and p_hasta order by g.fecha, g.created_at, g.id;
end;
$$;
revoke all on function public.gestoria_gastos(date, date) from public, anon;
grant execute on function public.gestoria_gastos(date, date) to authenticated;

-- El día 1 avisa a administración de que el mes anterior se puede descargar, y de lo que le falta. Una vez por mes.
create function public.gestoria_avisar_mes()
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_ini date := (date_trunc('month', now() at time zone 'Europe/Madrid') - interval '1 month')::date;
  v_fin date := (date_trunc('month', now() at time zone 'Europe/Madrid') - interval '1 day')::date;
  v_mes text := to_char(v_ini, 'MM/YYYY');
  v_ventas int; v_compras int; v_sin int; v_alb int;
begin
  if exists (select 1 from public.notificaciones where tipo = 'gestoria_mes' and payload->>'mes' = v_mes) then return false; end if;
  select count(*) into v_ventas from public.manager_facturas f where f.fecha between v_ini and v_fin and f.tipo = 'VENTA' and f.subtipo in ('invoice', 'salesreceipt', 'creditnote');
  select count(*), count(*) filter (where c.pdf_path is null and coalesce(cardinality(c.foto_paths), 0) = 0) into v_compras, v_sin
    from public.pedidos_wa_compras c where c.fecha between v_ini and v_fin;
  select count(*) into v_alb from public.facturacion_documentos d where d.clase = 'albaran' and d.fecha_expedicion between v_ini and v_fin
    and not exists (select 1 from public.facturacion_mensual_albaranes a where a.albaran_id = d.id);
  insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
  values ('admin', 'gestoria_mes', 'Mes ' || v_mes || ' para la gestoría',
    v_ventas || ' facturas de venta y ' || v_compras || ' de compra.' || case when v_sin > 0 then ' Compras sin foto ni PDF: ' || v_sin || '.' else '' end
      || case when v_alb > 0 then ' Albaranes sin facturar: ' || v_alb || '.' else '' end || ' Descárgalo en Gestoría, «Paquete del mes».',
    jsonb_build_object('mes', v_mes, 'link', '/gestoria'), now() + interval '15 days');
  return true;
end;
$$;
revoke all on function public.gestoria_avisar_mes() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('gestoria-mes', '0 8 1 * *', 'select public.gestoria_avisar_mes()');
  end if;
end $$;
