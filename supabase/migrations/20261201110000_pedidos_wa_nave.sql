-- Nave / Mañana: los trabajadores pesan cada pedido, guardan lo servido y
-- sacan el albarán A4 valorado. Lo guardado es lo que después se envía a
-- Holded (diciembre) y lo que se facturará desde el 01-01-2027.
-- Decisión de Luis (01-12-2026): pesan todos los trabajadores; el precio
-- solo lo cambia administración.

create table if not exists public.pedidos_wa_nave (
  pedido_id uuid primary key references public.pedidos_wa(id) on delete cascade,
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array'),
  base numeric(12,2) not null,
  cuota numeric(12,2) not null,
  total numeric(12,2) not null,
  guardado_por uuid not null references auth.users(id),
  guardado_at timestamptz not null default now(),
  veces integer not null default 1,
  holded_sync_at timestamptz,
  holded_sync_ok boolean,
  holded_sync_error text
);

alter table public.pedidos_wa_nave enable row level security;
drop policy if exists "pedidos_wa_nave: admin read" on public.pedidos_wa_nave;
create policy "pedidos_wa_nave: admin read" on public.pedidos_wa_nave
  for select to authenticated using ((select public.is_admin()));

-- Quién puede pesar: administración, responsables y cualquier trabajador activo con acceso.
create or replace function public.pedidos_wa_nave_puede()
returns boolean language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null and (
    public.is_admin() is true or public.es_responsable() is true
    or exists (select 1 from public.empleados e where e.user_id = auth.uid() and e.activo)
  );
$$;
revoke all on function public.pedidos_wa_nave_puede() from public, anon;
grant execute on function public.pedidos_wa_nave_puede() to authenticated;

-- Cálculo sin comprobación de permisos (lo llaman las funciones de abajo y la edge).
drop function if exists public.pedidos_wa_albaran_valorado(uuid, jsonb);

