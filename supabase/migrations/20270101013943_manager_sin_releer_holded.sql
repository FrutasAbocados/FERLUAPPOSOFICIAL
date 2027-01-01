-- Cada cuadro de Manager volvía a leer el documento original entero de miles de facturas solo para saber dos datos: van aparte.
set local lock_timeout = '5s';
alter table public.manager_facturas
  add column es_borrador boolean generated always as (coalesce(raw->>'draft', 'false') = 'true') stored,
  add column de_albaran boolean generated always as (coalesce(raw->'from'->>'docType' = 'waybill', false)) stored;
do $mig$
declare v text := pg_get_viewdef('public.manager_ventas_efectivas'::regclass);
begin
  v := replace(v, '(COALESCE((manager_facturas.raw ->> ''draft''::text), ''false''::text) <> ''true''::text)', '(not manager_facturas.es_borrador)');
  v := replace(v, '(COALESCE((raw ->> ''draft''::text), ''false''::text) <> ''true''::text)', '(not es_borrador)');
  v := replace(v, 'COALESCE((((raw -> ''from''::text) ->> ''docType''::text) = ''waybill''::text), false)', 'de_albaran');
  if v like '%->%' then raise exception 'ventas efectivas: no encaja'; end if;
  execute 'create or replace view public.manager_ventas_efectivas as ' || v;
  v := pg_get_functiondef('public.dashboard_costes_subiendo'::regproc);
  if v not like '%and r.importe_coste > 0%' then raise exception 'costes: no encaja'; end if;
  execute replace(v, 'and r.importe_coste > 0', 'and r.importe_coste > 0
      and r.fecha >= current_date - greatest(90, p_dias)');
end $mig$;
analyze public.manager_facturas;
