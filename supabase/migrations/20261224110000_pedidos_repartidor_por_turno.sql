-- Quién lleva cada pedido sale de Turnos, no de la etiqueta de ruta (Luis, 24-12-2026):
-- «GERMAN» es hoy Álvaro Gómez y la ruta «RAUL» la lleva más veces Álvaro que Raúl.
-- Automático: de quienes tienen turno ese día, el que más ha servido a ese cliente.
-- Contrastado con 271 entregas reales: 78 % de acierto (55 % con la etiqueta).
-- Administración puede cambiarlo por pedido y la regla aprende: cada corrección cuenta como
-- tres entregas a ese cliente durante 45 días, y quien recibe un pedido a mano cuenta como
-- que trabaja ese día aunque Turnos diga vacaciones (caso Torres, 24-12).

alter table public.pedidos_wa
  add column repartidor_empleado_id uuid references public.empleados(id) on delete set null;
create index pedidos_wa_repartidor_empleado_idx on public.pedidos_wa (repartidor_empleado_id)
  where repartidor_empleado_id is not null;
comment on column public.pedidos_wa.repartidor_empleado_id is
  'Repartidor puesto a mano. NULL = automático por turnos (pedidos_wa_repartidor_del_dia).';

-- El equipo puede editar pedidos, así que la columna se protege aquí y no solo en la función:
-- marca «TUYO» y enseña a la regla. Sin usuario (tareas del servidor) no se aplica.
create or replace function public.pedidos_wa_repartidor_solo_admin()
returns trigger language plpgsql set search_path = public
as $$
begin
  if auth.uid() is not null and public.is_admin() is not true
     and new.repartidor_empleado_id is distinct from (case when tg_op = 'UPDATE' then old.repartidor_empleado_id end) then
    raise exception 'solo administración puede cambiar el repartidor' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger pedidos_wa_repartidor_solo_admin
  before insert or update on public.pedidos_wa
  for each row execute function public.pedidos_wa_repartidor_solo_admin();

create or replace function public.pedidos_wa_repartidor_del_dia(p_fecha_reparto date)
returns table (pedido_id uuid, empleado_id uuid)
language sql stable security definer set search_path = public
as $$
  with pedidos as (
    select p.id, p.repartidor_empleado_id, c.holded_contact_id,
      coalesce(p.override_repartidor, c.repartidor) as ruta
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), equipo as (
    -- Si aún no hay turnos puestos para ese día, cuenta todo el equipo activo.
    select e.id
    from public.empleados e
    left join public.turnos t on t.empleado_id = e.id and t.fecha = p_fecha_reparto
    where e.activo and e.user_id is not null
      and case when exists (select 1 from public.turnos x where x.fecha = p_fecha_reparto)
               then coalesce(t.tipo::text not in ('vacaciones', 'libre'), false)
                 or exists (select 1 from pedidos p where p.repartidor_empleado_id = e.id)
               else true end
  ), entregas as (
    select x.contact_id, x.empleado_id, sum(x.peso) as veces
    from (
      select l.contact_id, j.empleado_id, 1 as peso
      from public.repartos_jornada j
      join public.repartos_jornada_lineas l on l.jornada_id = j.id
      where j.fecha >= p_fecha_reparto - 45 and j.fecha < p_fecha_reparto
        and not coalesce(l.cobro_anterior, false)
      union all
      select c.holded_contact_id, p.repartidor_empleado_id, 3
      from public.pedidos_wa p
      join public.pedidos_wa_clientes c on c.id = p.cliente_id
      where p.repartidor_empleado_id is not null and p.estado <> 'cancelado'
        and p.fecha >= p_fecha_reparto - 46 and p.fecha < p_fecha_reparto - 1
    ) x
    where x.contact_id is not null
    group by 1, 2
  ), por_ruta as (
    select c.repartidor as ruta, en.empleado_id, sum(en.veces) as veces
    from entregas en
    join public.pedidos_wa_clientes c on c.holded_contact_id = en.contact_id
    group by 1, 2
  )
  select p.id, coalesce(p.repartidor_empleado_id, (
    select q.id
    from equipo q
    left join entregas en on en.empleado_id = q.id and en.contact_id = p.holded_contact_id
    left join por_ruta pr on pr.empleado_id = q.id and pr.ruta = p.ruta
    where coalesce(en.veces, pr.veces) is not null
    order by coalesce(en.veces, 0) desc, coalesce(pr.veces, 0) desc, q.id
    limit 1
  ))
  from pedidos p;