create or replace function public.pedidos_wa_albaran_valorado_interno(p_pedido_id uuid, p_lineas jsonb default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  if p_lineas is not null and (
    jsonb_typeof(p_lineas) <> 'array'
    or exists (
      select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
      where x.id is null
        or (x.cantidad is not null and (x.cantidad < 0 or x.cantidad > 9999999 or scale(x.cantidad) > 3))
        or (x.precio is not null and (x.precio < 0 or x.precio > 999999 or scale(x.precio) > 6))
    )
  ) then
    raise exception 'cantidad o precio no válido' using errcode = '22023';
  end if;

  with pedido as (
    select p.id, p.fecha, p.holded_invoice_id, p.holded_invoice_num, p.holded_invoice_doc_type, p.notas_admin, p.faltas,
      c.nombre as cliente_nombre, c.holded_doc_type,
      coalesce(p.override_repartidor, c.repartidor) as repartidor,
      coalesce(p.override_horario, c.horario) as horario,
      ct.nombre as fiscal_nombre, ct.nif, ct.direccion, ct.cp, ct.poblacion, ct.provincia
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.manager_contactos ct on ct.id = c.holded_contact_id
    where p.id = p_pedido_id
  ), ajustes as (
    select x.id, x.cantidad, x.precio
    from jsonb_to_recordset(coalesce(p_lineas, '[]'::jsonb)) as x(id uuid, cantidad numeric, precio numeric)
  ), lineas as (
    select r.linea_id, r.orden, r.producto_normalizado, r.holded_product_id, r.holded_product_name, r.unidad, r.es_gratis,
      r.trazabilidad, r.precio_fuente, a.precio as precio_ajustado,
      r.cantidad as cantidad_pedida,
      coalesce(a.cantidad, r.cantidad) as cantidad,
      coalesce(r.iva_pct, 0) as iva_pct,
      case when r.es_gratis then 0 else coalesce(a.precio, r.precio_resuelto, 0) end as precio
    from public.pedidos_wa_resolver_completo_interno(p_pedido_id) r
    left join ajustes a on a.id = r.linea_id
  ), valoradas as (
    select l.*, round(l.cantidad * l.precio, 2) as base
    from lineas l
  ), por_tipo as (
    select v.iva_pct, sum(v.base) as base, sum(round(v.base * v.iva_pct / 100, 2)) as cuota
    from valoradas v
    where v.cantidad > 0 and v.base <> 0
    group by v.iva_pct
  )
  select jsonb_build_object(
    'pedido_id', p.id,
    'fecha_pedido', p.fecha,
    'fecha_documento', p.fecha + 1,
    'holded_id', p.holded_invoice_id,
    'numero', p.holded_invoice_num,
    'tipo_holded', coalesce(p.holded_invoice_doc_type, p.holded_doc_type),
    'repartidor', p.repartidor,
    'horario', p.horario,
    'notas', p.notas_admin,
    'faltas', p.faltas,
    'cliente', jsonb_build_object(
      'nombre', coalesce(nullif(trim(p.fiscal_nombre), ''), p.cliente_nombre),
      'comercial', p.cliente_nombre,
      'nif', nullif(trim(p.nif), ''),
      'direccion', nullif(trim(p.direccion), ''),
      'cp', nullif(trim(p.cp), ''),
      'poblacion', nullif(trim(p.poblacion), ''),
      'provincia', nullif(trim(p.provincia), '')
    ),
    'lineas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.linea_id,
        'producto', coalesce(v.holded_product_name, v.producto_normalizado),
        'producto_pedido', v.producto_normalizado,
        'holded_product_id', v.holded_product_id,
        'unidad', v.unidad,
        'cantidad_pedida', v.cantidad_pedida,
        'cantidad', v.cantidad,
        'precio', v.precio,
        'iva_pct', v.iva_pct,
        'base', v.base,
        'gratis', v.es_gratis,
        'lote', v.trazabilidad,
        'sin_precio', v.precio_fuente = 'no_resuelto' and not v.es_gratis and v.precio_ajustado is null
      ) order by v.orden, v.linea_id)
      from valoradas v
    ), '[]'::jsonb),
    'iva', coalesce((
      select jsonb_agg(jsonb_build_object('iva_pct', t.iva_pct, 'base', t.base, 'cuota', t.cuota) order by t.iva_pct)
      from por_tipo t
    ), '[]'::jsonb),
    'base', coalesce((select sum(t.base) from por_tipo t), 0),
    'cuota', coalesce((select sum(t.cuota) from por_tipo t), 0),
    'total', coalesce((select sum(t.base + t.cuota) from por_tipo t), 0)
  )
  into v_res
  from pedido p;

  if v_res is null then
    raise exception 'pedido no encontrado' using errcode = 'P0002';
  end if;
  if p_lineas is not null and exists (
    select 1 from jsonb_to_recordset(p_lineas) as x(id uuid)
    where not exists (select 1 from jsonb_array_elements(v_res->'lineas') l where (l->>'id')::uuid = x.id)
  ) then
    raise exception 'el pedido cambió: hay líneas que ya no existen' using errcode = '40001';
  end if;
  return v_res;
