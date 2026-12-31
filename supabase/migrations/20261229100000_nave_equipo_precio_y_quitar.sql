-- El equipo puede cambiar cualquier precio y quitar cualquier producto en «Pedidos» (Luis, 29-dic). Administración recibe el aviso.

CREATE OR REPLACE FUNCTION public.pedidos_wa_nave_guardar(p_pedido_id uuid, p_lineas jsonb, p_veces integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_admin boolean := public.is_admin() is true;
  v_estado text;
  v_nave public.pedidos_wa_nave%rowtype;
  v_doc public.facturacion_documentos%rowtype;
  v_lineas jsonb; v_libres jsonb := '[]'; v_alb jsonb; v_res jsonb; v_cambios jsonb;
  v_iguales boolean; v_quien text; v_avisos text;
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  select p.estado into v_estado from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  if v_estado = 'cancelado' then raise exception 'el pedido está cancelado'; end if;
  if not v_admin and not public.pedidos_wa_nave_en_ventana(p_pedido_id) then
    raise exception 'este pedido es de hace días: lo corrige administración en Facturación' using errcode = '42501';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array'
    or jsonb_array_length(p_lineas) <> (select count(*) from public.pedidos_wa_lineas where pedido_id = p_pedido_id)
    or (select count(distinct x.id) from jsonb_to_recordset(p_lineas) as x(id uuid)) <> jsonb_array_length(p_lineas)
    or exists (select 1 from jsonb_to_recordset(p_lineas) as x(id uuid) where not exists (select 1 from public.pedidos_wa_lineas l where l.id = x.id and l.pedido_id = p_pedido_id))
  then
    raise exception 'el pedido acaba de cambiar: revisa los productos y confirma otra vez' using errcode = '40001';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lineas) as x(cantidad numeric) where x.cantidad is null) then
    raise exception 'indica la cantidad servida de todos los productos (0 si falta)' using errcode = '22023';
  end if;

  select * into v_nave from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id;
  select * into v_doc from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id for update;

  -- ¿Es lo mismo que ya estaba guardado? Pasa al repetir el envío sin cobertura.
  v_iguales := v_nave.pedido_id is not null and jsonb_array_length(v_nave.lineas) = jsonb_array_length(p_lineas) and not exists (
    select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
    left join jsonb_to_recordset(v_nave.lineas) as g(id uuid, cantidad numeric, precio numeric) on g.id = x.id
    where g.cantidad is distinct from x.cantidad or (x.precio is not null and g.precio is distinct from x.precio));
  if v_iguales and v_doc.id is not null then
    return v_doc.documento;
  end if;
  if not v_iguales and (p_veces is not null or v_doc.id is not null) and p_veces is distinct from coalesce(v_nave.veces, 0) then
    select coalesce(nullif(btrim(e.alias), ''), e.nombre) into v_quien from public.empleados e where e.user_id = v_nave.guardado_por limit 1;
    raise exception '% acaba de cambiar este pedido: mira cómo está y corrige si hace falta', coalesce(v_quien, 'Otra persona') using errcode = '40001';
  end if;

  if not v_admin and exists (select 1 from jsonb_to_recordset(p_lineas) as x(precio numeric) where x.precio <= 0) then
    raise exception 'el precio tiene que ser mayor que cero' using errcode = '22023';
  end if;

  -- El equipo cambia cualquier precio, menos lo que va gratis. Solo cuenta como suyo si es distinto del que había.
  if not v_admin and exists (select 1 from jsonb_to_recordset(p_lineas) as x(precio numeric) where x.precio is not null) then
    v_libres := public.pedidos_wa_albaran_valorado_interno(p_pedido_id,
      (select jsonb_agg(jsonb_build_object('id', x.id, 'cantidad', x.cantidad)) from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric)))->'lineas';
  end if;
  select jsonb_agg(jsonb_build_object('id', y.id, 'cantidad', y.cantidad,
      'precio', coalesce(case when v_admin or y.tocado then y.nuevo end, y.previo, y.emitido),
      'equipo', y.tocado or (y.equipo and y.previo is not null), 'antes', y.antes))
    into v_lineas
  from (
    select x.id, x.cantidad, x.precio as nuevo,
      -- Administración que vacía el precio vuelve al automático, salvo que ya esté emitido.
      case when not v_admin then g.precio end as previo, w.precio as emitido,
      not v_admin and coalesce(g.equipo, false) as equipo,
      nullif(coalesce(g.precio, w.precio, s.precio), 0) as antes,
      not v_admin and x.precio is not null and not coalesce(s.gratis, false)
        and x.precio is distinct from coalesce(g.precio, w.precio, s.precio) as tocado
    from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
    left join jsonb_to_recordset(coalesce(v_nave.lineas, '[]')) as g(id uuid, precio numeric, equipo boolean) on g.id = x.id
    left join jsonb_to_recordset(v_libres) as s(id uuid, precio numeric, gratis boolean) on s.id = x.id
    left join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = x.id::text and w.cantidad <> 0
  ) y;

  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);
  select jsonb_agg((l - 'antes') || jsonb_build_object('sin_precio', coalesce(a.sin_precio, false) and (l->>'cantidad')::numeric <> 0)),
    string_agg(format('%s %sa %s €', a.producto, 'de ' || replace(trim_scale((l->>'antes')::numeric)::text, '.', ',') || ' ', replace(trim_scale(a.precio)::text, '.', ',')), ' · ')
      filter (where (l->>'equipo')::boolean and (l->>'precio')::numeric is distinct from (l->>'antes')::numeric)
    into v_lineas, v_avisos
  from jsonb_array_elements(v_lineas) l
  left join jsonb_to_recordset(v_alb->'lineas') as a(id uuid, producto text, precio numeric, sin_precio boolean) on a.id = (l->>'id')::uuid;

  if v_avisos is not null then
    insert into public.notificaciones (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
    select 'admin', e.id, 'precio_equipo', 'Precio puesto en Pedidos: ' || coalesce(v_alb->'cliente'->>'comercial', ''),
      coalesce(nullif(btrim(e.alias), ''), e.nombre, 'El equipo') || ' ha puesto ' || v_avisos, jsonb_build_object('pedido_id', p_pedido_id), now() + interval '7 days'
    from (select 1) uno left join public.empleados e on e.user_id = auth.uid() limit 1;
  end if;

  insert into public.pedidos_wa_nave as n (pedido_id, lineas, base, cuota, total, guardado_por)
  values (p_pedido_id, v_lineas, (v_alb->>'base')::numeric, (v_alb->>'cuota')::numeric, (v_alb->>'total')::numeric, auth.uid())
  on conflict (pedido_id) do update set lineas = excluded.lineas, base = excluded.base, cuota = excluded.cuota,
    total = excluded.total, guardado_por = excluded.guardado_por, guardado_at = now(), veces = n.veces + 1,
    holded_sync_at = null, holded_sync_ok = null, holded_sync_error = null;

  if v_doc.id is null then
    perform public.facturacion_aplicar_nave(p_pedido_id, v_alb);
    return public.facturacion_emitir_nave(p_pedido_id, v_alb);
  end if;

  if exists (select 1 from jsonb_array_elements(v_lineas) l where (l->>'sin_precio')::boolean) then
    raise exception 'pon el precio del producto nuevo' using errcode = '22023';
  end if;

  if (v_alb->>'total')::numeric > 0 and public.facturacion_documento_editable(v_doc.id) then
    v_res := v_alb || (select jsonb_object_agg(k, v_doc.documento->k)
      from unnest(array['numero', 'clase', 'cliente', 'fecha_documento', 'fecha_operacion', 'emisor']) k);
    perform set_config('ao.corrige', v_doc.id::text, true);
    perform public.facturacion_aplicar_nave(p_pedido_id, v_alb);
    update public.facturacion_documentos set documento = v_res, base = (v_alb->>'base')::numeric,
      cuota = (v_alb->>'cuota')::numeric, total = (v_alb->>'total')::numeric where id = v_doc.id;
    perform set_config('ao.corrige', '', true);
    delete from public.manager_facturas where id = 'ao-' || v_doc.id;
    perform public.facturacion_documento_a_manager(v_doc.id);
    perform public.facturacion_avisar_correccion(p_pedido_id, v_doc.numero, v_doc.total, (v_alb->>'total')::numeric);
    return v_res;
  end if;

  -- Ya cerrado, cobrado o de otro día: la diferencia sale en su propia corrección.
  if exists (select 1 from jsonb_to_recordset(v_lineas) as l(id uuid, cantidad numeric)
             where l.cantidad <> 0 and not exists (select 1 from public.facturacion_lineas_vigentes(v_doc.id) w where w.id = l.id::text)) then
    raise exception 'hay un producto que no estaba en %: ponlo en «Venta nueva» y aquí como «Falta»', v_doc.numero using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_lineas) as l(id uuid, cantidad numeric)
             join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = l.id::text where l.cantidad < 0 and l.cantidad < w.cantidad) then
    raise exception '% ya está cerrado: pon la devolución en «Venta nueva»', v_doc.numero using errcode = '22023';
  end if;
  -- Lo que se quitó del pedido y sigue en el papel cuenta como cero.
  select jsonb_agg(jsonb_build_object('id', w.id, 'cantidad', coalesce(l.cantidad, 0), 'precio', coalesce(l.precio, w.precio))) into v_cambios
  from public.facturacion_lineas_vigentes(v_doc.id) w
  left join jsonb_to_recordset(v_lineas) as l(id uuid, cantidad numeric, precio numeric) on w.id = l.id::text
  where coalesce(l.cantidad, 0) <> w.cantidad or (l.cantidad <> 0 and coalesce(l.precio, w.precio) <> w.precio);
  if v_cambios is null then return v_doc.documento; end if;
  v_res := public.facturacion_rectificar_interno(v_doc.id, v_cambios, 'Corrección del peso', null);
  perform public.facturacion_avisar_correccion(p_pedido_id, v_doc.numero, v_nave.total, v_nave.total + (v_res->>'total')::numeric);
  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.pedidos_wa_nave_linea(p_linea_id uuid, p_producto text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l public.pedidos_wa_lineas%rowtype; v_pedido public.pedidos_wa%rowtype; v_doc uuid; v_id uuid; v_nombre text := btrim(p_producto);
  v_nave public.pedidos_wa_nave%rowtype; v_quedan jsonb;
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then raise exception 'todavía se factura con Holded' using errcode = '55000'; end if;
  select p.* into v_pedido from public.pedidos_wa p where p.id = (select x.pedido_id from public.pedidos_wa_lineas x where x.id = p_linea_id) for update;
  select x.* into l from public.pedidos_wa_lineas x where x.id = p_linea_id for update;
  if l.id is null then raise exception 'el pedido acaba de cambiar: míralo otra vez' using errcode = '40001'; end if;
  if v_pedido.estado = 'cancelado' then raise exception 'el pedido está cancelado' using errcode = '55000'; end if;
  if public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(v_pedido.id) then
    raise exception 'solo se pueden tocar pedidos que se reparten hoy o mañana' using errcode = '42501';
  end if;
  select d.id into v_doc from public.facturacion_documentos d where d.pedido_wa_id = v_pedido.id;
  if v_doc is not null and not public.facturacion_documento_editable(v_doc) then
    raise exception 'este pedido ya está cerrado: ponlo como «Falta» y añade el bueno' using errcode = '55000';
  end if;

  if p_producto is null then
    -- Se quita cualquier producto; el último de un pedido del cliente no, para no dejarlo en blanco.
    if (v_doc is not null or not l.anadida_equipo)
      and not exists (select 1 from public.pedidos_wa_lineas x where x.pedido_id = l.pedido_id and x.id <> l.id) then
      raise exception 'es lo único del pedido: ponlo como «Falta»' using errcode = '22023';
    end if;
  else
    if v_nombre = '' or length(v_nombre) > 120 then raise exception 'elige un producto' using errcode = '22023'; end if;
    if lower(v_nombre) = lower(l.producto_normalizado) then return l.id; end if;
    insert into public.pedidos_wa_productos_holded (producto_normalizado, holded_product_id, holded_product_name, source)
    select lower(btrim(v.nombre)), min(v.product_id), min(v.nombre), 'manual' from public.manager_lineas v
    where v.tipo = 'VENTA' and v.product_id <> '0' and v.fecha >= current_date - 180 and lower(btrim(v.nombre)) = lower(v_nombre)
    group by lower(btrim(v.nombre))
    having count(distinct v.product_id) = 1 and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = min(v.product_id))
    on conflict (producto_normalizado) do nothing;
    -- Línea nueva en su mismo sitio: así no arrastra ni el precio ni el lote del producto equivocado. Lo que escribió el cliente se conserva.
    insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, subseccion, notas, es_gratis, metodo, anadida_equipo)
    values (l.pedido_id, l.orden, l.cantidad, l.unidad, v_nombre, l.producto_raw, l.subseccion, l.notas, l.es_gratis, 'manual', l.anadida_equipo) returning id into v_id;
  end if;

  perform set_config('ao.corrige', coalesce(v_doc::text, ''), true);
  delete from public.pedidos_wa_lineas where id = l.id;
  perform set_config('ao.corrige', '', true);
  -- Venta nueva que se queda vacía: se anula, no se deja un pedido en blanco.
  if v_doc is null and not exists (select 1 from public.pedidos_wa_lineas x where x.pedido_id = l.pedido_id) then
    update public.pedidos_wa set estado = 'cancelado' where id = l.pedido_id;
  end if;
  if p_producto is null then
    if not l.anadida_equipo and public.is_admin() is not true then
      insert into public.notificaciones (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
      select 'admin', e.id, 'linea_quitada', 'Producto quitado en Pedidos: ' || coalesce((select c.nombre from public.pedidos_wa_clientes c where c.id = v_pedido.cliente_id), ''),
        coalesce(nullif(btrim(e.alias), ''), e.nombre, 'El equipo') || ' ha quitado ' || l.producto_normalizado || ' (' || replace(trim_scale(l.cantidad)::text, '.', ',') || ' ' || replace(l.unidad, '_', ' ') || ')',
        jsonb_build_object('pedido_id', l.pedido_id), now() + interval '7 days'
      from (select 1) uno left join public.empleados e on e.user_id = auth.uid() limit 1;
    end if;
    -- Ya confirmado y sin nada más por pesar: se vuelve a guardar para que el papel y el total no lleven lo quitado.
    select * into v_nave from public.pedidos_wa_nave n where n.pedido_id = l.pedido_id;
    if v_nave.pedido_id is not null then
      select jsonb_agg(jsonb_build_object('id', x.id, 'cantidad', g.cantidad, 'precio', case when public.is_admin() then g.precio end)) into v_quedan
      from public.pedidos_wa_lineas x
      left join jsonb_to_recordset(v_nave.lineas) as g(id uuid, cantidad numeric, precio numeric) on g.id = x.id
      where x.pedido_id = l.pedido_id;
      if v_quedan is not null and not exists (select 1 from jsonb_array_elements(v_quedan) y where y->>'cantidad' is null) then
        perform public.pedidos_wa_nave_guardar(l.pedido_id, v_quedan, v_nave.veces);
      end if;
    end if;
  end if;
  return v_id;
end;
$function$;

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
          'precio', nullif(coalesce((select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
            (select w.precio from public.facturacion_lineas_vigentes(d.id) w where w.id = l.id::text and w.cantidad <> 0),
            (select (x->>'precio')::numeric from jsonb_array_elements(v.lineas) x where (x->>'id')::uuid = l.id)), 0),
          'medida', public.pedidos_wa_nave_medida(l.producto_normalizado, l.unidad), 'anadida', l.anadida_equipo,
          'unidad', l.unidad, 'notas', l.notas, 'gratis', l.es_gratis, 'subseccion', l.subseccion,
          'servido', (select (x->>'cantidad')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
          'precio_manual', (select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id)
        ) order by l.orden, l.id)
        from public.pedidos_wa_lineas l where l.pedido_id = p.id), '[]'::jsonb)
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
