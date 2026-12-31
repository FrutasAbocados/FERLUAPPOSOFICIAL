-- Gestoría y banco entienden los documentos emitidos por AbocadosOS. Con facturas de Holded no cambia nada.
--  · Nombre y NIF fiscales tal como salieron en la factura, no el nombre comercial del contacto.
--  · En el detalle, el producto (antes salía el lote).
--  · `documento_id` para que la gestoría descargue el PDF.
--  · El IVA por tipo es el impreso en la factura, sin recalcular.
--  · El banco compara la transferencia con lo que queda tras las rectificativas.
-- Reemplazo sobre la función viva: si el texto no está, se para en vez de dejarla a medias.
create function pg_temp.cambia(p text, p_viejo text, p_nuevo text) returns text language plpgsql as $f$
begin
  if (length(p) - length(replace(p, p_viejo, ''))) <> length(p_viejo) then
    raise exception 'no encuentro una sola vez: %', p_viejo;
  end if;
  return replace(p, p_viejo, p_nuevo);
end $f$;

do $mig$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.gestoria_documentos(date,date,text)'::regprocedure);
  v_def := pg_temp.cambia(v_def, 'pdf_path text, foto_paths text[])', 'pdf_path text, foto_paths text[], documento_id uuid)');
  v_def := pg_temp.cambia(v_def, 'coalesce(a.alias_to, f.contact_name, ''Sin tercero'')', 'coalesce(p.cliente->>''nombre'', a.alias_to, f.contact_name, ''Sin tercero'')');
  v_def := pg_temp.cambia(v_def, 'coalesce(nullif(trim(ct.nif), ''''), '''')', 'coalesce(nullif(trim(coalesce(p.cliente->>''nif'', ct.nif)), ''''), '''')');
  v_def := pg_temp.cambia(v_def, 'f.id::text as clave', 'f.id::text as clave, p.id as documento_id');
  v_def := pg_temp.cambia(v_def, '''local:'' || c.id::text as clave', '''local:'' || c.id::text as clave, null::uuid');
  v_def := pg_temp.cambia(v_def, 'on ct.id = f.contact_id', 'on ct.id = f.contact_id
    left join public.facturacion_documentos p
      on ''ao-'' || p.id = f.id');
  v_def := pg_temp.cambia(v_def, 'd.pdf_path, d.foto_paths', 'd.pdf_path, d.foto_paths, d.documento_id');
  -- Añadir una columna cambia el tipo devuelto: hay que recrearla.
  drop function public.gestoria_documentos(date, date, text);
  execute v_def;

  v_def := pg_get_functiondef('public.gestoria_lineas(date,date,text)'::regprocedure);
  v_def := pg_temp.cambia(v_def, 'coalesce(a.alias_to, f.contact_name, ''Sin tercero'')', 'coalesce(p.cliente->>''nombre'', a.alias_to, f.contact_name, ''Sin tercero'')');
  v_def := pg_temp.cambia(v_def, 'coalesce(nullif(trim(ct.nif), ''''), '''')', 'coalesce(nullif(trim(coalesce(p.cliente->>''nif'', ct.nif)), ''''), '''')');
  v_def := pg_temp.cambia(v_def, 'coalesce(l.descripcion, l.nombre, ''Sin descripción'')', 'coalesce(case when p.id is null then l.descripcion end, l.nombre, ''Sin descripción'')');
  v_def := pg_temp.cambia(v_def, 'on ct.id = f.contact_id', 'on ct.id = f.contact_id
    left join public.facturacion_documentos p
      on ''ao-'' || p.id = f.id');
  execute v_def;

  v_def := pg_get_functiondef('public.gestoria_resumen_iva(date,date)'::regprocedure);
  v_def := pg_temp.cambia(v_def, 'sum(coalesce(l.subtotal, 0)) as b', 'sum(coalesce(l.subtotal, 0)) as b, null::numeric as cu');
  v_def := pg_temp.cambia(v_def, 'sum(coalesce(l.importe, 0))', 'sum(coalesce(l.importe, 0)), null::numeric');
  v_def := pg_temp.cambia(v_def, 'd.doc not like ''local:%''', 'd.doc not like ''local:%'' and d.doc not like ''ao-%''');
  v_def := pg_temp.cambia(v_def, '), por_tipo as (', '  union all
    select ''ao-'' || p.id, (t->>''iva_pct'')::numeric, (t->>''base'')::numeric, (t->>''cuota'')::numeric
    from public.facturacion_documentos p cross join lateral jsonb_array_elements(p.documento->''iva'') t
    where ''ao-'' || p.id in (select d.doc from docs d)
  ), por_tipo as (');
  v_def := pg_temp.cambia(v_def, 'round(round(coalesce(l.b, d.cab_base), 2) * coalesce(l.pct, 0) / 100, 2) as c', 'coalesce(l.cu, round(round(coalesce(l.b, d.cab_base), 2) * coalesce(l.pct, 0) / 100, 2)) as c');
  execute v_def;

  v_def := pg_get_functiondef('public.banco_conciliacion(date,date)'::regprocedure);
  v_def := pg_temp.cambia(v_def, '''total'', f.total,', '''total'', f.total + coalesce((select sum(r.total) from public.facturacion_documentos o
                                   join public.facturacion_documentos r on r.corrige_id = o.id and r.fecha_expedicion <= mov.fecha
                                   where ''ao-'' || o.id = f.id), 0),');
  execute v_def;
end $mig$;

revoke all on function public.gestoria_documentos(date, date, text) from public, anon;
grant execute on function public.gestoria_documentos(date, date, text) to authenticated, service_role;

-- La gestoría solo abre facturas y rectificativas; ni albaranes ni las notas internas del pedido.
create function public.gestoria_documento_propio(p_documento_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid()
                 and p.role::text in ('admin_full', 'admin_op', 'gestor_gedofu')) then
    raise exception 'sin permiso para consultar datos de gestoría' using errcode = '42501';
  end if;
  select d.documento - 'notas' - 'repartidor' - 'horario' into v from public.facturacion_documentos d
  where d.id = p_documento_id and d.clase in ('factura', 'rectificativa');
  if v is null then raise exception 'factura no encontrada' using errcode = 'P0002'; end if;
  return v;
end;
$$;
revoke all on function public.gestoria_documento_propio(uuid) from public, anon;
grant execute on function public.gestoria_documento_propio(uuid) to authenticated;
