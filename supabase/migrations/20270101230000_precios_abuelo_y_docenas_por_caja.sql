-- El Abuelo cobra su último precio (sus facturas se meten a mano, sin ficha de producto), la caja de huevos M o L
-- son 30 docenas y la bolsa de zanahoria 5 kg (Luis, 1-ene-2027).

-- Qué contacto de Manager lleva sus ventas a mano. Va en la ficha de ese cliente, no en su forma de facturar.
alter table public.pedidos_wa_clientes add column if not exists contacto_ventas_a_mano text;
do $c$ begin
  if (select count(*) from public.pedidos_wa_clientes where tipo_factura = 'DRIVE') > 1 then raise exception 'hay más de un cliente DRIVE: di cuál es'; end if;
  update public.pedidos_wa_clientes set contacto_ventas_a_mano = 'abuelo' where tipo_factura = 'DRIVE';
end $c$;

-- «Docena Huevos M» y «HUEVOS M DOCENA» son lo mismo: cuentan las palabras, no el orden, las tildes ni la medida.
create or replace function public.pedidos_wa_clave_producto(p text) returns text
language sql immutable strict set search_path to 'public' as $$
  select string_agg(distinct w, ' ' order by w) from (
    select case when length(x) > 3 then regexp_replace(x, 's$', '') else x end as w
    from regexp_split_to_table(translate(lower(p), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+') x
    where x <> '' and x !~ '^(kg|kilos?|bolsas?|docenas?|manojos?|unidad|unidades|ud|uds|de)$'
  ) t
$$;
revoke all on function public.pedidos_wa_clave_producto(text) from public, anon, authenticated;

-- Cuántas docenas o kilos trae siempre un envase. Nulo si no es fijo.
create or replace function public.pedidos_wa_envase_fijo(p_producto text, p_unidad text) returns numeric
language sql stable security definer set search_path to 'public' as $$
  with n as (select lower(coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h
    where h.producto_normalizado = lower(btrim(p_producto))), p_producto)) as nombre)
  select case
    when p_unidad = 'caja' and n.nombre ~ '\mhuevos?\M' and n.nombre !~ '\m(toro|xl|camper[oa]s?|codorniz)\M' then 30
    when p_unidad = 'bolsa' and n.nombre ~ '\mzanahoria' and n.nombre !~ 'baby|manojo' then 5
  end from n
$$;
revoke all on function public.pedidos_wa_envase_fijo(text, text) from public, anon, authenticated;

do $m$
declare
  d text;
begin
  -- 1) Último precio de El Abuelo.
  d := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno(uuid,boolean)'::regprocedure);
  if (length(d) - length(replace(d, 'select c.holded_contact_id, p.fecha as fecha_pedido', ''))) / length('select c.holded_contact_id, p.fecha as fecha_pedido') <> 1
    or (length(d) - length(replace(d, E'limit 1)\n      ) v\n      order by v.fecha desc,', ''))) / length(E'limit 1)\n      ) v\n      order by v.fecha desc,') <> 1 then
    raise exception 'no encaja el parche del precio';
  end if;
  d := replace(d, 'select c.holded_contact_id, p.fecha as fecha_pedido', 'select c.holded_contact_id, c.contacto_ventas_a_mano, p.fecha as fecha_pedido');
  d := replace(d, E'limit 1)\n      ) v\n      order by v.fecha desc,', E'limit 1)
        union all
        -- El Abuelo: sus facturas se escriben a mano, sin ficha de producto.
        (select ml.price, ml.tax_rate, ml.fecha, mf.updated_at, mf.doc_number,
                ml.factura_id, ml.id
         from public.manager_lineas ml
         join public.manager_facturas mf on mf.id = ml.factura_id
         where ml.contact_id = cli.contacto_ventas_a_mano and ml.tipo = ''VENTA''
           and ml.price > 0 and coalesce(ml.units, 1) > 0
           and public.pedidos_wa_clave_producto(ml.nombre) in
             (public.pedidos_wa_clave_producto(pr.nombre_holded), public.pedidos_wa_clave_producto(pr.prod_lower))
         order by ml.fecha desc, mf.updated_at desc nulls last,
                  mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
         limit 1)
      ) v
      order by v.fecha desc,');
  execute d;

  -- 2) Su papel sale sin logo ni datos de Abocados, como la factura que se le hace a mano.
  d := pg_get_functiondef('public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)'::regprocedure);
  if position('  if p_lote then v_res := v_res ||' in d) = 0 then raise exception 'no encaja el parche del albarán'; end if;
  d := replace(d, '  if p_lote then v_res := v_res ||', '  if exists (select 1 from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
             where p.id = p_pedido_id and c.contacto_ventas_a_mano is not null) then
    v_res := v_res || ''{"sin_membrete": true}'';
  end if;
  if p_lote then v_res := v_res ||');
  execute d;

  -- 3) Los huevos se cobran siempre por docenas, diga lo que diga su ficha.
  d := pg_get_functiondef('public.pedidos_wa_nave_medida(text,text)'::regprocedure);
  if position('when n.nombre ~* ''\mdocenas?\M'' then ''doc''' in d) = 0 then raise exception 'no encaja el parche de la medida'; end if;
  d := replace(d, 'when n.nombre ~* ''\mdocenas?\M'' then ''doc''',
    'when n.nombre ~* ''\mdocenas?\M'' or (n.nombre ~* ''\mhuevos?\M'' and n.nombre !~* ''\mtoro\M'') then ''doc''');
  execute d;

  -- 4) La casilla ya viene con los kilos o las docenas, y avisa si se cambia por algo raro.
  d := pg_get_functiondef('public.pedidos_wa_nave_sugerida(text,text,numeric)'::regprocedure);
  if position(E'  select case\n' in d) = 0 then raise exception 'no encaja el parche de la sugerida'; end if;
  d := replace(d, E'  select case\n', E'  select case\n    when public.pedidos_wa_envase_fijo(p_producto, p_unidad) is not null then p_cantidad * public.pedidos_wa_envase_fijo(p_producto, p_unidad)\n');
  execute d;
  d := pg_get_functiondef('public.pedidos_wa_nave_habitual(text,text)'::regprocedure);
  if position('''normal'', coalesce((select t.normal' in d) = 0 then raise exception 'no encaja el parche de lo habitual'; end if;
  d := replace(d, '''normal'', coalesce((select t.normal', '''normal'', coalesce(public.pedidos_wa_envase_fijo(p_producto, p_unidad), (select t.normal');
  d := replace(d, '''maximo'', (select max(t.maximo)', '''maximo'', (select case when public.pedidos_wa_envase_fijo(p_producto, p_unidad) is null then max(t.maximo) end');
  execute d;
end $m$;
