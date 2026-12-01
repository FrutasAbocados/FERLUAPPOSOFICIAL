-- Rendimiento (2026-12-01): dos RPC que saturaban la base Micro.
--
-- 1) manager_facturas_lista: como función SQL con parámetros, Postgres planificaba
--    el margen con un plan genérico sobre todas las líneas del periodo (1,2 s un día,
--    4,6 s un mes). Ahora es plpgsql con plan a medida por llamada y calcula el margen
--    solo de las facturas de la página pedida. Mismas columnas, orden y total_count.
--    Medido: día 82 ms, mes 115 ms; resultado idéntico al anterior (EXCEPT ALL = 0 filas).
--
-- 2) facturacion_bandeja: contaba las líneas de TODA manager_lineas (180 MB, casi
--    toda la caché de la base) en cada llamada. Ahora cuenta solo las de cada documento
--    enlazado, por el índice manager_lineas_factura_idx. Resultado idéntico (0 filas
--    de diferencia); 2,4-8,6 s -> ~50 ms en caliente.

create or replace function public.manager_facturas_lista(
  p_from date, p_to date,
  p_tipo text default null::text, p_subtipo text default null::text, p_q text default null::text,
  p_limit integer default 100, p_offset integer default 0)
returns table(id text, tipo text, subtipo text, doc_number text, contact_id text,
  contact_name_raw text, contact_name_canon text, fecha date, fecha_vencimiento date,
  subtotal numeric, total numeric, cogs numeric, margen numeric, margen_pct numeric,
  costes_pendientes bigint, payments_pending numeric, status integer, total_count bigint)
language plpgsql
stable security definer
set search_path to 'public'
set plan_cache_mode to 'force_custom_plan'
as $function$
begin
  return query
  with filtered as (
    select f.*, coalesce(a.alias_to, f.contact_name) as contact_name_canon_col
    from public.manager_facturas f
    left join public.manager_clientes_alias a on a.alias_from = f.contact_name
    where f.fecha between p_from and p_to
      and (p_tipo is null or f.tipo = p_tipo)
      and (p_subtipo is null or f.subtipo = p_subtipo)
      and (
        p_q is null or p_q = ''
        or f.doc_number ilike '%' || p_q || '%'
        or f.contact_name ilike '%' || p_q || '%'
        or coalesce(a.alias_to, '') ilike '%' || p_q || '%'
      )
      and public.puede_ver_manager()
  ),
  pagina as (
    select f.*, count(*) over () as total_n
    from filtered f
    order by f.fecha desc, f.doc_number desc
    limit p_limit
    offset p_offset
  ),
  margen as (
    select
      l.factura_id,
      coalesce(sum(l.cogs_linea), 0) as cogs,
      coalesce(sum(l.subtotal), 0) as ventas_lineas,
      coalesce(sum(l.subtotal_con_coste), 0) as ventas_con_coste,
      count(*) filter (where l.coste_pendiente) as costes_pendientes
    from public.manager_lineas_coste_resuelto l
    where l.fecha between p_from and p_to
      and l.factura_id in (select pg.id from pagina pg)
    group by l.factura_id
  )
  select
    f.id, f.tipo, f.subtipo, f.doc_number, f.contact_id,
    f.contact_name, f.contact_name_canon_col,
    f.fecha, f.fecha_vencimiento, f.subtotal, f.total,
    coalesce(m.cogs, 0),
    coalesce(m.ventas_lineas - m.cogs, 0),
    case
      when coalesce(m.ventas_con_coste, 0) > 0
        then round(((m.ventas_lineas - m.cogs) / m.ventas_con_coste) * 100, 1)
      else null
    end,
    coalesce(m.costes_pendientes, 0),
    f.payments_pending, f.status, f.total_n
  from pagina f
  left join margen m on m.factura_id = f.id
  order by f.fecha desc, f.doc_number desc;
end;
$function$;

create or replace function public.facturacion_bandeja()
returns table(borrador_id uuid, numero_interno bigint, revision integer, estado text,
  motivo_bloqueo text, tipo_documento text, fecha_operacion date, updated_at timestamp with time zone,
  cliente_id uuid, cliente_nombre text, cliente_comercial text, cliente_estado text,
  holded_contact_id text, pedido_wa_id uuid, pedido_fecha date, pedido_cliente_nombre text,
  holded_documento_id text, holded_documento_numero text, holded_documento_tipo text,
  holded_estado text, holded_actualizado_at timestamp with time zone, lineas bigint,
  lineas_pendientes bigint, base_provisional numeric, iva_provisional numeric,
  recargo_provisional numeric, total_provisional numeric, holded_lineas bigint,
  holded_subtotal numeric, holded_total numeric, diferencia_holded numeric)
language sql
stable
set search_path to 'public'
as $function$
  with propios as (
    select
      b.id as borrador_id,
      count(l.id) as lineas,
      count(l.id) filter (where l.precio_estado = 'pendiente') as lineas_pendientes,
      round(coalesce(sum(l.base_provisional), 0), 2) as base_provisional,
      round(coalesce(sum(l.cuota_iva_provisional), 0), 2) as iva_provisional,
      round(coalesce(sum(l.cuota_recargo_provisional), 0), 2) as recargo_provisional,
      round(coalesce(sum(l.total_provisional), 0), 2) as total_provisional
    from public.facturacion_borradores b
    left join public.facturacion_borrador_lineas l on l.borrador_id = b.id
    group by b.id
  )
  select
    b.id, b.numero_interno, b.revision, b.estado, b.motivo_bloqueo,
    b.tipo_documento_previsto, b.fecha_operacion, b.updated_at,
    fc.id, fc.nombre_fiscal, fc.nombre_comercial, fc.estado_validacion, fc.holded_contact_id,
    p.id, p.fecha, poc.nombre, p.holded_invoice_id,
    coalesce(nullif(p.holded_invoice_num, ''), mf.doc_number),
    coalesce(p.holded_invoice_doc_type, mf.subtipo),
    coalesce(p.holded_status, mf.status::text),
    coalesce(p.holded_last_webhook_at, mf.updated_at),
    pr.lineas, pr.lineas_pendientes, pr.base_provisional, pr.iva_provisional,
    pr.recargo_provisional, pr.total_provisional,
    coalesce(hl.lineas, 0),
    mf.subtotal,
    coalesce(p.holded_total, mf.total),
    case
      when coalesce(p.holded_total, mf.total) is null then null
      else round(pr.total_provisional - coalesce(p.holded_total, mf.total), 2)
    end
  from public.facturacion_borradores b
  join propios pr on pr.borrador_id = b.id
  join public.facturacion_clientes fc on fc.id = b.cliente_id
  left join public.pedidos_wa p on p.id = b.pedido_wa_id
  left join public.pedidos_wa_clientes poc on poc.id = p.cliente_id
  left join public.manager_facturas mf on mf.id = p.holded_invoice_id
  left join lateral (
    select count(*) as lineas
    from public.manager_lineas ml
    where ml.factura_id = p.holded_invoice_id
  ) hl on p.holded_invoice_id is not null
  order by b.fecha_operacion desc, b.numero_interno desc;
$function$;
