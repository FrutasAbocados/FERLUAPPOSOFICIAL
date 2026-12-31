-- «Cobro de un día anterior»: el repartidor elige qué facturas pendientes le pagan (Luis, 24-12-2026).
-- Al revisar el cierre quedan cobradas en Cobros. Si el cierre se corrige o se borra, vuelven a pendientes.
-- El cliente paga facturas enteras pero redondea (408 por 408,49): se admiten 2 € de diferencia.

alter table public.repartos_jornada_lineas add column facturas_cobradas text[];
comment on column public.repartos_jornada_lineas.facturas_cobradas is 'Facturas de otros días que paga el cliente en esta línea.';
alter table public.cobros_movimientos add column cobro_jornada_id uuid references public.repartos_jornada(id) on delete set null;
comment on column public.cobros_movimientos.cobro_jornada_id is 'Cierre que la cobró. NULL = cobrada a mano en Cobros.';
create index cobros_movimientos_cobro_jornada_idx on public.cobros_movimientos (cobro_jornada_id) where cobro_jornada_id is not null;

create or replace function public.repartos_facturas_pendientes(p_contact_id text, p_incluir text[] default '{}')
returns table (numero text, fecha date, importe numeric)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if public.pedidos_wa_nave_puede() is not true then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  if not public.facturacion_emision_propia_activa() then return; end if;
  return query
  select m.numero_factura, m.fecha_factura, m.importe
  from public.cobros_cliente_enlace e
  join public.cobros_movimientos m on m.cliente_id = e.cliente_id
  where e.contact_id = p_contact_id and m.numero_factura is not null
    and (m.numero_factura = any(coalesce(p_incluir, '{}')) or (not m.pagado and not exists (
      -- La que ya ha apuntado un compañero en un cierre sin revisar no se ofrece otra vez.
      select 1 from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
      where m.numero_factura = any(l.facturas_cobradas) and not j.revisado
        and j.empleado_id not in (select x.id from public.empleados x where x.user_id = auth.uid()))))
  order by m.fecha_factura, m.numero_factura;
end;
$$;
revoke all on function public.repartos_facturas_pendientes(text, text[]) from public, anon;
grant execute on function public.repartos_facturas_pendientes(text, text[]) to authenticated;

-- Lo que manda el móvil se comprueba antes de guardarlo; si falla, no se guarda nada y dice por qué.
create or replace function public.repartos_facturas_cobradas_validar(p_jornada_id uuid)
returns void language plpgsql stable security definer set search_path = public
as $$
declare r record; v_n int; v_suma numeric; v_repetida text;
begin
  for r in select * from public.repartos_jornada_lineas l where l.jornada_id = p_jornada_id and l.facturas_cobradas is not null loop
    if r.forma_pago = 'deuda' then raise exception '%: si paga facturas, elige efectivo o tarjeta', r.contact_nombre using errcode = '22023'; end if;
    select count(*), sum(m.importe) into v_n, v_suma
    from public.cobros_cliente_enlace e join public.cobros_movimientos m on m.cliente_id = e.cliente_id
    where e.contact_id = r.contact_id and m.numero_factura = any(r.facturas_cobradas) and not m.pagado;
    if v_n <> cardinality(r.facturas_cobradas) then
      raise exception '%: alguna factura ya está cobrada o no es suya. Vuelve a elegirlas', r.contact_nombre using errcode = '22023';
    end if;
    if abs(v_suma - r.importe) > 2 then
      raise exception '%: las facturas suman % € y has puesto % €', r.contact_nombre, v_suma, r.importe using errcode = '22023';
    end if;
    select x into v_repetida from unnest(r.facturas_cobradas) x
    where exists (select 1 from public.repartos_jornada_lineas o join public.repartos_jornada j on j.id = o.jornada_id
                  where o.id <> r.id and x = any(o.facturas_cobradas)) limit 1;
    if v_repetida is not null then raise exception 'La factura % ya está en otro cobro', v_repetida using errcode = '22023'; end if;
  end loop;
end;
$$;

