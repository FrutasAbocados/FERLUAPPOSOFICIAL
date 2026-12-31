-- Manager con datos propios desde el 1-1-2027. Va con el encendido; apagado, nada cambia salvo los costes por equivalencia.

-- 1. Una factura propia dice si agrupa albaranes: no hace falta descartar las sueltas de quien también tuvo albaranes ese mes.
do $parches$
declare v_def text; v_nueva text;
begin
  v_def := pg_get_viewdef('public.manager_ventas_efectivas'::regclass);
  v_nueva := replace(v_def, '((contact_id IS NOT NULL) AND (EXISTS', '((id !~~ ''ao-%''::text) AND (contact_id IS NOT NULL) AND (EXISTS');
  if v_nueva = v_def then raise exception 'manager_ventas_efectivas cambió'; end if;
  execute 'create or replace view public.manager_ventas_efectivas with (security_invoker = true) as ' || v_nueva;

  -- 2. El informe diario resta también las rectificativas propias (las de Holded siguen como estaban).
  v_def := pg_get_functiondef('public.informe_margen_diario(date)'::regprocedure);
  v_nueva := replace(v_def, 'and l.subtipo in (''invoice'', ''salesreceipt'', ''waybill'')',
    'and (l.subtipo in (''invoice'', ''salesreceipt'', ''waybill'') or (l.subtipo = ''creditnote'' and l.factura_id like ''ao-%''))');
  if v_nueva = v_def then raise exception 'informe_margen_diario cambió'; end if;
  execute v_nueva;

  -- 3. Con el interruptor encendido no hay nada que sincronizar: el Dashboard está siempre al día.
  v_def := pg_get_functiondef('public.dashboard_kpis_hoy()'::regprocedure);
  v_nueva := replace(v_def, E'    select started_at, ok\n    from public.manager_holded_sync\n    order by started_at desc\n    limit 1',
    E'    select started_at, ok from (\n      select now() as started_at, true as ok, 0 as orden where public.facturacion_emision_propia_activa()\n      union all\n      (select started_at, ok, 1 from public.manager_holded_sync order by started_at desc limit 1)\n    ) s order by orden limit 1');
  if v_nueva = v_def then raise exception 'dashboard_kpis_hoy cambió'; end if;
  execute v_nueva;
end;
$parches$;

-- 4. Productos que se venden con un nombre y se compran con otro: su coste sigue la última compra.
--    Sale de lo que Luis aprobó línea a línea para noviembre y diciembre; así no hay que repetirlo cada mes.
create table public.manager_coste_equivalencias (
  venta_norm text primary key check (venta_norm = lower(btrim(venta_norm))),
  compra_patron text not null,
  unidades_por_compra numeric not null default 1 check (unidades_por_compra > 0),
  product_id text, -- si el nombre de venta ya tiene producto, su coste se busca por ahí
  created_at timestamptz not null default now()
);
alter table public.manager_coste_equivalencias enable row level security;
revoke all on public.manager_coste_equivalencias from anon, authenticated;
grant select, insert, update, delete on public.manager_coste_equivalencias to authenticated;
create policy "manager_coste_equivalencias: admin rw" on public.manager_coste_equivalencias
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.manager_coste_equivalencias (venta_norm, compra_patron) values
  ('bandejita caqui', 'caquis bandeja'), ('bandejita champiñones', 'champiñones bandeja entero'),
  ('champiñon laminado', 'champiñones bja. laminados'), ('champiñones', 'champiñones granel'),
  ('cajita seta silvestre', 'setas granel'), ('seta silvestre', 'setas granel'), ('shitake', 'setas shitake'),
  ('caviar limon', 'caviar citrico'), ('cebolla dulce', 'cebollas dulce'),
  ('cebolla china', 'mini cebolletas'), ('cebolla japonesa', 'mini cebolletas'),
  ('cebolleta china', 'mini cebolletas'), ('cebolleta japonesa', 'mini cebolletas'),
  ('chirimoya', 'chirimoyas %'), ('chiromoya', 'chirimoyas %'), ('eneldos', 'eneldo'),
  ('haba', 'habas'), ('haba pequeña', 'habas'),
  ('habanero rojo', 'chili picante rojo'), ('habanero verde', 'chili picante verde'), ('hoja bambú', 'hoja de bambu'),
  ('maiz', 'maiz cocido'), ('mazorca maiz', 'maiz cocido'), ('maiz baby', 'mini mazorca de maiz'), ('mini maiz', 'mini mazorca de maiz'),
  ('mora', 'moras'), ('manzana golden grande', 'manzanas golden extra'), ('manzana pink lady', 'manzanas pink lady'),
  ('micro guisantes', 'germinado guisantes'),
  ('microbrotes de amaranto rojo', 'micro amaranto rojo'), ('microbrotes de shiso', 'hojas de shiso'),
  ('pad choi', 'pak choi'), ('pat choi', 'pak choi'), ('paquetes de salicornia', 'salicornia'),
  ('patata clasif 300', 'patatas clasificadas nº3'), ('patata clasificada 300', 'patatas clasificadas nº3'),
  ('patata nueva clasif 300', 'patatas clasificadas nº3'), ('patata nueva clasificada 300 kg', 'patatas clasificadas nº3'),
  ('pimiento padrón kgº', 'pimiento padron granel'), ('tomate dulce extra kg', 'tomate extra dulce'),
  ('uva sin pepita pequeñas', 'uva blanca sin semilla'), ('uva sin pepitas', 'uva blanca sin semilla'), ('uva sin semilla', 'uva blanca sin semilla'),
  ('grosellas bandeja', 'grosellas'), ('zanahoria bolsa kg', 'zanahorias 5kg bolsa'), ('zanahoria manojo', 'zanahoria rama flow-pa');
