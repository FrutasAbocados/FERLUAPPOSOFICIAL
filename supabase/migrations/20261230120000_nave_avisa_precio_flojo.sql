-- Avisa al pesar si un precio queda por debajo de la última compra o casi (Luis, 30-dic). Nunca devuelve el coste: el equipo no lo ve.

create or replace function public.pedidos_wa_nave_precio_flojo(p_product_id text, p_producto text, p_precio numeric)
returns text language sql stable security definer set search_path to 'public' as $$
  with n as (select lower(btrim(coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(btrim(p_producto))), p_producto))) as nombre, lower(btrim(p_producto)) as escrito,
    (now() at time zone 'Europe/Madrid')::date as hoy
  ), c as (select coalesce(
      -- Manda el nombre del pedido: el aguacate terreno se factura con la ficha del Trops y cuesta menos de la mitad (Luis, 30-dic).
      (select m.coste_eur from public.manager_costes_manuales_nombre m where m.nombre_norm in (n.escrito, n.nombre) and m.coste_eur > 0 and (m.fecha_hasta is null or m.fecha_hasta >= n.hoy) order by m.nombre_norm = n.escrito desc limit 1),
      (select case when m.fecha_hasta is null or m.fecha_hasta >= n.hoy then nullif(m.coste_eur, 0) end from public.manager_costes_manuales m
        where m.product_id = nullif(p_product_id, '0') and m.fecha_desde <= n.hoy order by m.fecha_desde desc limit 1),
      -- Una compra de hace más de 60 días ya no dice nada del precio de hoy.
      (select f.coste_eur from public.manager_coste_factura_historial f where f.tipo_clave = 'producto' and f.clave = nullif(p_product_id, '0') and f.fecha between n.hoy - 60 and n.hoy order by f.fecha desc limit 1),
      (select f.coste_eur from public.manager_coste_factura_historial f where f.tipo_clave = 'nombre' and f.clave = n.nombre and f.fecha between n.hoy - 60 and n.hoy order by f.fecha desc limit 1)
    ) as coste from n)
  select case
    -- Más del doble del precio no es una venta mala: es la compra por caja y la venta por pieza.
    when p_precio is null or p_precio <= 0 or c.coste is null or c.coste > p_precio * 2 then null
    when p_precio < c.coste then 'bajo'
    when p_precio < c.coste * 1.10 then 'justo'
  end from c
$$;
revoke all on function public.pedidos_wa_nave_precio_flojo(text, text, numeric) from public, anon, authenticated;

-- Precios recién escritos, antes de confirmar: qué líneas hay que revisar.
create or replace function public.pedidos_wa_nave_revisar_precios(p_pedido_id uuid, p_lineas jsonb)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  -- Probando precios se podría deducir el coste: el equipo solo pregunta por pedidos que aún puede tocar.
  if public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(p_pedido_id) then return '{}'::jsonb; end if;
  return coalesce((
    select jsonb_object_agg(y.id, y.aviso) from (
      select x.id, public.pedidos_wa_nave_precio_flojo(a->>'holded_product_id', a->>'producto_pedido', x.precio) as aviso
      from jsonb_to_recordset(p_lineas) as x(id uuid, precio numeric)
      join jsonb_array_elements(public.pedidos_wa_albaran_valorado_interno(p_pedido_id)->'lineas') a on (a->>'id')::uuid = x.id
      where not (a->>'gratis')::boolean
    ) y where y.aviso is not null), '{}'::jsonb);
end $$;
revoke all on function public.pedidos_wa_nave_revisar_precios(uuid, jsonb) from public, anon;
grant execute on function public.pedidos_wa_nave_revisar_precios(uuid, jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.pedidos_wa_nave_listar(p_fecha_reparto date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_inventario boolean := exists (select 1 from public.pedidos_wa_inventario_lineas i where i.fecha = p_fecha_reparto - 1);
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'cliente', c.nombre, 'aparte', c.tipo_factura in ('DRIVE', 'NINGUNA'),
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
      'guardado_at', n.guardado_at, 'veces', coalesce(n.veces, 0),
      'total', n.total,
      'documento', d.numero, 'abierto', d.id is null or public.facturacion_documento_editable(d.id), 'sin_factura', (select s.motivo from public.pedidos_wa_sin_factura s where s.pedido_id = p.id),
      'holded_sync_ok', n.holded_sync_ok,
      'holded_sync_error', n.holded_sync_error,
      'lineas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', l.id, 'producto', l.producto_normalizado, 'cantidad', l.cantidad, 'habitual', public.pedidos_wa_nave_habitual(l.producto_normalizado, l.unidad),
          'sin_precio', coalesce((select (x->>'sin_precio')::boolean from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id), false),
          'precio_equipo', coalesce((select (x->>'equipo')::boolean from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id), false), 'sugerida', public.pedidos_wa_nave_sugerida(l.producto_normalizado, l.unidad, l.cantidad),
          'precio', q.precio, 'precio_flojo', public.pedidos_wa_nave_precio_flojo((select x->>'holded_product_id' from jsonb_array_elements(v.lineas) x where (x->>'id')::uuid = l.id), l.producto_normalizado, q.precio),
          'medida', public.pedidos_wa_nave_medida(l.producto_normalizado, l.unidad), 'anadida', l.anadida_equipo,
          'unidad', l.unidad, 'notas', l.notas, 'gratis', l.es_gratis, 'subseccion', l.subseccion,
          'servido', (select (x->>'cantidad')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
          'precio_manual', (select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id)
        ) order by l.orden, l.id)
        from public.pedidos_wa_lineas l cross join lateral (select case when l.es_gratis then null else coalesce((select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
            (select w.precio from public.facturacion_lineas_vigentes(d.id) w where w.id = l.id::text and w.cantidad <> 0),
            (select nullif((x->>'precio')::numeric, 0) from jsonb_array_elements(v.lineas) x where (x->>'id')::uuid = l.id)) end as precio) q
        where l.pedido_id = p.id), '[]'::jsonb)
    ) order by e.orden nulls last, e.id, coalesce(p.override_salida, c.salida, 'PRIMERA'), coalesce(p.override_orden, 2147483647),
               lpad(coalesce(p.override_horario, c.horario), 5, '0') nulls last, c.nombre)
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.pedidos_wa_nave n on n.pedido_id = p.id
    left join public.facturacion_documentos d on d.pedido_wa_id = p.id
    left join public.pedidos_wa_repartidor_del_dia(p_fecha_reparto) r on r.pedido_id = p.id
    left join public.empleados e on e.id = r.empleado_id
    -- Lo que se cobraría hoy por cada producto.
    left join lateral (select public.pedidos_wa_albaran_valorado_interno(p.id)->'lineas' as lineas offset 0) v on true
    left join lateral (
      select s.faltas_sugeridas from public.pedidos_wa_faltas_sugeridas(p_fecha_reparto - 1) s
      where v_inventario and s.pedido_id = p.id
    ) f on true
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), '[]'::jsonb);
end;
$function$;
