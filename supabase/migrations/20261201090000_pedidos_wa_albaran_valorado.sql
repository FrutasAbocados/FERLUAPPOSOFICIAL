-- Albarán A4 valorado de un pedido: lo que sale impreso por la mañana en la nave.
-- Usa el mismo resolvedor de precios, IVA y trazabilidad que la subida a Holded,
-- de modo que el papel y el documento de Holded salen de los mismos datos.
-- p_lineas (opcional) trae lo pesado por la mañana: [{id, cantidad, precio}].
-- Cantidad 0 = falta. Solo administración puede cambiar el precio.
-- Totales como Holded: base de línea = cantidad × precio redondeada; cuota de
-- línea = base × tipo redondeada; se suman por tipo. Comprobado el 01-12-2026 con
-- 77 documentos de Holded de los últimos 10 días: 77/77 cuadran al céntimo en
-- base y cuota con sus cantidades y precios (redondear la cuota por tipo daba 44/77).

create or replace function public.pedidos_wa_albaran_valorado(p_pedido_id uuid, p_lineas jsonb default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin boolean := public.is_admin() is true;
  v_res jsonb;
begin
  if auth.uid() is null or not (v_admin or public.es_responsable() is true) then
    raise exception 'sin permiso para preparar albaranes' using errcode = '42501';
  end if;

  if p_lineas is not null and (
    jsonb_typeof(p_lineas) <> 'array'
    or exists (
      select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
      where x.id is null
        or (x.cantidad is not null and (x.cantidad < 0 or x.cantidad > 9999999 or scale(x.cantidad) > 3))
        or (x.precio is not null and (not v_admin or x.precio < 0 or x.precio > 999999 or scale(x.precio) > 6))
    )
  ) then
    raise exception 'cantidad o precio no válido, o sin permiso para cambiar precios' using errcode = '22023';
  end if;

  with pedido as (
    select p.id, p.fecha, p.holded_invoice_num, p.holded_invoice_doc_type, p.notas_admin, p.faltas,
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
    select r.linea_id, r.orden, r.producto_normalizado, r.holded_product_name, r.unidad, r.es_gratis,
      r.trazabilidad, r.precio_fuente, a.precio as precio_ajustado,
      r.cantidad as cantidad_pedida,
      coalesce(a.cantidad, r.cantidad) as cantidad,
      coalesce(r.iva_pct, 0) as iva_pct,
      case when r.es_gratis then 0 else coalesce(a.precio, r.precio_resuelto, 0) end as precio
    from public.pedidos_wa_resolver_completo_interno(p_pedido_id) r
    left join ajustes a on a.id = r.linea_id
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
        'unidad', v.unidad,
        'cantidad_pedida', v.cantidad_pedida,
        'cantidad', v.cantidad,
        'precio', v.precio,
        'iva_pct', v.iva_pct,
        'base', v.base,
        'gratis', v.es_gratis,
        'lote', v.trazabilidad,
        'sin_precio', v.precio_fuente = 'no_resuelto' and not v.es_gratis and v.precio_ajustado is null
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
$$;

revoke all on function public.pedidos_wa_albaran_valorado(uuid, jsonb) from public, anon;
grant execute on function public.pedidos_wa_albaran_valorado(uuid, jsonb) to authenticated;