end;
$$;
revoke all on function public.pedidos_wa_albaran_valorado_interno(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.pedidos_wa_albaran_valorado_interno(uuid, jsonb) to service_role;

-- Vista previa o reimpresión: sin p_lineas usa lo guardado en la nave, o lo pedido.
create or replace function public.pedidos_wa_albaran_valorado(p_pedido_id uuid, p_lineas jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso para preparar albaranes' using errcode = '42501';
  end if;
  if p_lineas is not null and public.is_admin() is not true and exists (
    select 1 from jsonb_to_recordset(p_lineas) as x(precio numeric) where x.precio is not null
  ) then
    raise exception 'solo administración puede cambiar precios' using errcode = '42501';
  end if;
  return public.pedidos_wa_albaran_valorado_interno(
    p_pedido_id,
    coalesce(p_lineas, (select n.lineas from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id))
  );
end;
$$;
revoke all on function public.pedidos_wa_albaran_valorado(uuid, jsonb) from public, anon;
grant execute on function public.pedidos_wa_albaran_valorado(uuid, jsonb) to authenticated;

-- Pedidos del día de reparto (los pedidos se toman la víspera).
create or replace function public.pedidos_wa_nave_listar(p_fecha_reparto date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'cliente', c.nombre,
      'repartidor', coalesce(p.override_repartidor, c.repartidor),
      'salida', coalesce(p.override_salida, c.salida),
      'horario', coalesce(p.override_horario, c.horario),
      'orden', p.override_orden,
      'notas', p.notas_admin,
      'numero', p.holded_invoice_num,
      'tipo_holded', coalesce(p.holded_invoice_doc_type, c.holded_doc_type),
      'en_holded', p.holded_invoice_id is not null,
      'guardado_at', n.guardado_at,
      'total', n.total,
      'holded_sync_ok', n.holded_sync_ok,
      'holded_sync_error', n.holded_sync_error,
      'lineas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', l.id, 'producto', l.producto_normalizado, 'cantidad', l.cantidad,
          'unidad', l.unidad, 'notas', l.notas, 'gratis', l.es_gratis, 'subseccion', l.subseccion,
          'servido', (select (x->>'cantidad')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
          'precio_manual', (select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id)
        ) order by l.orden, l.id)
        from public.pedidos_wa_lineas l where l.pedido_id = p.id), '[]'::jsonb)
    ) order by coalesce(p.override_repartidor, c.repartidor), coalesce(p.override_orden, 2147483647),
               coalesce(p.override_horario, c.horario), c.nombre)
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.pedidos_wa_nave n on n.pedido_id = p.id
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.pedidos_wa_nave_listar(date) from public, anon;
grant execute on function public.pedidos_wa_nave_listar(date) to authenticated;

-- Guardar lo servido (todas las líneas). Devuelve el albarán valorado para imprimir.
create or replace function public.pedidos_wa_nave_guardar(p_pedido_id uuid, p_lineas jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v_admin boolean := public.is_admin() is true;
  v_estado text;
  v_previas jsonb;
  v_lineas jsonb;
  v_alb jsonb;
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  select p.estado into v_estado from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  if v_estado = 'cancelado' then raise exception 'el pedido está cancelado'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array'
    or jsonb_array_length(p_lineas) <> (select count(*) from public.pedidos_wa_lineas where pedido_id = p_pedido_id)
    or (select count(distinct x.id) from jsonb_to_recordset(p_lineas) as x(id uuid)) <> jsonb_array_length(p_lineas)
    or exists (select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric) where x.cantidad is null)
  then
    raise exception 'indica la cantidad servida de todos los productos (0 si falta)' using errcode = '22023';
  end if;

  select n.lineas into v_previas from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id;
  -- Un trabajador no puede poner precio; si administración ya lo puso, se conserva.
  select jsonb_agg(jsonb_build_object('id', x.id, 'cantidad', x.cantidad,
      'precio', case when v_admin then x.precio
                     else (select (pv->>'precio')::numeric from jsonb_array_elements(coalesce(v_previas, '[]'::jsonb)) pv where (pv->>'id')::uuid = x.id) end))
    into v_lineas
  from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric);

  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);

  insert into public.pedidos_wa_nave as n (pedido_id, lineas, base, cuota, total, guardado_por)
  values (p_pedido_id, v_lineas, (v_alb->>'base')::numeric, (v_alb->>'cuota')::numeric, (v_alb->>'total')::numeric, auth.uid())
  on conflict (pedido_id) do update set lineas = excluded.lineas, base = excluded.base, cuota = excluded.cuota,
    total = excluded.total, guardado_por = excluded.guardado_por, guardado_at = now(), veces = n.veces + 1,
    holded_sync_at = null, holded_sync_ok = null, holded_sync_error = null;
  return v_alb;
end;
$$;
revoke all on function public.pedidos_wa_nave_guardar(uuid, jsonb) from public, anon;
grant execute on function public.pedidos_wa_nave_guardar(uuid, jsonb) to authenticated;
