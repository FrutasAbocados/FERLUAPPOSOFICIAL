-- Un producto sin enlazar a un artículo («Micro cilantro», «Remolacha cocida») salía sin precio
-- aunque ya se hubiera vendido con ese mismo nombre. Ahora usa las mismas reglas que el resto:
-- último precio a ese cliente, media de 60 días o última venta. Único cambio: el «union» de prods.
CREATE OR REPLACE FUNCTION public.pedidos_wa_resolver_completo_interno(p_pedido_id uuid)
 RETURNS TABLE(linea_id uuid, orden integer, producto_normalizado text, cantidad numeric, unidad text, es_gratis boolean, iva_pct numeric, precio_resuelto numeric, precio_fuente text, precio_fecha date, total_estimado numeric, holded_product_id text, holded_product_name text, trazabilidad text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
begin
  return query
  with autorizado as (
    select true as ok
  ),
  cliente as (
    select c.holded_contact_id, p.fecha as fecha_pedido
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    cross join autorizado a
    where p.id = p_pedido_id
      and a.ok
  ),
  lineas as (
    select
      l.id, l.orden, l.cantidad, l.unidad, l.es_gratis,
      l.producto_normalizado,
      lower(l.producto_normalizado) as prod_lower
    from public.pedidos_wa_lineas l
    cross join autorizado a
    where l.pedido_id = p_pedido_id
      and a.ok
  ),
  prods as (
    select distinct
      ph.producto_normalizado,
      lower(ph.producto_normalizado) as prod_lower,
      ph.holded_product_id,
      lower(trim(ph.holded_product_name)) as nombre_holded
    from public.pedidos_wa_productos_holded ph
    join lineas l on lower(ph.producto_normalizado) = l.prod_lower
    union
    -- Producto sin enlazar: se busca por su propio nombre, que es como se factura.
    select l.prod_lower, l.prod_lower, null::text, trim(l.prod_lower)
    from lineas l
    where not exists (
      select 1 from public.pedidos_wa_productos_holded ph
      where lower(ph.producto_normalizado) = l.prod_lower
    )
  ),
  historico_cliente as (
    select pr.producto_normalizado as prod_key, u.price, u.tax_rate, u.fecha
    from prods pr
    cross join cliente cli
    cross join lateral (
      select v.price, v.tax_rate, v.fecha
      from (
        (select ml.price, ml.tax_rate, ml.fecha, mf.updated_at, mf.doc_number,
                ml.factura_id, ml.id
         from public.manager_lineas ml
         join public.manager_facturas mf on mf.id = ml.factura_id
         where ml.contact_id = cli.holded_contact_id and ml.tipo = 'VENTA'
           and ml.product_id = pr.holded_product_id and ml.price > 0 and coalesce(ml.units, 1) > 0
         order by ml.fecha desc, mf.updated_at desc nulls last,
                  mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
         limit 1)
        union all
        (select ml.price, ml.tax_rate, ml.fecha, mf.updated_at, mf.doc_number,
                ml.factura_id, ml.id
         from public.manager_lineas ml
         join public.manager_facturas mf on mf.id = ml.factura_id
         where ml.contact_id = cli.holded_contact_id and ml.tipo = 'VENTA'
           and lower(trim(ml.nombre)) = pr.nombre_holded and ml.price > 0 and coalesce(ml.units, 1) > 0
         order by ml.fecha desc, mf.updated_at desc nulls last,
                  mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
         limit 1)
      ) v
      order by v.fecha desc, v.updated_at desc nulls last,
               v.doc_number desc nulls last, v.factura_id desc, v.id desc
      limit 1
    ) u
  ),
  sin_historico as (
    select pr.*
    from prods pr
    where not exists (
      select 1 from historico_cliente hc where hc.prod_key = pr.producto_normalizado
    )
  ),
  tarifa_base as (
    select
      pr.producto_normalizado as prod_key,
      avg(ml.price)::numeric(12,2) as price,
      max(ml.fecha) as fecha,
      max(ml.tax_rate) as tax_rate
    from sin_historico pr
    join public.manager_lineas ml
      on ml.tipo = 'VENTA'
     and lower(trim(ml.nombre)) = pr.nombre_holded
    where ml.price is not null
      and ml.price > 0 and coalesce(ml.units, 1) > 0
      and ml.fecha >= current_date - 60
    group by pr.producto_normalizado
  ),
  ultima_venta_global as (
    select
      pr.producto_normalizado as prod_key,
      u.price,
      u.fecha,
      u.tax_rate
    from sin_historico pr
    cross join lateral (
      select ml.price, ml.fecha, ml.tax_rate
      from public.manager_lineas ml
      join public.manager_facturas mf on mf.id = ml.factura_id
      where ml.tipo = 'VENTA'
        and lower(trim(ml.nombre)) = pr.nombre_holded
        and ml.price is not null
        and ml.price > 0 and coalesce(ml.units, 1) > 0
      order by ml.fecha desc, mf.updated_at desc nulls last,
               mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
      limit 1
    ) u
    where not exists (
      select 1 from tarifa_base tb where tb.prod_key = pr.producto_normalizado
    )
  ),
  precios_minimos as (
    select
      m.holded_product_id,
      ceil((c.coste_eur / (1 - m.margen_pct / 100)) * 100) / 100 as precio_minimo
    from public.pedidos_wa_margen_minimo m
    join public.manager_producto_coste c
      on c.product_id = m.holded_product_id
     and c.coste_eur > 0
    where m.activo
  ),
  -- Resolve only the newest purchase for each product, through both existing paths.
  -- LIMIT inside each lateral prevents expanding the complete purchase history.
  trazas_holded as (
    select pr.holded_product_id, t.fecha_compra, t.proveedor_nombre, t.num_factura
    from (select distinct p.holded_product_id from prods p) pr
    cross join cliente cli
    cross join lateral (
      select v.fecha_compra, v.proveedor_nombre, v.num_factura
      from (
        (select ml.factura_id, ml.id as linea_compra_id,
                mf.fecha as fecha_compra, mf.contact_name as proveedor_nombre,
                mf.doc_number as num_factura, mf.updated_at
         from public.manager_lineas ml
         join public.manager_facturas mf on mf.id = ml.factura_id
         where ml.product_id = pr.holded_product_id and ml.tipo = 'COMPRA'
           and mf.fecha is not null and mf.fecha <= cli.fecha_pedido
         order by mf.fecha desc, mf.updated_at desc nulls last,
                  mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
         limit 1)
        union all
        (select a.*
         from public.manager_compra_alias ca
         cross join lateral (
           select ml.factura_id, ml.id as linea_compra_id,
                  mf.fecha as fecha_compra, mf.contact_name as proveedor_nombre,
                  mf.doc_number as num_factura, mf.updated_at
           from (
             -- Filter purchase lines before joining invoice dates. OFFSET 0
             -- prevents a date-first plan from rescanning every invoice per alias.
             select ml.*
             from public.manager_lineas ml
             where ml.tipo = 'COMPRA' and ml.product_id is null
               and public.manager_norm_nombre(ml.nombre)
                   = public.manager_norm_nombre(ca.nombre_compra_norm)
             offset 0
           ) ml
           join public.manager_facturas mf on mf.id = ml.factura_id
           where mf.fecha is not null and mf.fecha <= cli.fecha_pedido
           order by mf.fecha desc, mf.updated_at desc nulls last,
                    mf.doc_number desc nulls last, ml.factura_id desc, ml.id desc
           limit 1
         ) a
         where ca.holded_product_id = pr.holded_product_id
         order by a.fecha_compra desc, a.updated_at desc nulls last,
                  a.num_factura desc nulls last, a.factura_id desc, a.linea_compra_id desc
         limit 1)
      ) v
      order by v.fecha_compra desc, v.updated_at desc nulls last,
               v.num_factura desc nulls last, v.factura_id desc, v.linea_compra_id desc
      limit 1
    ) t
  ),
  trazas_compras_wa as (
    select l.prod_lower, u.proveedor_nombre, u.fecha_compra, u.num_factura
    from (select distinct li.prod_lower from lineas li) l
    cross join cliente cli
    cross join lateral (
      select cmp.proveedor_nombre, cmp.fecha as fecha_compra, cmp.num_factura
      from public.pedidos_wa_compras cmp
      where cmp.fecha <= cli.fecha_pedido
        and cmp.id in (
          select cl.compra_id
          from public.pedidos_wa_compras_lineas cl
          where lower(cl.descripcion) like '%' || l.prod_lower || '%'
          group by cl.compra_id
        )
      order by cmp.fecha desc, cmp.num_factura desc nulls last, cmp.id desc
      limit 1
    ) u
  ),
  resuelto as (
    select
      l.*,
      ph.holded_product_id,
      ph.holded_product_name,
      coalesce(ivp.iva_pct, hc.tax_rate, tb.tax_rate, uvg.tax_rate, 4)::numeric as iva_resuelto,
      coalesce(hc.price, tb.price, uvg.price, 0)::numeric as precio_base,
      pm.precio_minimo,
      coalesce(hc.fecha, tb.fecha, uvg.fecha) as fecha_base,
      case
        when hc.price is not null then 'historico_cliente'
        when tb.price is not null then 'tarifa_base'
        when uvg.price is not null then 'ultima_venta_global'
        else 'no_resuelto'
      end as fuente_base,
      th.fecha_compra as holded_fecha_compra,
      th.num_factura as holded_num_factura,
      tcw.fecha_compra as wa_fecha_compra,
      tcw.num_factura as wa_num_factura,
      tcw.proveedor_nombre as wa_proveedor
    from lineas l
    left join public.pedidos_wa_productos_holded ph
      on ph.producto_normalizado = l.prod_lower
    left join historico_cliente hc on lower(hc.prod_key) = l.prod_lower
    left join tarifa_base tb on lower(tb.prod_key) = l.prod_lower
    left join ultima_venta_global uvg on lower(uvg.prod_key) = l.prod_lower
    left join precios_minimos pm on pm.holded_product_id = ph.holded_product_id
    left join trazas_holded th on th.holded_product_id = ph.holded_product_id
    left join trazas_compras_wa tcw on tcw.prod_lower = l.prod_lower
    left join lateral (
      select fip.iva_pct
      from public.facturacion_iva_producto fip
      where fip.nombre_norm in (l.prod_lower, lower(trim(ph.holded_product_name)))
      order by (fip.nombre_norm = l.prod_lower) desc
      limit 1
    ) ivp on true
  )
  select
    r.id as linea_id,
    r.orden,
    r.producto_normalizado,
    r.cantidad,
    r.unidad,
    r.es_gratis,
    r.iva_resuelto as iva_pct,
    case
      when r.es_gratis then 0
      else greatest(r.precio_base, coalesce(r.precio_minimo, 0))
    end as precio_resuelto,
    case
      when r.es_gratis then 'gratis'
      when r.precio_minimo is not null and r.precio_minimo > r.precio_base
        then 'margen_minimo'
      else r.fuente_base
    end as precio_fuente,
    case
      when r.precio_minimo is not null and r.precio_minimo > r.precio_base
        then current_date
      else r.fecha_base
    end as precio_fecha,
    case
      when r.es_gratis then 0
      else r.cantidad * greatest(r.precio_base, coalesce(r.precio_minimo, 0))
    end::numeric as total_estimado,
    r.holded_product_id,
    r.holded_product_name,
    case
      when r.wa_proveedor is not null then
        'L' || to_char(r.wa_fecha_compra, 'YYMMDD')
            || coalesce(' · ' || r.wa_num_factura, '')
      when r.holded_fecha_compra is not null then
        'L' || to_char(r.holded_fecha_compra, 'YYMMDD')
            || coalesce(' · ' || r.holded_num_factura, '')
      else null
    end as trazabilidad
  from resuelto r
  order by r.orden;
end;
$function$;
-- Mismo permiso que ya tiene en producción: solo la llaman otras funciones del propietario.
revoke all on function public.pedidos_wa_resolver_completo_interno(uuid) from public, anon, authenticated, service_role;
