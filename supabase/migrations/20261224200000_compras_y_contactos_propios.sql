-- Compras y altas de contactos sin Holded. Solo actúan con la emisión propia encendida.

-- La factura del proveedor entra donde la dejaba Holded (Manager, costes, Gestoría), con los importes de su papel.
create function public.facturacion_compra_registrar(p_compra_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.pedidos_wa_compras%rowtype;
  v_id text := 'aoc-' || p_compra_id;
begin
  if not public.facturacion_emision_propia_activa() then
    return jsonb_build_object('activa', false);
  end if;
  select * into c from public.pedidos_wa_compras where id = p_compra_id for update;
  if not found then raise exception 'compra no encontrada' using errcode = 'P0002'; end if;
  if c.holded_purchase_id is not null then
    return jsonb_build_object('activa', true, 'id', c.holded_purchase_id, 'numero', c.holded_purchase_num);
  end if;
  if c.proveedor_holded_id is null then raise exception 'elige el proveedor antes de contabilizarla' using errcode = '22023'; end if;
  if btrim(coalesce(c.num_factura, '')) = '' then raise exception 'falta el número de factura' using errcode = '22023'; end if;
  if not exists (select 1 from public.pedidos_wa_compras_lineas l where l.compra_id = c.id) then
    raise exception 'compra sin líneas' using errcode = '22023';
  end if;

  insert into public.manager_facturas (id, tipo, subtipo, doc_number, contact_id, contact_name, fecha, fecha_vencimiento,
    descripcion, subtotal, impuestos, descuento, total, status, payments_total, payments_pending, payments_refunds, currency, raw)
  select v_id, 'COMPRA', 'purchase', c.num_factura, mc.id, mc.nombre, c.fecha, c.fecha,
    'Factura prov ' || c.num_factura, c.total_bruto, c.total_iva, 0, c.total, 0, 0, c.total, 0, 'eur',
    jsonb_build_object('origen', 'abocadosos', 'compra_id', c.id)
  from public.manager_contactos mc where mc.id = c.proveedor_holded_id;

  -- Mismo texto que llegaba de Holded («20.6 kg · ref …»): los costes leen de ahí la unidad.
  insert into public.manager_lineas (id, factura_id, tipo, subtipo, fecha, contact_id, nombre, nombre_raw, descripcion,
    product_id, sku, units, price, tax_rate, discount, subtotal)
  select l.id::text, v_id, 'COMPRA', 'purchase', c.fecha, c.proveedor_holded_id, l.descripcion, l.descripcion,
    trim_scale(l.cantidad)::text || ' ' || l.unidad || coalesce(' · ref ' || nullif(l.codigo_proveedor, ''), ''),
    null, '0', l.cantidad,
    case when l.cantidad > 0 and l.importe > 0 and (l.precio_unitario <= 0 or abs(l.cantidad * l.precio_unitario - l.importe) > 0.05)
      then round(l.importe / l.cantidad, 4) else l.precio_unitario end,
    l.iva_pct, 0, l.importe
  from public.pedidos_wa_compras_lineas l where l.compra_id = c.id;

  update public.pedidos_wa_compras
  set holded_purchase_id = v_id, holded_purchase_num = num_factura, holded_purchase_created_at = now()
  where id = c.id;
  return jsonb_build_object('activa', true, 'id', v_id, 'numero', c.num_factura);
end;
$$;
revoke all on function public.facturacion_compra_registrar(uuid) from public, anon, authenticated;
grant execute on function public.facturacion_compra_registrar(uuid) to service_role;

-- Borrar la compra en la app la quita también de las cuentas. Las de Holded no se tocan.
create function public.facturacion_compra_borrada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.manager_facturas where id = 'aoc-' || old.id;
  return old;
end;
$$;
revoke all on function public.facturacion_compra_borrada() from public, anon, authenticated;
create trigger pedidos_wa_compras_borrada after delete on public.pedidos_wa_compras
  for each row execute function public.facturacion_compra_borrada();

-- Alta de cliente o proveedor. El cliente estrena ficha fiscal: si está completa, queda revisada y ya se le puede facturar.
-- p_cliente_pedidos: si ya tenía pedidos con una ficha a medias, se completa esa en vez de crear otra.
create function public.facturacion_contacto_crear(p_datos jsonb, p_es_cliente boolean, p_cliente_pedidos uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := 'ao-' || gen_random_uuid();
  v_fiscal text := btrim(coalesce(p_datos->>'nombre_fiscal', ''));
  v_comercial text := coalesce(nullif(btrim(p_datos->>'nombre_comercial'), ''), btrim(p_datos->>'nombre_fiscal'));
  v_nif text := upper(regexp_replace(coalesce(p_datos->>'nif', ''), '[^A-Za-z0-9]', '', 'g'));
  v_nombre text;
  v_ficha uuid;
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then
    raise exception 'mientras se factura con Holded, los contactos se crean en Holded' using errcode = '55000';
  end if;
  if v_fiscal = '' or length(v_nif) < 8 then raise exception 'faltan la razón social o el NIF' using errcode = '22023'; end if;
  v_nombre := case when p_es_cliente then v_comercial else v_fiscal end;
  -- El mismo NIF puede tener varios locales, pero no dos veces el mismo.
  if exists (select 1 from public.manager_contactos m where upper(regexp_replace(coalesce(m.nif, ''), '[^A-Za-z0-9]', '', 'g')) = v_nif
             and lower(btrim(m.nombre)) = lower(v_nombre)) then
    raise exception '% ya existe: búscalo en la lista', v_nombre using errcode = '23505';
  end if;

  insert into public.manager_contactos (id, nombre, nif, direccion, cp, poblacion, provincia, pais, raw)
  values (v_id, v_nombre, v_nif, nullif(btrim(p_datos->>'direccion'), ''), nullif(btrim(p_datos->>'cp'), ''),
    nullif(btrim(p_datos->>'poblacion'), ''), nullif(btrim(p_datos->>'provincia'), ''), 'España', '{"origen": "abocadosos"}');

  if p_es_cliente then
    select o.facturacion_cliente_id into v_ficha from public.facturacion_cliente_operativo o
    join public.facturacion_clientes f on f.id = o.facturacion_cliente_id
    where o.pedido_wa_cliente_id = p_cliente_pedidos and f.holded_contact_id is null;
    if v_ficha is null then
      insert into public.facturacion_clientes (nombre_fiscal, origen) values (v_fiscal, 'manual') returning id into v_ficha;
    end if;
    update public.facturacion_clientes set holded_contact_id = v_id, nombre_fiscal = v_fiscal, nombre_comercial = v_comercial,
      numero_identificacion = v_nif, direccion = nullif(btrim(p_datos->>'direccion'), ''), codigo_postal = nullif(btrim(p_datos->>'cp'), ''),
      poblacion = nullif(btrim(p_datos->>'poblacion'), ''), provincia = nullif(btrim(p_datos->>'provincia'), '')
    where id = v_ficha;
    if exists (select 1 from public.facturacion_clientes f where f.id = v_ficha and f.estado_validacion = 'pendiente_revision') then
      perform public.facturacion_validar_cliente(v_ficha);
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'nombre', v_nombre, 'nif', v_nif);
end;
$$;
revoke all on function public.facturacion_contacto_crear(jsonb, boolean, uuid) from public, anon;
grant execute on function public.facturacion_contacto_crear(jsonb, boolean, uuid) to authenticated;
