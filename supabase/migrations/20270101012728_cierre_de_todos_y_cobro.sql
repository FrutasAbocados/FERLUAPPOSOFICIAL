-- El cierre sale solo de la ruta para cualquiera que reparta, también quien no tiene cuenta (Luis Moreno, Álvaro Fernández):
-- administración lo abre en Caja ya hecho y solo marca cómo se ha cobrado. Y cada factura o albarán dice cómo va su cobro.
drop function public.pedidos_wa_cierre_prehecho(date);
create function public.pedidos_wa_cierre_prehecho(p_fecha date, p_empleado_id uuid default null)
returns table (contact_id text, contact_nombre text, importe numeric, numero_documento text, habitual text, pesado boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_empleado uuid;
begin
  if not public.facturacion_emision_propia_activa() then return; end if;
  if p_empleado_id is null then
    select e.id into v_empleado from public.empleados e where e.user_id = auth.uid() and e.activo limit 1;
  elsif public.is_admin() is true then
    v_empleado := p_empleado_id;
  else
    raise exception 'el cierre de otra persona solo lo hace administración' using errcode = '42501';
  end if;
  if v_empleado is null then return; end if;
  return query
  select mc.id, coalesce(mc.nombre, c.nombre), coalesce(d.total + public.facturacion_abonado(d.id, false), n.total), d.numero,
    (select l.forma_pago from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
      where l.contact_id = mc.id and not l.cobro_anterior and j.fecha < p_fecha order by j.fecha desc, l.orden limit 1),
    n.guardado_at is not null
  from public.pedidos_wa_ruta_del_dia(p_fecha) r
  join public.pedidos_wa p on p.id = r.pedido_id
  join public.pedidos_wa_clientes c on c.id = p.cliente_id
  left join public.manager_contactos mc on mc.id = c.holded_contact_id
  left join public.pedidos_wa_nave n on n.pedido_id = p.id
  left join public.facturacion_documentos d on d.pedido_wa_id = p.id
  where r.empleado_id = v_empleado and not exists (select 1 from public.pedidos_wa_sin_factura s where s.pedido_id = p.id)
    and (n.guardado_at is null or coalesce(d.total + public.facturacion_abonado(d.id, false), n.total) > 0)
  order by r.orden;
end;
$$;
revoke all on function public.pedidos_wa_cierre_prehecho(date, uuid) from public, anon;
grant execute on function public.pedidos_wa_cierre_prehecho(date, uuid) to authenticated;

-- Quién tiene reparto ese día y cuánto lleva: lo que le falta a Caja para saber qué cierres faltan.
create function public.pedidos_wa_repartos_del_dia(p_fecha date)
returns table (empleado_id uuid, nombre text, pedidos int, pesados int, total numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then return; end if;
  return query
  select e.id, e.nombre::text, count(*)::int, count(n.guardado_at)::int,
    coalesce(sum(coalesce(d.total + public.facturacion_abonado(d.id, false), n.total)) filter (where n.guardado_at is not null), 0)
  from public.pedidos_wa_repartidor_del_dia(p_fecha) r
  join public.empleados e on e.id = r.empleado_id
  left join public.pedidos_wa_nave n on n.pedido_id = r.pedido_id
  left join public.facturacion_documentos d on d.pedido_wa_id = r.pedido_id
  where not exists (select 1 from public.pedidos_wa_sin_factura s where s.pedido_id = r.pedido_id)
  group by e.id, e.nombre, e.orden order by e.orden, e.nombre;
end;
$$;
revoke all on function public.pedidos_wa_repartos_del_dia(date) from public, anon;
grant execute on function public.pedidos_wa_repartos_del_dia(date) to authenticated;

-- Facturas y albaranes con su cobro: cobrado, a medias, en un cierre sin aprobar, a deuda o todavía en reparto.
create function public.facturacion_documentos_lista(p_desde date, p_hasta date)
returns table (id uuid, clase text, numero text, fecha_expedicion date, cliente jsonb, total numeric, corrige_id uuid, motivo text,
  mensual boolean, factura_agrupada text, cobro text, forma text, falta numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  return query
  select d.id, d.clase::text, d.numero, d.fecha_expedicion, jsonb_build_object('nombre', d.cliente->>'nombre', 'comercial', d.cliente->>'comercial'),
    d.total, d.corrige_id, d.motivo, d.mensual, g.numero,
    case when d.corrige_id is not null then null
         when abs(x.total) < 0.01 or x.cobrado >= x.total - 0.01 then 'cobrado'
         when x.cobrado > 0.01 then 'parte'
         when d.mensual or m.hay or (l.revisado and l.forma_pago = 'deuda') then 'deuda'
         when l.forma_pago is not null then 'cierre'
         else 'reparto' end,
    case when m.metodo is not null then lower(m.metodo) else l.forma_pago end,
    case when d.corrige_id is null then greatest(x.total - x.cobrado, 0) end
  from public.facturacion_documentos d
  left join public.facturacion_mensual_albaranes a on a.albaran_id = d.id
  left join public.facturacion_documentos g on g.id = a.factura_id
  cross join lateral (select d.total + public.facturacion_abonado(d.id, false) as total,
    case when d.mensual then (select coalesce(sum(public.facturacion_cobrado(y.numero)), 0) from public.facturacion_mensual_albaranes b
           join public.facturacion_documentos y on y.id = b.albaran_id where b.factura_id = d.id)
         else public.facturacion_cobrado(d.numero) end as cobrado) x
  left join lateral (select j.revisado, r.forma_pago from public.repartos_jornada_lineas r join public.repartos_jornada j on j.id = r.jornada_id
    where r.numero_documento = d.numero limit 1) l on true
  left join lateral (select count(*) > 0 as hay, max(c.metodo_cobro::text) filter (where c.pagado) as metodo
    from public.cobros_movimientos c where c.numero_factura = d.numero) m on true
  where d.fecha_expedicion between p_desde and p_hasta
  order by d.fecha_expedicion desc, d.emitido_at desc
  limit 1000;
end;
$$;
revoke all on function public.facturacion_documentos_lista(date, date) from public, anon;
grant execute on function public.facturacion_documentos_lista(date, date) to authenticated;

-- Reabrir uno de dos cierres del mismo día no suelta los pedidos del otro, y nadie del equipo manda el cierre de un día que no ha llegado.
do $mig$
declare v text := pg_get_functiondef('public.pedidos_wa_fijar_reparto()'::regprocedure); r text[];
begin
  foreach r slice 1 in array array[
    ['and f.empleado_id = old.empleado_id;', 'and f.empleado_id = old.empleado_id
        and not exists (select 1 from public.repartos_jornada j where j.fecha = old.fecha and j.empleado_id = old.empleado_id
          and j.id <> old.id and (j.enviado_at is not null or j.revisado));'],
    ['    -- Antes de guardar el cierre:', '    if new.fecha > (now() at time zone ''Europe/Madrid'')::date and auth.uid() is not null and public.is_admin() is not true then
      raise exception ''ese día todavía no ha llegado: revisa la fecha del cierre'' using errcode = ''22023'';
    end if;
    -- Antes de guardar el cierre:']
  ] loop
    if (length(v) - length(replace(v, r[1], ''))) / length(r[1]) <> 1 then raise exception 'fijar: no encaja «%»', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  execute v;
end $mig$;
