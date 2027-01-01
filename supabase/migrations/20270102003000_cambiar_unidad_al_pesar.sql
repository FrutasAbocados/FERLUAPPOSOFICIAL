-- Al pesar se puede corregir cómo se cuenta una línea (kg → manojo…), no solo el producto.
-- La línea se hace de nuevo, igual que al cambiar de producto: el precio vuelve a salir para esa unidad.
-- La app publicada llama con dos parámetros y sigue valiendo: el tercero es opcional.
drop function if exists public.pedidos_wa_nave_linea(uuid, text);
create or replace function public.pedidos_wa_nave_linea(p_linea_id uuid, p_producto text DEFAULT NULL::text, p_unidad text DEFAULT NULL::text)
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
    raise exception 'este reparto ya está cerrado: lo corrige administración' using errcode = '42501';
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
    if p_unidad is not null and p_unidad not in ('kg', 'unidad', 'manojo', 'bolsa', 'bandeja', 'saco', 'caja', 'caja_pequena', 'lecho', 'carton') then
      raise exception 'elige cómo se cuenta' using errcode = '22023';
    end if;
    if lower(v_nombre) = lower(l.producto_normalizado) and coalesce(p_unidad, l.unidad) = l.unidad then return l.id; end if;
    insert into public.pedidos_wa_productos_holded (producto_normalizado, holded_product_id, holded_product_name, source)
    select lower(btrim(v.nombre)), min(v.product_id), min(v.nombre), 'manual' from public.manager_lineas v
    where v.tipo = 'VENTA' and v.product_id <> '0' and v.fecha >= current_date - 180 and lower(btrim(v.nombre)) = lower(v_nombre)
    group by lower(btrim(v.nombre))
    having count(distinct v.product_id) = 1 and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = min(v.product_id))
    on conflict (producto_normalizado) do nothing;
    -- Línea nueva en su mismo sitio: así no arrastra ni el precio ni el lote del producto equivocado. Lo que escribió el cliente se conserva.
    insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, subseccion, notas, es_gratis, metodo, anadida_equipo)
    values (l.pedido_id, l.orden, l.cantidad, coalesce(p_unidad, l.unidad), v_nombre, l.producto_raw, l.subseccion, l.notas, l.es_gratis, 'manual', l.anadida_equipo) returning id into v_id;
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
revoke all on function public.pedidos_wa_nave_linea(uuid, text, text) from public, anon;
grant execute on function public.pedidos_wa_nave_linea(uuid, text, text) to authenticated, service_role;