$$;
revoke all on function public.pedidos_wa_repartidor_del_dia(date) from public, anon, authenticated;

create or replace function public.pedidos_wa_nave_asignar(p_pedido_id uuid, p_empleado_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if public.is_admin() is not true then
    raise exception 'solo administración puede cambiar el repartidor' using errcode = '42501';
  end if;
  if p_empleado_id is not null and not exists (
    select 1 from public.empleados e where e.id = p_empleado_id and e.activo
  ) then
    raise exception 'ese trabajador no está activo' using errcode = '22023';
  end if;
  update public.pedidos_wa set repartidor_empleado_id = p_empleado_id where id = p_pedido_id;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.pedidos_wa_nave_asignar(uuid, uuid) from public, anon;
grant execute on function public.pedidos_wa_nave_asignar(uuid, uuid) to authenticated;

create or replace function public.pedidos_wa_nave_listar(p_fecha_reparto date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_inventario boolean := exists (select 1 from public.pedidos_wa_inventario_lineas i where i.fecha = p_fecha_reparto - 1);
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'cliente', c.nombre,
      'repartidor', coalesce(nullif(btrim(e.alias), ''), e.nombre),
      'repartidor_id', e.id,
      'repartidor_manual', p.repartidor_empleado_id is not null,
      'mio', coalesce(e.user_id = auth.uid(), false),
      'salida', coalesce(p.override_salida, c.salida, 'PRIMERA'),
      'horario', coalesce(p.override_horario, c.horario),
      'orden', p.override_orden,
      'notas', p.notas_admin,
      -- Lo que hay que comprar para este cliente. Sin inventario de ese día no se calcula: saldría que falta todo.
      'faltas', coalesce(nullif(btrim(p.faltas), ''), f.faltas_sugeridas),
      'numero', p.holded_invoice_num,
      'tipo_holded', coalesce(p.holded_invoice_doc_type, c.holded_doc_type),
      'en_holded', p.holded_invoice_id is not null,
      'guardado_at', n.guardado_at,
      'total', n.total,
      'documento', d.numero,
      'holded_sync_ok', n.holded_sync_ok,
      'holded_sync_error', n.holded_sync_error,
      'lineas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', l.id, 'producto', l.producto_normalizado, 'cantidad', l.cantidad,
          'unidad', l.unidad, 'notas', l.notas, 'gratis', l.es_gratis, 'subseccion', l.subseccion,
          'servido', (select (x->>'cantidad')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
          'precio_manual', (select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id)
        ) order by l.orden, l.id)
        from public.pedidos_wa_lineas l where l.pedido_id = p.id), '[]'::jsonb)
    ) order by e.orden nulls last, e.id, coalesce(p.override_salida, c.salida, 'PRIMERA'), coalesce(p.override_orden, 2147483647),
               lpad(coalesce(p.override_horario, c.horario), 5, '0') nulls last, c.nombre)
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.pedidos_wa_nave n on n.pedido_id = p.id
    left join public.facturacion_documentos d on d.pedido_wa_id = p.id
    left join public.pedidos_wa_repartidor_del_dia(p_fecha_reparto) r on r.pedido_id = p.id
    left join public.empleados e on e.id = r.empleado_id
    left join lateral (
      select s.faltas_sugeridas from public.pedidos_wa_faltas_sugeridas(p_fecha_reparto - 1) s
      where v_inventario and s.pedido_id = p.id
    ) f on true
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), '[]'::jsonb);
end;
$$;
