-- Al enviar su cierre, lo que llevaba cada uno queda apuntado: un cambio en la ruta de otro no puede pasarle un pedido
-- ya cerrado a quien sigue abierto (se podría volver a tocar), ni uno abierto a quien ya cerró.
-- Y anular un pedido con el reparto en marcha (desde las 4:00) no mueve los demás: su hueco se queda.
create table public.pedidos_wa_reparto_fijado (
  pedido_id uuid primary key references public.pedidos_wa(id) on delete cascade,
  empleado_id uuid not null references public.empleados(id) on delete cascade
);
alter table public.pedidos_wa_reparto_fijado enable row level security;
revoke all on public.pedidos_wa_reparto_fijado from public, anon, authenticated;

do $mig$
declare v text := pg_get_functiondef('public.pedidos_wa_repartidor_del_dia(date)'::regprocedure); r text[];
begin
  foreach r slice 1 in array array[
    ['return query select p.id, p.repartidor_empleado_id from public.pedidos_wa p
    where p.fecha = p_fecha_reparto - 1 and p.estado <> ''cancelado'' and p.repartidor_empleado_id is not null;',
     'return query select p.id, coalesce(p.repartidor_empleado_id, j.empleado_id) from public.pedidos_wa p
    left join public.pedidos_wa_reparto_fijado j on j.pedido_id = p.id
    where p.fecha = p_fecha_reparto - 1 and p.estado <> ''cancelado'' and coalesce(p.repartidor_empleado_id, j.empleado_id) is not null;'],
    ['  k := coalesce(cardinality(v_equipo), 0);',
     '  -- Quien ya cerró no recibe más, mientras quede alguien abierto.
  v_equipo := coalesce((select array_agg(u.id order by u.i) from unnest(v_equipo) with ordinality u(id, i)
    where not exists (select 1 from public.repartos_jornada j where j.fecha = p_fecha_reparto and j.empleado_id = u.id
      and (j.enviado_at is not null or j.revisado))), v_equipo);
  k := coalesce(cardinality(v_equipo), 0);'],
    ['where p.fecha = p_fecha_reparto - 1 and p.estado <> ''cancelado''
    and (p.repartidor_empleado_id is null or p.repartidor_empleado_id = any (v_equipo));',
     'where p.fecha = p_fecha_reparto - 1
    and (p.estado <> ''cancelado'' or p.updated_at >= (p_fecha_reparto + time ''04:00'') at time zone ''Europe/Madrid'')
    and not exists (select 1 from public.pedidos_wa_reparto_fijado j where j.pedido_id = p.id)
    and (p.repartidor_empleado_id is null or p.repartidor_empleado_id = any (v_equipo));'],
    ['where p.repartidor_empleado_id is null;
end;', 'where p.repartidor_empleado_id is null and p.estado <> ''cancelado'';
end;']
  ] loop
    if (length(v) - length(replace(v, r[1], ''))) / length(r[1]) <> 1 then raise exception 'repartidor: no encaja «%»', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  execute v;
end $mig$;

create function public.pedidos_wa_fijar_reparto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' and (old.enviado_at is not null or old.revisado) then
    -- Se reabre o se borra el cierre: vuelve a calcularse.
    if tg_op = 'DELETE' or (new.enviado_at is null and not new.revisado)
      or (new.fecha, new.empleado_id) is distinct from (old.fecha, old.empleado_id) then
      delete from public.pedidos_wa_reparto_fijado f using public.pedidos_wa p
      where p.id = f.pedido_id and p.fecha = old.fecha - 1 and f.empleado_id = old.empleado_id;
    else return new; end if;
  end if;
  if tg_op <> 'DELETE' and (new.enviado_at is not null or new.revisado) then
    -- Antes de guardar el cierre: así se apunta lo que llevaba estando abierto.
    insert into public.pedidos_wa_reparto_fijado (pedido_id, empleado_id)
    select r.pedido_id, r.empleado_id from public.pedidos_wa_repartidor_del_dia(new.fecha) r where r.empleado_id = new.empleado_id
    on conflict (pedido_id) do nothing;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.pedidos_wa_fijar_reparto() from public, anon, authenticated;
create trigger repartos_fijar_reparto before insert or delete or update of enviado_at, revisado, fecha, empleado_id on public.repartos_jornada
  for each row execute function public.pedidos_wa_fijar_reparto();