insert into public.manager_coste_equivalencias (venta_norm, compra_patron, unidades_por_compra, product_id) values
  ('lollo rosso', 'lollo rosso', 12, null), -- la caja trae 12 piezas
  ('patata agria selección premium kg', 'patatas especial freir%', 1, '69b6e7080ae85397a808ac2f'),
  ('seta cultivo', 'setas granel', 1, '69b8f8dd0bfbeb1a270efb4f');

-- El mismo coste fijo que ya tiene el mezclum de 500 g.
insert into public.manager_costes_manuales_nombre (nombre_norm, coste_eur, nota)
values ('mezclum florette', 2.85, 'Igual que LECHUGA ENSALADA MEZCLUM 500GR; aprobado por Luis para diciembre de 2026') on conflict (nombre_norm) do nothing;

do $parches$
declare v_def text; v_nueva text;
begin
  v_def := pg_get_functiondef('public.manager_refresh_coste_factura_historial()'::regprocedure);
  v_nueva := replace(v_def, E'  order by tipo_clave, clave, fecha, factura_id desc;\nend;', $x$  order by tipo_clave, clave, fecha, factura_id desc;

  -- Las equivalencias añaden sus compras; si coinciden en nombre y día, mandan ellas.
  insert into public.manager_coste_factura_historial (tipo_clave, clave, fecha, factura_id, coste_eur, lineas)
  select distinct on (k.tipo_clave, k.clave, x.fecha) k.tipo_clave, k.clave, x.fecha, x.factura_id, x.coste, x.lineas
  from (
    select e.venta_norm, e.product_id, f.fecha, f.id as factura_id,
      (sum(r.importe_coste) / sum(r.unidades_producto) / e.unidades_por_compra)::numeric(12,4) as coste, count(*) as lineas
    from public.manager_coste_equivalencias e
    join public.manager_lineas_producto_resueltas r on r.tipo = 'COMPRA' and lower(btrim(r.nombre)) like e.compra_patron
    join public.manager_facturas f on f.id = r.factura_id and f.tipo = 'COMPRA'
    where (f.subtipo = 'purchase' or f.subtipo is null) and coalesce(f.raw->>'draft', 'false') <> 'true' and f.fecha is not null
      and r.importe_coste > 0 and r.unidades_producto > 0
    group by e.venta_norm, f.fecha, f.id
  ) x cross join lateral (values ('nombre', x.venta_norm), ('producto', x.product_id)) k(tipo_clave, clave)
  where k.clave is not null
  order by k.tipo_clave, k.clave, x.fecha, x.factura_id desc
  on conflict (tipo_clave, clave, fecha) do update set factura_id = excluded.factura_id, coste_eur = excluded.coste_eur, lineas = excluded.lineas;
end;$x$);
  if v_nueva = v_def then raise exception 'manager_refresh_coste_factura_historial cambió'; end if;
  execute v_nueva;
end;
$parches$;
