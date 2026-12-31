-- Ventas y productos que no vienen por WhatsApp (cestas, huevos, «ponme también…»).
-- Entran como un pedido normal: se pesan, se confirman y llevan número por el mismo sitio.

create function public.pedidos_wa_nave_catalogo()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre) order by c.nombre)
      from public.pedidos_wa_clientes c where c.activo), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'unidad', x.unidad) order by x.nombre) from (
      -- Lo que se pide, con su unidad más habitual, y lo que solo se ha vendido en factura.
      select min(l.producto_normalizado) as nombre, mode() within group (order by l.unidad) as unidad
      from public.pedidos_wa_lineas l
      join public.pedidos_wa p on p.id = l.pedido_id
      join public.pedidos_wa_productos_holded h on h.producto_normalizado = lower(l.producto_normalizado)
      where p.fecha >= current_date - 180 group by lower(l.producto_normalizado)
      union all
      select min(v.nombre), case when min(v.nombre) ~* '\mkg\M' and min(v.nombre) !~* '\d\s*kg' then 'kg' else 'unidad' end
      from public.manager_lineas v
      where v.tipo = 'VENTA' and v.fecha >= current_date - 180 and v.product_id is not null and btrim(v.nombre) <> ''
        and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = v.product_id or h.producto_normalizado = lower(btrim(v.nombre)))
      group by lower(btrim(v.nombre))
    ) x), '[]'::jsonb));
end;
$$;
revoke all on function public.pedidos_wa_nave_catalogo() from public, anon;
grant execute on function public.pedidos_wa_nave_catalogo() to authenticated;

-- Con p_pedido_id añade productos a ese pedido; sin él, crea la venta de p_cliente_id para ese reparto.
create function public.pedidos_wa_nave_anadir(p_pedido_id uuid, p_cliente_id uuid, p_fecha_reparto date, p_lineas jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_pedido_id;
  v_estado text;
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_orden integer;
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then
    raise exception 'todavía se factura con Holded' using errcode = '55000';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) not between 1 and 60
    or exists (select 1 from jsonb_to_recordset(p_lineas) as x(producto text, cantidad numeric, unidad text)
               where btrim(coalesce(x.producto, '')) = '' or length(x.producto) > 120 or x.unidad is null
                 or x.cantidad is null or x.cantidad <= 0 or x.cantidad > 9999999 or scale(x.cantidad) > 3) then
    raise exception 'indica producto, cantidad y unidad' using errcode = '22023';
  end if;

  if v_id is null then
    if p_fecha_reparto is null or (public.is_admin() is not true and p_fecha_reparto not between v_hoy and v_hoy + 1) then
      raise exception 'solo se pueden añadir ventas de hoy o mañana' using errcode = '42501';
    end if;
    if not exists (select 1 from public.pedidos_wa_clientes c where c.id = p_cliente_id and c.activo) then
      raise exception 'elige un cliente' using errcode = '22023';
    end if;
    insert into public.pedidos_wa (cliente_id, fecha, texto_original, estado, created_by)
    values (p_cliente_id, p_fecha_reparto - 1, 'Venta añadida en Pedidos', 'confirmado', auth.uid())
    returning id into v_id;
  else
    select p.estado into v_estado from public.pedidos_wa p where p.id = v_id for update;
    if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
    if v_estado = 'cancelado' then raise exception 'el pedido está cancelado' using errcode = '55000'; end if;
    if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = v_id) then
      raise exception 'este pedido ya tiene número: añade una venta nueva' using errcode = '55000';
    end if;
    if public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(v_id) then
      raise exception 'solo se pueden tocar pedidos que se reparten hoy o mañana' using errcode = '42501';
    end if;
  end if;

  -- Producto que solo existía en factura: se enlaza para que salga con su precio de siempre.
  -- Lo puede disparar el equipo, así que solo vale lo del catálogo: mismo nombre, vendido hace poco,
  -- un único producto posible y aún sin enlazar. Un enlace existente nunca se cambia.
  insert into public.pedidos_wa_productos_holded (producto_normalizado, holded_product_id, holded_product_name, source)
  select lower(btrim(v.nombre)), min(v.product_id), min(v.nombre), 'manual'
  from public.manager_lineas v
  where v.tipo = 'VENTA' and v.product_id is not null and v.fecha >= current_date - 180
    and lower(btrim(v.nombre)) in (select lower(btrim(x.producto)) from jsonb_to_recordset(p_lineas) as x(producto text))
  group by lower(btrim(v.nombre))
  having count(distinct v.product_id) = 1
    and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = min(v.product_id))
  on conflict (producto_normalizado) do nothing;

  select coalesce(max(l.orden), 0) into v_orden from public.pedidos_wa_lineas l where l.pedido_id = v_id;
  insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, metodo)
  select v_id, v_orden + e.n, (e.v->>'cantidad')::numeric, e.v->>'unidad', btrim(e.v->>'producto'), btrim(e.v->>'producto'), 'manual'
  from jsonb_array_elements(p_lineas) with ordinality as e(v, n);
  return v_id;
end;
$$;
revoke all on function public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb) from public, anon;
grant execute on function public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb) to authenticated;
