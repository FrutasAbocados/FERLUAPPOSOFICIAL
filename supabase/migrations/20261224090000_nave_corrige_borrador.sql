-- Lo que pesa el equipo en «Nave» corrige directamente nuestro borrador de
-- factura/albarán. Un solo sitio y una sola vez (Luis, 24-12-2026).

-- Un producto que falta se queda en el borrador con cantidad 0: no se puede
-- borrar porque sus trazas de lote son inmutables.
alter table public.facturacion_borrador_lineas
  drop constraint facturacion_borrador_lineas_cantidad_check,
  add constraint facturacion_borrador_lineas_cantidad_check check (cantidad >= 0);

-- Deja el borrador igual que el albarán valorado que se acaba de guardar.
-- Interna: solo la llama pedidos_wa_nave_guardar. Un fallo aquí no puede impedir
-- que el equipo guarde el peso: queda anotado en facturacion_borrador_generacion_log.
create or replace function public.facturacion_aplicar_nave(p_pedido_id uuid, p_albaran jsonb)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_borrador uuid;
  v_estado text;
  v_ficha text;
  v_total integer;
  v_pendientes integer;
  v_motivos text[] := array[]::text[];
begin
  select b.id into v_borrador from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id;
  if v_borrador is null then
    -- Con el interruptor apagado no se crean borradores.
    if not coalesce((select lower(s.value) = 'true' from public.app_settings s
                     where s.key = 'facturacion_shadow_borradores_enabled'), false) then
      return;
    end if;
    v_borrador := public.facturacion_crear_borrador_desde_pedido_internal(p_pedido_id);
    if v_borrador is null then return; end if;
  end if;

  select b.estado, fc.estado_validacion into v_estado, v_ficha
  from public.facturacion_borradores b
  join public.facturacion_clientes fc on fc.id = b.cliente_id
  where b.id = v_borrador
  for update of b;
  if v_estado in ('emitting', 'cancelled') then
    raise exception 'el borrador está en estado % y no admite cambios', v_estado;
  end if;

  with alb as (
    select x.id, x.cantidad, x.iva_pct,
      case when x.gratis then 0
           when x.sin_precio and x.cantidad > 0 then null
           else x.precio end as precio,
      x.gratis
    from jsonb_to_recordset(p_albaran->'lineas') as x(
      id uuid, cantidad numeric, precio numeric, iva_pct numeric, gratis boolean, sin_precio boolean)
  )
  update public.facturacion_borrador_lineas l
  set cantidad = a.cantidad,
      iva_pct = a.iva_pct,
      precio_unitario = a.precio,
      precio_estado = case when a.precio is null then 'pendiente'
                           when a.gratis then 'gratis'
                           when l.precio_unitario = a.precio and l.precio_estado <> 'gratis' then l.precio_estado
                           else 'resuelto' end,
      precio_fuente = case when a.precio is null then null
                           when a.gratis then 'gratis'
                           when l.precio_unitario = a.precio and l.precio_estado <> 'gratis' then l.precio_fuente end,
      precio_fecha = case when l.precio_unitario = a.precio then l.precio_fecha end
  from alb a
  where l.borrador_id = v_borrador and l.pedido_wa_linea_id = a.id
    and (l.cantidad, l.iva_pct, l.precio_unitario) is distinct from (a.cantidad, a.iva_pct, a.precio);

  -- Productos añadidos al pedido después de crear el borrador.
  insert into public.facturacion_borrador_lineas (
    borrador_id, pedido_wa_linea_id, orden, producto_referencia, producto_origen, descripcion,
    cantidad, unidad, precio_unitario, precio_estado, precio_fuente, iva_pct, trazabilidad)
  select v_borrador, x.id,
    (select coalesce(max(o.orden), 0) from public.facturacion_borrador_lineas o where o.borrador_id = v_borrador)
      + row_number() over (order by x.ord),
    x.holded_product_id,
    case when x.holded_product_id is null then 'sin_vincular' else 'holded_legacy' end,
    x.producto, x.cantidad, x.unidad,
    case when x.gratis then 0 when x.sin_precio and x.cantidad > 0 then null else x.precio end,
    case when x.gratis then 'gratis' when x.sin_precio and x.cantidad > 0 then 'pendiente' else 'resuelto' end,
    case when x.gratis then 'gratis' end,
    x.iva_pct, x.lote
  from (
    select (e.v->>'id')::uuid as id, e.ord, e.v->>'holded_product_id' as holded_product_id,
      e.v->>'producto' as producto, (e.v->>'cantidad')::numeric as cantidad, e.v->>'unidad' as unidad,
      (e.v->>'precio')::numeric as precio, (e.v->>'iva_pct')::numeric as iva_pct,
      (e.v->>'gratis')::boolean as gratis, (e.v->>'sin_precio')::boolean as sin_precio, e.v->>'lote' as lote
    from jsonb_array_elements(p_albaran->'lineas') with ordinality as e(v, ord)
  ) x
  where not exists (select 1 from public.facturacion_borrador_lineas l
                    where l.borrador_id = v_borrador and l.pedido_wa_linea_id = x.id);

  -- Productos quitados del pedido (la línea del pedido ya no existe).
  update public.facturacion_borrador_lineas l
  set cantidad = 0,
      precio_unitario = coalesce(l.precio_unitario, 0),
      precio_estado = case when l.precio_estado = 'pendiente' then 'resuelto' else l.precio_estado end
  where l.borrador_id = v_borrador and l.pedido_wa_linea_id is null
    and l.producto_origen <> 'manual' and l.cantidad <> 0;

  select count(*), count(*) filter (where l.precio_estado = 'pendiente')
  into v_total, v_pendientes
  from public.facturacion_borrador_lineas l where l.borrador_id = v_borrador;
  if v_ficha <> 'validado' then v_motivos := array_append(v_motivos, 'Ficha fiscal ' || v_ficha); end if;
  if v_total = 0 then v_motivos := array_append(v_motivos, 'Borrador sin lineas');
  elsif v_pendientes > 0 then v_motivos := array_append(v_motivos, v_pendientes || ' linea(s) sin precio'); end if;

  update public.facturacion_borradores b
  set estado = case when cardinality(v_motivos) = 0 then 'ready' else 'blocked' end,
      motivo_bloqueo = nullif(array_to_string(v_motivos, ' · '), '')
  where b.id = v_borrador;
