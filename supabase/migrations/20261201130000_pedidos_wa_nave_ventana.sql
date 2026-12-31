-- Revisión de seguridad (01-12-2026): un trabajador solo puede guardar lo
-- servido de pedidos que se reparten hoy o mañana (hora de Madrid). Así no
-- puede reescribir pedidos antiguos ya facturados. Administración, sin límite.
create or replace function public.pedidos_wa_nave_en_ventana(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.pedidos_wa p
    where p.id = p_pedido_id
      and p.fecha + 1 between (now() at time zone 'Europe/Madrid')::date
                          and (now() at time zone 'Europe/Madrid')::date + 1
  );
$$;
revoke all on function public.pedidos_wa_nave_en_ventana(uuid) from public, anon, authenticated;
grant execute on function public.pedidos_wa_nave_en_ventana(uuid) to service_role;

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
  return v_alb;
end;
$$;
revoke all on function public.pedidos_wa_nave_guardar(uuid, jsonb) from public, anon;
grant execute on function public.pedidos_wa_nave_guardar(uuid, jsonb) to authenticated;
