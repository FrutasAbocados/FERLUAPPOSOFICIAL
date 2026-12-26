-- Sobres archivados: salen de la lista y del selector, conservan movimientos y se pueden recuperar.
alter table public.tesoreria_sobres add column archivado boolean not null default false;

create or replace function public.tesoreria_sobres_resumen(p_desde date, p_hasta date)
returns table(id uuid, nombre text, salidas_total numeric, devoluciones_total numeric, acumulado numeric, neto_periodo numeric, movimientos bigint)
language sql stable set search_path to 'public'
as $$
  with inicio as (
    select max(created_at) as corte from public.tesoreria_movimientos
    where concepto = 'Ajuste de apertura · Inicio 14/07/2026' and ajuste = true
  ), operativos as (
    select m.* from public.tesoreria_movimientos m cross join inicio i
    where i.corte is null or m.created_at > i.corte
  )
  select s.id, s.nombre,
    coalesce(sum(m.importe) filter (where m.tipo = 'salida'), 0),
    coalesce(sum(m.importe) filter (where m.tipo = 'entrada'), 0),
    coalesce(sum(case when m.tipo = 'salida' then m.importe else -m.importe end), 0) + s.ajuste_manual,
    coalesce(sum(case when m.tipo = 'salida' then m.importe else -m.importe end)
      filter (where m.fecha between p_desde and p_hasta), 0),
    count(m.id)
  from public.tesoreria_sobres s left join operativos m on m.sobre_id = s.id
  where not s.archivado
  group by s.id, s.nombre order by lower(s.nombre), s.id;
$$;