exception when others then
  insert into public.facturacion_borrador_generacion_log (pedido_wa_id, borrador_id, resultado, detalle, actor_id)
  values (p_pedido_id, (select b.id from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id),
          'error', left('Nave: ' || sqlstate || ': ' || sqlerrm, 1000), auth.uid());
end;
$$;
revoke all on function public.facturacion_aplicar_nave(uuid, jsonb) from public, anon, authenticated;

-- Igual que en 20261201130000, más la llamada a facturacion_aplicar_nave.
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
  if not v_admin and not public.pedidos_wa_nave_en_ventana(p_pedido_id) then
    raise exception 'solo se pueden pesar pedidos que se reparten hoy o mañana' using errcode = '42501';
  end if;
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
  perform public.facturacion_aplicar_nave(p_pedido_id, v_alb);
  return v_alb;
end;
$$;

-- Administración puede guardar un borrador con productos que han faltado (cantidad 0).
create or replace function public.facturacion_guardar_lineas(
  p_borrador_id uuid,
  p_lineas jsonb
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_estado text;
  v_esperadas integer;
  v_actualizadas integer;
begin
  if not public.is_admin() and auth.role() <> 'service_role' then
    raise exception 'Solo administracion puede editar borradores' using errcode = '42501';
  end if;

  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' then
    raise exception 'Las lineas deben enviarse como una lista' using errcode = '22023';
  end if;

  v_esperadas := jsonb_array_length(p_lineas);
  if v_esperadas = 0 then
    raise exception 'No hay lineas para guardar' using errcode = '22023';
  end if;

  select b.estado
  into v_estado
  from public.facturacion_borradores b
  where b.id = p_borrador_id
  for update;

  if not found then
    raise exception 'Borrador no encontrado' using errcode = 'P0002';
  end if;

  if v_estado in ('emitting', 'cancelled') then
    raise exception 'El borrador ya no admite cambios' using errcode = '55000';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lineas) as x(
      id uuid,
      descripcion text,
      cantidad numeric,
      unidad text,
      precio_unitario numeric,
      descuento_pct numeric,
      iva_pct numeric,
      recargo_equivalencia_pct numeric
    )
    where x.id is null
      or btrim(coalesce(x.descripcion, '')) = ''
      or x.cantidad is null or x.cantidad < 0
      or btrim(coalesce(x.unidad, '')) = ''
      or x.precio_unitario < 0
      or x.descuento_pct is null or x.descuento_pct < 0 or x.descuento_pct > 100
      or x.iva_pct is null or x.iva_pct < 0 or x.iva_pct > 100
      or x.recargo_equivalencia_pct is null
      or x.recargo_equivalencia_pct < 0 or x.recargo_equivalencia_pct > 100
  ) then
    raise exception 'Hay lineas con datos invalidos' using errcode = '22023';
  end if;

  if (
    select count(distinct x.id)
    from jsonb_to_recordset(p_lineas) as x(id uuid)
  ) <> v_esperadas then
    raise exception 'Hay lineas repetidas o sin identificador' using errcode = '22023';
  end if;

  with cambios as (
    select *
    from jsonb_to_recordset(p_lineas) as x(
      id uuid,
      descripcion text,
      cantidad numeric,
      unidad text,
      precio_unitario numeric,
      descuento_pct numeric,
      iva_pct numeric,
      recargo_equivalencia_pct numeric
    )
  ), actualizadas as (
    update public.facturacion_borrador_lineas l
    set descripcion = btrim(c.descripcion),
        cantidad = c.cantidad,
        unidad = btrim(c.unidad),
        precio_unitario = c.precio_unitario,
        precio_estado = case when c.precio_unitario is null then 'pendiente' else 'manual' end,
        precio_fuente = case when c.precio_unitario is null then null else 'manual' end,
        precio_fecha = case
          when c.precio_unitario is null then null
          else (now() at time zone 'Europe/Madrid')::date
        end,
        descuento_pct = c.descuento_pct,
        iva_pct = c.iva_pct,
        recargo_equivalencia_pct = c.recargo_equivalencia_pct
    from cambios c
    where l.id = c.id
      and l.borrador_id = p_borrador_id
    returning l.id
  )
  select count(*) into v_actualizadas from actualizadas;

  if v_actualizadas <> v_esperadas then
    raise exception 'Alguna linea no pertenece al borrador' using errcode = '22023';
  end if;

  return public.facturacion_recalcular_borrador_estado(p_borrador_id);
end;
$$;
