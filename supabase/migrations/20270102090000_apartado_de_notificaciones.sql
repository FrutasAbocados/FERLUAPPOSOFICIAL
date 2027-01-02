-- Apartado «Notificaciones» (Luis, 2-1-2027): leer un aviso no lo borra, y cada persona lleva lo suyo.

create table public.notificaciones_leidas (
  notificacion_id uuid not null references public.notificaciones(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  leida_at timestamptz not null default now(),
  primary key (notificacion_id, user_id)
);
create index notificaciones_leidas_user on public.notificaciones_leidas (user_id);
alter table public.notificaciones_leidas enable row level security;
revoke all on public.notificaciones_leidas from anon, authenticated;
grant select, insert on public.notificaciones_leidas to authenticated;
create policy "notificaciones_leidas: lee lo suyo" on public.notificaciones_leidas
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notificaciones_leidas: apunta lo suyo" on public.notificaciones_leidas
  for insert to authenticated with check (user_id = (select auth.uid())
    and exists (select 1 from public.notificaciones n where n.id = notificacion_id));

-- Antes «Descartar» borraba el aviso para todos los administradores.
drop policy if exists notificaciones_cons_del on public.notificaciones;

drop function public.notificaciones_listar();
create function public.notificaciones_listar()
returns table(id uuid, audience text, empleado_id uuid, tipo text, titulo text, cuerpo text, payload jsonb, created_at timestamptz,
  leida boolean, pedido_dia date)
language sql stable security invoker set search_path to 'public' as $$
  select n.id, n.audience, n.empleado_id, n.tipo, n.titulo, n.cuerpo, n.payload, n.created_at,
    exists (select 1 from public.notificaciones_leidas l where l.notificacion_id = n.id and l.user_id = (select auth.uid())),
    -- Día de reparto del pedido, para abrirlo; vacío si se borró o se anuló.
    (select p.fecha + 1 from public.pedidos_wa p where p.id::text = n.payload->>'pedido_id' and p.estado <> 'cancelado')
  from public.notificaciones n
  where greatest(n.expires_at, n.created_at + interval '30 days') > now()
  order by n.created_at desc
  limit 300;
$$;
revoke all on function public.notificaciones_listar() from public, anon;
grant execute on function public.notificaciones_listar() to authenticated, service_role;

create function public.notificaciones_marcar_leidas(p_ids uuid[])
returns void language sql security invoker set search_path to 'public' as $$
  insert into public.notificaciones_leidas (notificacion_id)
  select n.id from public.notificaciones n where n.id = any(p_ids)
  on conflict do nothing;
$$;
revoke all on function public.notificaciones_marcar_leidas(uuid[]) from public, anon;
grant execute on function public.notificaciones_marcar_leidas(uuid[]) to authenticated;

-- 30 días de historial. `expires_at` no se toca: varios avisos lo usan para no repetirse en una semana.
create or replace function public.notificaciones_purgar_antiguas()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_deleted int;
begin
  delete from public.notificaciones where greatest(expires_at, created_at + interval '30 days') <= now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- «Toca llamar»: un pedido ya metido cuenta aunque no tenga factura ni albarán (El Abuelo salía en rojo el día que se le servía).
create or replace function public.manager_pedidos_proximos()
returns table(contact_name_canon text, ultima_compra date, cadencia_dias numeric, proxima_esperada date, dias_para integer, ventas_medias numeric, prioridad text, confianza text, ticket_medio numeric, pedidos_90d integer)
language sql stable security definer set search_path to 'public' as $$
  with base as (
    select coalesce(contact_name_canon, '(sin contacto)') as cliente, fecha, total, id, contact_id
    from public.manager_ventas_efectivas_canon
    where fecha >= current_date - 90 and public.puede_ver_manager()
  ),
  fechas_uniq as (select cliente, fecha from base group by cliente, fecha),
  fechas_arr  as (select cliente, array_agg(fecha order by fecha) as fechas from fechas_uniq group by cliente),
  metidos as (
    select b.cliente, max(p.fecha + 1) as ultimo
    from (select distinct cliente, contact_id from base where contact_id is not null) b
    join public.pedidos_wa_clientes c on coalesce(c.contacto_ventas_a_mano, c.holded_contact_id) = b.contact_id
    join public.pedidos_wa p on p.cliente_id = c.id
    where p.estado <> 'cancelado' and p.fecha >= current_date - 90
    group by b.cliente
  ),
  cliente_stats as (
    select b.cliente, greatest(max(b.fecha), max(m.ultimo)) as ultima, sum(b.total) as ventas_total,
           count(distinct b.id) as ndocs, count(distinct b.fecha) as nfechas
    from base b left join metidos m on m.cliente = b.cliente group by b.cliente
    having count(distinct b.id) >= 3 and count(distinct b.fecha) >= 3
  ),
  gaps as (
    select fa.cliente, (fa.fechas[i+1] - fa.fechas[i])::int as gap
    from fechas_arr fa, generate_subscripts(fa.fechas, 1) as i
    where i < array_length(fa.fechas, 1)
  ),
  gap_stats as (
    select cliente,
           percentile_cont(0.5) within group (order by gap)::numeric as cadencia_med,
           avg(gap)::numeric as gap_avg, stddev_samp(gap)::numeric as gap_std
    from gaps group by cliente
  ),
  combinado as (
    select cs.cliente, cs.ultima, cs.ventas_total, cs.ndocs,
           gs.cadencia_med, gs.gap_avg, gs.gap_std,
           (cs.ultima + (gs.cadencia_med * interval '1 day'))::date as proxima
    from cliente_stats cs join gap_stats gs on gs.cliente = cs.cliente
  )
  select c.cliente, c.ultima, round(c.cadencia_med, 1), c.proxima,
    (c.proxima - current_date)::int,
    round((c.ventas_total / nullif(c.ndocs, 0))::numeric, 0),
    case when (c.proxima - current_date) < 0 then 'urgente'
         when (c.proxima - current_date) <= 3 then 'pronto'
         else 'esta_semana' end,
    case when c.gap_avg is null or c.gap_avg = 0 then 'media'
         when c.gap_std / c.gap_avg < 0.4 then 'alta'
         when c.gap_std / c.gap_avg < 0.7 then 'media' else 'baja' end,
    round((c.ventas_total / nullif(c.ndocs, 0))::numeric, 0), c.ndocs::int
  from combinado c
  where (c.proxima - current_date) <= 7
    and (current_date - c.ultima) <= c.cadencia_med * 1.8 + 3
  order by case when (c.proxima - current_date) < 0 then 0 else 1 end,
           (c.proxima - current_date), c.ventas_total desc;
$$;

-- El tope de 500 MB era del plan gratis; desde el 1-1-2027 la base está en LumoTech, con 8 GB que crecen solos.
select cron.schedule('aviso-espacio-base', '20 8 * * *', $cron$
  insert into public.notificaciones(audience, tipo, titulo, cuerpo)
  select 'admin', 'espacio_base', 'La base ocupa ' || replace(round(mb / 1024, 1)::text, '.', ',') || ' GB',
    'Lo contratado son 8 GB y crece solo, pero ha subido mucho. Avisa a Claude para ver qué ocupa.'
  from (select sum(pg_database_size(datname)) / 1048576.0 mb from pg_database) t where mb >= 6144
$cron$);
