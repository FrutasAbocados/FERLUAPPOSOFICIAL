-- Al pesar se perdía el precio puesto a mano en el borrador: volvía el último cobrado al cliente.
CREATE OR REPLACE FUNCTION public.pedidos_wa_albaran_valorado_interno(p_pedido_id uuid, p_lineas jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_res jsonb;
begin
  if p_lineas is not null and (
    jsonb_typeof(p_lineas) <> 'array'
    or exists (
      select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
      where x.id is null
        or (x.cantidad is not null and (x.cantidad < 0 or x.cantidad > 9999999 or scale(x.cantidad) > 3))
        or (x.precio is not null and (x.precio < 0 or x.precio > 999999 or scale(x.precio) > 6))
    )
  ) then
    raise exception 'cantidad o precio no válido' using errcode = '22023';
  end if;

  with pedido as (
    select p.id, p.fecha, p.holded_invoice_id, p.holded_invoice_num, p.holded_invoice_doc_type, p.notas_admin, p.faltas,
      c.nombre as cliente_nombre, c.holded_doc_type,
      coalesce(p.override_repartidor, c.repartidor) as repartidor,
      coalesce(p.override_horario, c.horario) as horario,
      ct.nombre as fiscal_nombre, ct.nif, ct.direccion, ct.cp, ct.poblacion, ct.provincia
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.manager_contactos ct on ct.id = c.holded_contact_id
    where p.id = p_pedido_id
  ), ajustes as (
    select x.id, x.cantidad, x.precio
    from jsonb_to_recordset(coalesce(p_lineas, '[]'::jsonb)) as x(id uuid, cantidad numeric, precio numeric)
  ), lineas as (
    select r.linea_id, r.orden, r.producto_normalizado, r.holded_product_id, r.holded_product_name, r.unidad, r.es_gratis,
      r.trazabilidad, r.precio_fuente, coalesce(a.precio, pm.precio) as precio_ajustado, cm.precio_coste,
      r.cantidad as cantidad_pedida,
      coalesce(a.cantidad, r.cantidad) as cantidad,
      coalesce(r.iva_pct, 0) as iva_pct,
      case when r.es_gratis then 0
           when a.precio is not null then a.precio
           when pm.precio is not null then pm.precio
           when r.precio_fuente = 'no_resuelto' then coalesce(cm.precio_coste, 0)
           else coalesce(r.precio_resuelto, 0) end as precio
    from public.pedidos_wa_resolver_completo_interno(p_pedido_id) r
    left join ajustes a on a.id = r.linea_id
    -- El precio que administración dejó a mano en el borrador manda sobre el último cobrado.
    left join lateral (
      select l.precio_unitario as precio
      from public.facturacion_borrador_lineas l
      join public.facturacion_borradores b on b.id = l.borrador_id
      where b.pedido_wa_id = p_pedido_id and l.pedido_wa_linea_id = r.linea_id
        and l.precio_fuente = 'manual' and l.precio_unitario > 0
      limit 1
    ) pm on true
    left join lateral (
      select ceil(c.coste_eur * 1.30 * 100) / 100 as precio_coste
      from public.manager_producto_coste c
      where c.product_id = r.holded_product_id and c.coste_eur > 0
    ) cm on true
  ), valoradas as (
    select l.*, round(l.cantidad * l.precio, 2) as base
    from lineas l
  ), por_tipo as (
    select v.iva_pct, sum(v.base) as base, sum(round(v.base * v.iva_pct / 100, 2)) as cuota
    from valoradas v
    where v.cantidad > 0 and v.base <> 0
    group by v.iva_pct
  )
  select jsonb_build_object(
    'pedido_id', p.id,
    'fecha_pedido', p.fecha,
    'fecha_documento', p.fecha + 1,
    'holded_id', p.holded_invoice_id,
    'numero', p.holded_invoice_num,
    'tipo_holded', coalesce(p.holded_invoice_doc_type, p.holded_doc_type),
    'repartidor', p.repartidor,
    'horario', p.horario,
    'notas', p.notas_admin,
    'faltas', p.faltas,
    'cliente', jsonb_build_object(
      'nombre', coalesce(nullif(trim(p.fiscal_nombre), ''), p.cliente_nombre),
      'comercial', p.cliente_nombre,
      'nif', nullif(trim(p.nif), ''),
      'direccion', nullif(trim(p.direccion), ''),
      'cp', nullif(trim(p.cp), ''),
      'poblacion', nullif(trim(p.poblacion), ''),
      'provincia', nullif(trim(p.provincia), '')
    ),
    'lineas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.linea_id,
        'producto', coalesce(v.holded_product_name, v.producto_normalizado),
        'producto_pedido', v.producto_normalizado,
        'holded_product_id', v.holded_product_id,
        'unidad', v.unidad,
        'cantidad_pedida', v.cantidad_pedida,
        'cantidad', v.cantidad,
        'precio', v.precio,
        'iva_pct', v.iva_pct,
        'base', v.base,
        'gratis', v.es_gratis,
        'lote', v.trazabilidad,
        'sin_precio', v.precio_fuente = 'no_resuelto' and not v.es_gratis and v.precio_ajustado is null and v.precio_coste is null,
        'precio_coste_30', v.precio_fuente = 'no_resuelto' and v.precio_ajustado is null and v.precio_coste is not null
      ) order by v.orden, v.linea_id)
      from valoradas v
    ), '[]'::jsonb),
    'iva', coalesce((
      select jsonb_agg(jsonb_build_object('iva_pct', t.iva_pct, 'base', t.base, 'cuota', t.cuota) order by t.iva_pct)
      from por_tipo t
    ), '[]'::jsonb),
    'base', coalesce((select sum(t.base) from por_tipo t), 0),
    'cuota', coalesce((select sum(t.cuota) from por_tipo t), 0),
    'total', coalesce((select sum(t.base + t.cuota) from por_tipo t), 0)
  )
  into v_res
  from pedido p;

  if v_res is null then
    raise exception 'pedido no encontrado' using errcode = 'P0002';
  end if;
  if p_lineas is not null and exists (
    select 1 from jsonb_to_recordset(p_lineas) as x(id uuid)
    where not exists (select 1 from jsonb_array_elements(v_res->'lineas') l where (l->>'id')::uuid = x.id)
  ) then
    raise exception 'el pedido cambió: hay líneas que ya no existen' using errcode = '40001';
  end if;
  return v_res;
end;
$function$;