-- Deja Cobros como diga el cierre, siempre desde cero. No toca lo cobrado a mano.
create or replace function public.repartos_jornada_aplicar_cobros(p_jornada_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  update public.cobros_movimientos m
  set pagado = false, fecha_cobro = null, importe_cobrado = null, metodo_cobro = null, cobro_jornada_id = null
  where m.cobro_jornada_id = p_jornada_id and not exists (
    select 1 from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
    where l.jornada_id = p_jornada_id and j.revisado and l.cobro_anterior and l.forma_pago <> 'deuda' and m.numero_factura = any(l.facturas_cobradas));
  for r in
    select l.facturas_cobradas, l.contact_id, l.importe, l.forma_pago, j.fecha
    from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
    where l.jornada_id = p_jornada_id and j.revisado and l.cobro_anterior and l.forma_pago <> 'deuda' and l.facturas_cobradas is not null
  loop
    -- Si administración cambia el importe y ya no cuadra, las facturas siguen pendientes.
    update public.cobros_movimientos m
    set pagado = s.cuadra, fecha_cobro = case when s.cuadra then r.fecha end, importe_cobrado = case when s.cuadra then m.importe end,
        metodo_cobro = case when s.cuadra then case r.forma_pago when 'efectivo' then 'Efectivo' else 'Otro' end end::public.cobros_metodo_cobro,
        cobro_jornada_id = case when s.cuadra then p_jornada_id end
    from public.cobros_cliente_enlace e,
      (select abs(coalesce(sum(x.importe), 0) - r.importe) <= 2 as cuadra from public.cobros_movimientos x
        join public.cobros_cliente_enlace y on y.cliente_id = x.cliente_id and y.contact_id = r.contact_id
        where x.numero_factura = any(r.facturas_cobradas)) s
    where e.contact_id = r.contact_id and m.cliente_id = e.cliente_id and m.numero_factura = any(r.facturas_cobradas)
      and (m.cobro_jornada_id = p_jornada_id or (not m.pagado and s.cuadra));
  end loop;
end;
$$;

create or replace function public.repartos_aplicar_cobros_trigger()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'repartos_jornada' then
    if tg_op = 'DELETE' then
      update public.cobros_movimientos set pagado = false, fecha_cobro = null, importe_cobrado = null, metodo_cobro = null, cobro_jornada_id = null
      where cobro_jornada_id = old.id;
      return old;
    end if;
    perform public.repartos_jornada_aplicar_cobros(new.id);
  elsif tg_op = 'DELETE' then
    if old.facturas_cobradas is not null then perform public.repartos_jornada_aplicar_cobros(old.jornada_id); end if;
  elsif new.facturas_cobradas is not null or (tg_op = 'UPDATE' and old.facturas_cobradas is not null) then
    perform public.repartos_jornada_aplicar_cobros(new.jornada_id);
  end if;
  return null;
end;
$$;
create trigger repartos_aplicar_cobros after update of revisado on public.repartos_jornada
  for each row execute function public.repartos_aplicar_cobros_trigger();
create trigger repartos_deshacer_cobros before delete on public.repartos_jornada
  for each row execute function public.repartos_aplicar_cobros_trigger();
create trigger repartos_aplicar_cobros after insert or update or delete on public.repartos_jornada_lineas
  for each row execute function public.repartos_aplicar_cobros_trigger();
revoke all on function public.repartos_facturas_cobradas_validar(uuid), public.repartos_jornada_aplicar_cobros(uuid), public.repartos_aplicar_cobros_trigger() from public, anon, authenticated;

-- Igual que en producción, guardando y comprobando además las facturas elegidas.
create or replace function public.repartos_jornada_empleado_guardar(
  p_fecha date, p_hora_inicio time without time zone, p_hora_fin time without time zone,
  p_notas text, p_efectivo_billetes numeric, p_efectivo_monedas numeric, p_lineas jsonb, p_gastos jsonb)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  v_empleado_id uuid;
  v_jornada_id  uuid;
  v_nombre      text;
BEGIN
  SELECT id, nombre INTO v_empleado_id, v_nombre
  FROM public.empleados_equipo
  WHERE user_id = auth.uid() AND activo = true
  LIMIT 1;
  IF v_empleado_id IS NULL THEN
    RAISE EXCEPTION 'no hay empleado activo vinculado a esta sesión';
  END IF;

  SELECT id INTO v_jornada_id
  FROM public.repartos_jornada
  WHERE empleado_id = v_empleado_id AND fecha = p_fecha AND origen = 'empleado';

  IF v_jornada_id IS NOT NULL THEN
    IF (SELECT revisado FROM public.repartos_jornada WHERE id = v_jornada_id) THEN
      RAISE EXCEPTION 'el cierre ya fue revisado por administración y no se puede modificar';
    END IF;
    UPDATE public.repartos_jornada
       SET hora_inicio = p_hora_inicio,
           hora_fin    = p_hora_fin,
           notas       = p_notas,
           efectivo_billetes = coalesce(p_efectivo_billetes, efectivo_billetes),
           efectivo_monedas  = coalesce(p_efectivo_monedas, efectivo_monedas),
           enviado_at  = now(),
           updated_at  = now()
     WHERE id = v_jornada_id;
  ELSE
    INSERT INTO public.repartos_jornada
      (fecha, empleado_id, hora_inicio, hora_fin, notas,
       efectivo_billetes, efectivo_monedas, origen, enviado_at, created_by)
    VALUES
      (p_fecha, v_empleado_id, p_hora_inicio, p_hora_fin, p_notas,
       p_efectivo_billetes, p_efectivo_monedas, 'empleado', now(), auth.uid())
    RETURNING id INTO v_jornada_id;
  END IF;

  DELETE FROM public.repartos_jornada_lineas WHERE jornada_id = v_jornada_id;
  INSERT INTO public.repartos_jornada_lineas
    (jornada_id, contact_id, contact_nombre, importe, forma_pago, orden, cobro_anterior, incidencia_texto, facturas_cobradas)
  SELECT v_jornada_id,
         NULLIF(l->>'contact_id',''),
         coalesce(l->>'contact_nombre',''),
         coalesce((l->>'importe')::numeric, 0),
         coalesce(l->>'forma_pago','efectivo'),
         coalesce((l->>'orden')::int, ord),
         coalesce((l->>'cobro_anterior')::boolean, false),
         NULLIF(btrim(coalesce(l->>'incidencia_texto','')), ''),
         case when coalesce((l->>'cobro_anterior')::boolean, false) and jsonb_typeof(l->'facturas_cobradas') = 'array'
              then nullif(array(select jsonb_array_elements_text(l->'facturas_cobradas')), '{}') end
  FROM jsonb_array_elements(coalesce(p_lineas,'[]'::jsonb)) WITH ORDINALITY AS t(l, ord);

  perform public.repartos_facturas_cobradas_validar(v_jornada_id);

  DELETE FROM public.repartos_jornada_gastos WHERE jornada_id = v_jornada_id;
  INSERT INTO public.repartos_jornada_gastos
    (jornada_id, tipo, concepto, importe, orden, metodo_pago)
  SELECT v_jornada_id,
         coalesce(g->>'tipo','compras'),
         coalesce(g->>'concepto',''),
         coalesce((g->>'importe')::numeric, 0),
         coalesce((g->>'orden')::int, ord),
         coalesce(g->>'metodo_pago','efectivo')
  FROM jsonb_array_elements(coalesce(p_gastos,'[]'::jsonb)) WITH ORDINALITY AS t(g, ord);

  PERFORM public.repartos_jornada_sync_incidencias(v_jornada_id);

  INSERT INTO public.notificaciones
    (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
  VALUES
    ('admin', v_empleado_id, 'cierre_enviado',
     '📋 Cierre de ' || coalesce(v_nombre,'repartidor'),
     'Envió su cierre del ' || to_char(p_fecha,'DD/MM') || ' · pendiente de revisar',
     jsonb_build_object('jornada_id', v_jornada_id, 'fecha', p_fecha, 'empleado', v_nombre),
     now() + interval '7 days');

  RETURN v_jornada_id;
END;
$function$;
