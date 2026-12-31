-- Pedidos del equipo, pedido por Alex tras el ensayo del 28-dic:
-- 1) devolución en negativo dentro del pedido; 2) quitar un producto añadido por error; 3) cambiar un producto por otro;
-- 4) la casilla dice si ese producto se cobra por kilo o por unidad, no cómo se pidió.
alter table public.pedidos_wa_lineas add column if not exists anadida_equipo boolean not null default false;
comment on column public.pedidos_wa_lineas.anadida_equipo is 'La añadió el equipo en Pedidos: se puede quitar entera. Lo que pidió el cliente se marca «Falta».';
alter table public.facturacion_borrador_lineas drop constraint if exists facturacion_borrador_lineas_cantidad_check;

-- Cómo se cobra: por docenas o por kilo si lo dice su nombre en la factura o si siempre se vende con decimales.
create or replace function public.pedidos_wa_nave_medida(p_producto text, p_unidad text)
returns text language sql stable security definer set search_path to 'public' as $$
  with n as (select coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(btrim(p_producto))), p_producto) as nombre)
  select case when n.nombre ~* '\mdocenas?\M' then 'doc'
    -- Si se sabe cuántos kilos trae su saco o su caja, se cobra por kilo aunque siempre salga entero (patata 300: 25).
    when exists (select 1 from public.pedidos_wa_pesos w where w.unidad <> 'kg' and w.producto_key = regexp_replace(lower(btrim(n.nombre)), '\s+', ' ', 'g')) then 'kg'
    when n.nombre ~* 'vitacress' then 'kg' -- Luis, 28-dic
    when p_unidad = 'kg' or (n.nombre ~* '\mkg\M' and n.nombre !~* '\d\s*kg') or coalesce((
      select count(*) filter (where v.units <> trunc(v.units)) * 2 >= count(*)
      from (select m.units from public.manager_lineas m where m.tipo = 'VENTA' and lower(trim(m.nombre)) = lower(trim(n.nombre)) and m.units > 0 order by m.fecha desc limit 10) v
      having count(*) > 0), false) then 'kg' else 'ud' end
  from n
$$;
revoke all on function public.pedidos_wa_nave_medida(text, text) from public, anon, authenticated;
-- Lo pedido por piezas solo sale puesto si se cobra por piezas: la misma regla que enseña la casilla.
create or replace function public.pedidos_wa_nave_sugerida(p_producto text, p_unidad text, p_cantidad numeric)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select case
    when p_unidad in ('kg', 'manojo', 'bandeja') then p_cantidad
    -- Saco de peso fijo conocido.
    when p_unidad = 'saco' then p_cantidad * (select w.equivale from public.pedidos_wa_pesos w
      where w.unidad = 'saco' and w.producto_key = regexp_replace(lower(btrim(coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h
        where h.producto_normalizado = lower(btrim(p_producto))), p_producto))), '\s+', ' ', 'g'))
    when p_unidad = 'unidad' and public.pedidos_wa_nave_medida(p_producto, p_unidad) = 'ud' then p_cantidad
  end
$$;
revoke all on function public.pedidos_wa_nave_sugerida(text, text, numeric) from public, anon, authenticated;
-- Patata 300: 17 de 18 ventas en seis meses son sacos de 25 kg a precio por kilo. «300» a secas es la misma.
insert into public.pedidos_wa_pesos (producto_key, unidad, equivale, origen) values ('patata n3 clasificada', 'saco', 25, 'ventas') on conflict (producto_key, unidad) do nothing;
insert into public.pedidos_wa_productos_holded (producto_normalizado, holded_product_id, holded_product_name, source)
select '300', h.holded_product_id, h.holded_product_name, 'manual' from public.pedidos_wa_productos_holded h where h.producto_normalizado = 'patata 300' on conflict (producto_normalizado) do nothing;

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
        or (x.cantidad is not null and (abs(x.cantidad) > 9999999 or scale(x.cantidad) > 3))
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
    where v.cantidad <> 0 and v.base <> 0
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

CREATE OR REPLACE FUNCTION public.facturacion_aplicar_nave(p_pedido_id uuid, p_albaran jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_borrador uuid;
  v_estado text;
  v_ficha text;
  v_total integer;
  v_pendientes integer;
  v_motivos text[] := array[]::text[];
begin
  select b.id into v_borrador from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id;
  if v_borrador is null then
    -- Con el interruptor apagado no se crean borradores.
    if not coalesce((select lower(s.value) = 'true' from public.app_settings s
                     where s.key = 'facturacion_shadow_borradores_enabled'), false) then
      return;
    end if;
    v_borrador := public.facturacion_crear_borrador_desde_pedido_internal(p_pedido_id);
    if v_borrador is null then return; end if;
  end if;

  select b.estado, fc.estado_validacion into v_estado, v_ficha
  from public.facturacion_borradores b
  join public.facturacion_clientes fc on fc.id = b.cliente_id
  where b.id = v_borrador
  for update of b;
  if v_estado in ('emitting', 'cancelled') then
    raise exception 'el borrador está en estado % y no admite cambios', v_estado;
  end if;

  with alb as (
    select x.id, x.cantidad, x.iva_pct,
      case when x.gratis then 0
           when x.sin_precio and x.cantidad <> 0 then null
           else x.precio end as precio,
      x.gratis
    from jsonb_to_recordset(p_albaran->'lineas') as x(
      id uuid, cantidad numeric, precio numeric, iva_pct numeric, gratis boolean, sin_precio boolean)
  )
  update public.facturacion_borrador_lineas l
  set cantidad = a.cantidad,
      iva_pct = a.iva_pct,
      precio_unitario = a.precio,
      precio_estado = case when a.precio is null then 'pendiente'
                           when a.gratis then 'gratis'
                           when l.precio_unitario = a.precio and l.precio_estado <> 'gratis' then l.precio_estado
                           else 'resuelto' end,
      precio_fuente = case when a.precio is null then null
                           when a.gratis then 'gratis'
                           when l.precio_unitario = a.precio and l.precio_estado <> 'gratis' then l.precio_fuente end,
      precio_fecha = case when l.precio_unitario = a.precio then l.precio_fecha end
  from alb a
  where l.borrador_id = v_borrador and l.pedido_wa_linea_id = a.id
    and (l.cantidad, l.iva_pct, l.precio_unitario) is distinct from (a.cantidad, a.iva_pct, a.precio);

  -- Productos añadidos al pedido después de crear el borrador.
  insert into public.facturacion_borrador_lineas (
    borrador_id, pedido_wa_linea_id, orden, producto_referencia, producto_origen, descripcion,
    cantidad, unidad, precio_unitario, precio_estado, precio_fuente, iva_pct, trazabilidad)
  select v_borrador, x.id,
    (select coalesce(max(o.orden), 0) from public.facturacion_borrador_lineas o where o.borrador_id = v_borrador)
      + row_number() over (order by x.ord),
    x.holded_product_id,
    case when x.holded_product_id is null then 'sin_vincular' else 'holded_legacy' end,
    x.producto, x.cantidad, x.unidad,
    case when x.gratis then 0 when x.sin_precio and x.cantidad <> 0 then null else x.precio end,
    case when x.gratis then 'gratis' when x.sin_precio and x.cantidad <> 0 then 'pendiente' else 'resuelto' end,
    case when x.gratis then 'gratis' end,
    x.iva_pct, x.lote
  from (
    select (e.v->>'id')::uuid as id, e.ord, e.v->>'holded_product_id' as holded_product_id,
      e.v->>'producto' as producto, (e.v->>'cantidad')::numeric as cantidad, e.v->>'unidad' as unidad,
      (e.v->>'precio')::numeric as precio, (e.v->>'iva_pct')::numeric as iva_pct,
      (e.v->>'gratis')::boolean as gratis, (e.v->>'sin_precio')::boolean as sin_precio, e.v->>'lote' as lote
    from jsonb_array_elements(p_albaran->'lineas') with ordinality as e(v, ord)
  ) x
  where not exists (select 1 from public.facturacion_borrador_lineas l
                    where l.borrador_id = v_borrador and l.pedido_wa_linea_id = x.id);

  -- Productos quitados del pedido (la línea del pedido ya no existe).
  update public.facturacion_borrador_lineas l
  set cantidad = 0,
      precio_unitario = coalesce(l.precio_unitario, 0),
      precio_estado = case when l.precio_estado = 'pendiente' then 'resuelto' else l.precio_estado end
  where l.borrador_id = v_borrador and l.pedido_wa_linea_id is null
    and l.producto_origen <> 'manual' and l.cantidad <> 0;

  select count(*), count(*) filter (where l.precio_estado = 'pendiente')
  into v_total, v_pendientes
  from public.facturacion_borrador_lineas l where l.borrador_id = v_borrador;
  if v_ficha <> 'validado' then v_motivos := array_append(v_motivos, 'Ficha fiscal ' || v_ficha); end if;
  if v_total = 0 then v_motivos := array_append(v_motivos, 'Borrador sin lineas');
  elsif v_pendientes > 0 then v_motivos := array_append(v_motivos, v_pendientes || ' linea(s) sin precio'); end if;

  update public.facturacion_borradores b
  set estado = case when cardinality(v_motivos) = 0 then 'ready' else 'blocked' end,
      motivo_bloqueo = nullif(array_to_string(v_motivos, ' · '), '')
  where b.id = v_borrador;
exception when others then
  insert into public.facturacion_borrador_generacion_log (pedido_wa_id, borrador_id, resultado, detalle, actor_id)
  values (p_pedido_id, (select b.id from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id),
          'error', left('Nave: ' || sqlstate || ': ' || sqlerrm, 1000), auth.uid());
end;
$function$;

CREATE OR REPLACE FUNCTION public.facturacion_emitir_nave(p_pedido_id uuid, p_albaran jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_b public.facturacion_borradores%rowtype;
  v_c public.facturacion_clientes%rowtype;
  v_motivo text;
  v_total numeric;
  v_clase text;
  v_numero text;
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_cliente jsonb;
  v_doc jsonb;
  v_id uuid;
begin
  if not public.facturacion_emision_propia_activa() then
    return p_albaran;
  end if;

  -- El Abuelo (DRIVE) y los clientes sin factura van aparte: se pesan, pero no llevan número.
  if exists (select 1 from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
             where p.id = p_pedido_id and c.tipo_factura in ('DRIVE', 'NINGUNA')) or exists (select 1 from public.pedidos_wa_sin_factura s where s.pedido_id = p_pedido_id) then
    return p_albaran;
  end if;

  select * into v_b from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id for update;
  if v_b.id is not null then
    select * into v_c from public.facturacion_clientes c where c.id = v_b.cliente_id;
    select coalesce(sum(l.total_provisional), 0) into v_total
    from public.facturacion_borrador_lineas l where l.borrador_id = v_b.id;
  end if;

  v_motivo := case
    when v_b.id is null then 'el pedido no tiene borrador'
    -- Nunca dos facturas de la misma venta.
    when p_albaran->>'holded_id' is not null then 'el pedido ya tiene documento en Holded'
    when v_b.estado <> 'ready' and not (v_b.tipo_documento_previsto = 'albaran' and v_b.estado = 'blocked' and v_b.motivo_bloqueo ~ '^Ficha fiscal [a-z_]+$') then coalesce(v_b.motivo_bloqueo, 'el borrador no está listo')
    when v_total <> (p_albaran->>'total')::numeric then 'el borrador no cuadra con lo pesado'
    when v_total < 0 then 'devuelve más de lo que se lleva, va en una rectificativa'
    when v_total = 0 then 'no hay nada que cobrar'
    -- Sin contacto no llegaría a Cobros ni al cierre.
    when not exists (select 1 from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
                     join public.manager_contactos m on m.id = c.holded_contact_id where p.id = p_pedido_id) then 'el cliente no está vinculado a su contacto'
  end;
  if v_motivo is not null then
    return p_albaran || jsonb_build_object('emision_pendiente', v_motivo);
  end if;

  v_clase := v_b.tipo_documento_previsto;
  -- El update bloquea la serie: números seguidos, sin huecos ni repetidos.
  update public.facturacion_series s set siguiente = s.siguiente + 1
  where s.clase = v_clase
  returning s.prefijo || lpad((s.siguiente - 1)::text, 5, '0') into strict v_numero;

  v_cliente := jsonb_build_object('nombre', v_c.nombre_fiscal, 'comercial', coalesce(v_c.nombre_comercial, v_c.nombre_fiscal),
    'nif', v_c.numero_identificacion, 'direccion', v_c.direccion, 'cp', v_c.codigo_postal,
    'poblacion', v_c.poblacion, 'provincia', v_c.provincia);
  v_doc := p_albaran || jsonb_build_object('numero', v_numero, 'clase', v_clase, 'cliente', v_cliente,
    'fecha_documento', v_hoy, 'fecha_operacion', v_b.fecha_operacion, 'emisor', public.facturacion_emisor());

  insert into public.facturacion_documentos (clase, numero, pedido_wa_id, borrador_id, fecha_expedicion,
    fecha_operacion, emisor, cliente, documento, base, cuota, total, emitido_por)
  values (v_clase, v_numero, p_pedido_id, v_b.id, v_hoy, v_b.fecha_operacion,
    public.facturacion_emisor(), v_cliente, v_doc,
    (p_albaran->>'base')::numeric, (p_albaran->>'cuota')::numeric, v_total, auth.uid())
  returning id into v_id;
  perform public.facturacion_documento_a_manager(v_id);
  return v_doc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.facturacion_rectificar_interno(p_documento_id uuid, p_lineas jsonb, p_motivo text, p_descuento jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  d public.facturacion_documentos%rowtype;
  v_lineas jsonb; v_correcciones jsonb; v_factura text; v_res jsonb; v_desc numeric; v_queda numeric;
begin
  
  if not public.facturacion_emision_propia_activa() then raise exception 'la facturación propia está apagada' using errcode = '55000'; end if;
  -- El bloqueo evita dos correcciones a la vez sobre el mismo documento.
  select * into d from public.facturacion_documentos where id = p_documento_id for update;
  if d.id is null then raise exception 'documento no encontrado' using errcode = 'P0002'; end if;
  if d.corrige_id is not null then raise exception 'corrige el documento original, no la corrección' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'escribe el motivo' using errcode = '22023'; end if;
  if d.clase = 'albaran' then
    select f.numero into v_factura from public.facturacion_mensual_albaranes a join public.facturacion_documentos f on f.id = a.factura_id where a.albaran_id = d.id;
    if v_factura is not null then raise exception 'este albarán ya está en la factura %: corrige la factura', v_factura using errcode = '55000'; end if;
  end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text, cantidad numeric, precio numeric)
             where x.cantidad is null or x.precio is null
                -- Solo sigue en negativo lo que ya salió como devolución.
                or (x.cantidad < 0 and not exists (select 1 from public.facturacion_lineas_vigentes(d.id) v where v.id = x.id and v.cantidad < 0)) or x.precio < 0 or scale(x.cantidad) > 3 or scale(x.precio) > 6
                or not exists (select 1 from public.facturacion_lineas_vigentes(d.id) v where v.id = x.id))
     or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text)) then
    raise exception 'cantidad o precio no válido' using errcode = '22023';
  end if;

  with cambio as (
    select v.orden, v.linea, v.cantidad as c0, v.precio as p0, x.cantidad as c1, x.precio as p1, x.id,
      round(v.cantidad * v.precio, 2) as b0, round(x.cantidad * x.precio, 2) as b1, (v.linea->>'iva_pct')::numeric as iva
    from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text, cantidad numeric, precio numeric)
    join public.facturacion_lineas_vigentes(d.id) v on v.id = x.id
    where x.cantidad <> v.cantidad or x.precio <> v.precio
  ), sale as (
    -- Solo cambia la cantidad: una línea con la diferencia. Cambia el precio: se quita la antigua y se pone la buena.
    select orden, 1 as n, linea, c1 - c0 as cantidad, p0 as precio, b1 - b0 as base,
      round(b1 * iva / 100, 2) - round(b0 * iva / 100, 2) as cuota from cambio where p1 = p0
    union all select orden, 1, linea, -c0, p0, -b0, -round(b0 * iva / 100, 2) from cambio where p1 <> p0 and c0 <> 0
    union all select orden, 2, linea, c1, p1, b1, round(b1 * iva / 100, 2) from cambio where p1 <> p0 and c1 <> 0
  )
  select (select jsonb_agg(jsonb_build_object('id', c.id, 'cantidad', c.c1, 'precio', c.p1)) from cambio c),
    (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', 'l' || lpad(s.k::text, 5, '0'), 'producto', s.linea->>'producto', 'unidad', s.linea->>'unidad',
        'holded_product_id', s.linea->>'holded_product_id', 'lote', s.linea->>'lote', 'albaran', s.linea->>'albaran', 'albaran_fecha', s.linea->>'albaran_fecha',
        'cantidad', s.cantidad, 'precio', s.precio, 'iva_pct', (s.linea->>'iva_pct')::numeric, 'base', s.base, 'cuota', s.cuota)) order by s.k)
      from (select y.*, row_number() over (order by y.orden, y.n) as k from sale y) s)
    into v_correcciones, v_lineas;

  if p_descuento is not null then
    v_desc := round((p_descuento->>'base')::numeric, 2);
    -- No se puede descontar más de lo que queda facturado con ese IVA.
    select coalesce(sum((i->>'base')::numeric), 0) into v_queda
    from public.facturacion_documentos x cross join lateral jsonb_array_elements(x.documento->'iva') i
    where (x.id = d.id or x.corrige_id = d.id) and (i->>'iva_pct')::numeric = (p_descuento->>'iva_pct')::numeric;
    v_queda := v_queda + coalesce((select sum((l->>'base')::numeric) from jsonb_array_elements(v_lineas) l where (l->>'iva_pct')::numeric = (p_descuento->>'iva_pct')::numeric), 0);
    if v_desc is null or v_desc <= 0 or v_desc > v_queda or btrim(coalesce(p_descuento->>'concepto', '')) = '' then
      raise exception 'descuento no válido: con ese IVA quedan % € sin IVA', v_queda using errcode = '22023';
    end if;
    v_lineas := coalesce(v_lineas, '[]') || jsonb_build_array(jsonb_build_object('id', 'l99999', 'producto', btrim(p_descuento->>'concepto'), 'unidad', 'ud',
      'cantidad', -1, 'precio', v_desc, 'iva_pct', (p_descuento->>'iva_pct')::numeric, 'base', -v_desc,
      'cuota', -round(v_desc * (p_descuento->>'iva_pct')::numeric / 100, 2)));
  end if;
  if v_lineas is null then raise exception 'no has cambiado nada' using errcode = '22023'; end if;
  -- Entre el documento y todas sus correcciones nunca se devuelve más de lo que se facturó.
  if (select sum(x.base) from public.facturacion_documentos x where x.id = d.id or x.corrige_id = d.id)
     + (select sum((l->>'base')::numeric) from jsonb_array_elements(v_lineas) l) < 0 then
    raise exception 'no se puede devolver más de lo que se facturó en %', d.numero using errcode = '22023';
  end if;

  v_res := public.facturacion_emitir_derivado(case d.clase when 'albaran' then 'albaran' else 'rectificativa' end, d.fecha_operacion, d.cliente, v_lineas,
    d.id, btrim(p_motivo), jsonb_build_object('corrige', jsonb_build_object('numero', d.numero, 'fecha', d.fecha_expedicion), 'correcciones', coalesce(v_correcciones, '[]')));
  perform public.facturacion_propia_recalcular_cobro(d.numero);
  perform public.facturacion_propia_recalcular_cobro(v_res->>'numero');
  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.facturacion_guardar_lineas(p_borrador_id uuid, p_lineas jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_estado text;
  v_esperadas integer;
  v_actualizadas integer;
begin
  if not public.is_admin() and auth.role() <> 'service_role' then
    raise exception 'Solo administracion puede editar borradores' using errcode = '42501';
  end if;

  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' then
    raise exception 'Las lineas deben enviarse como una lista' using errcode = '22023';
  end if;

  v_esperadas := jsonb_array_length(p_lineas);
  if v_esperadas = 0 then
    raise exception 'No hay lineas para guardar' using errcode = '22023';
  end if;

  select b.estado
  into v_estado
  from public.facturacion_borradores b
  where b.id = p_borrador_id
  for update;

  if not found then
    raise exception 'Borrador no encontrado' using errcode = 'P0002';
  end if;

  if v_estado in ('emitting', 'cancelled') then
    raise exception 'El borrador ya no admite cambios' using errcode = '55000';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lineas) as x(
      id uuid,
      descripcion text,
      cantidad numeric,
      unidad text,
      precio_unitario numeric,
      descuento_pct numeric,
      iva_pct numeric,
      recargo_equivalencia_pct numeric
    )
    where x.id is null
      or btrim(coalesce(x.descripcion, '')) = ''
      or x.cantidad is null or x.cantidad < -9999999
      or btrim(coalesce(x.unidad, '')) = ''
      or x.precio_unitario < 0
      or x.descuento_pct is null or x.descuento_pct < 0 or x.descuento_pct > 100
      or x.iva_pct is null or x.iva_pct < 0 or x.iva_pct > 100
      or x.recargo_equivalencia_pct is null
      or x.recargo_equivalencia_pct < 0 or x.recargo_equivalencia_pct > 100
  ) then
    raise exception 'Hay lineas con datos invalidos' using errcode = '22023';
  end if;

  if (
    select count(distinct x.id)
    from jsonb_to_recordset(p_lineas) as x(id uuid)
  ) <> v_esperadas then
    raise exception 'Hay lineas repetidas o sin identificador' using errcode = '22023';
  end if;

  with cambios as (
    select *
    from jsonb_to_recordset(p_lineas) as x(
      id uuid,
      descripcion text,
      cantidad numeric,
      unidad text,
      precio_unitario numeric,
      descuento_pct numeric,
      iva_pct numeric,
      recargo_equivalencia_pct numeric
    )
  ), actualizadas as (
    update public.facturacion_borrador_lineas l
    set descripcion = btrim(c.descripcion),
        cantidad = c.cantidad,
        unidad = btrim(c.unidad),
        precio_unitario = c.precio_unitario,
        precio_estado = case when c.precio_unitario is null then 'pendiente' else 'manual' end,
        precio_fuente = case when c.precio_unitario is null then null else 'manual' end,
        precio_fecha = case
          when c.precio_unitario is null then null
          else (now() at time zone 'Europe/Madrid')::date
        end,
        descuento_pct = c.descuento_pct,
        iva_pct = c.iva_pct,
        recargo_equivalencia_pct = c.recargo_equivalencia_pct
    from cambios c
    where l.id = c.id
      and l.borrador_id = p_borrador_id
    returning l.id
  )
  select count(*) into v_actualizadas from actualizadas;

  if v_actualizadas <> v_esperadas then
    raise exception 'Alguna linea no pertenece al borrador' using errcode = '22023';
  end if;

  return public.facturacion_recalcular_borrador_estado(p_borrador_id);
end;
$function$;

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

  -- Quien prepara solo pone precio donde no lo hay, o donde lo puso el equipo.
  if not v_admin and exists (select 1 from jsonb_to_recordset(p_lineas) as x(precio numeric) where x.precio is not null) then
    v_libres := public.pedidos_wa_albaran_valorado_interno(p_pedido_id,
      (select jsonb_agg(jsonb_build_object('id', x.id, 'cantidad', x.cantidad)) from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric)))->'lineas';
  end if;
  select jsonb_agg(jsonb_build_object('id', y.id, 'cantidad', y.cantidad,
      'precio', coalesce(case when v_admin or y.libre then y.nuevo end, y.previo, y.emitido),
      'equipo', y.libre and coalesce(y.nuevo, y.previo) is not null))
    into v_lineas
  from (
    select x.id, x.cantidad, x.precio as nuevo,
      -- Administración que vacía el precio vuelve al automático, salvo que ya esté emitido.
      case when not v_admin then g.precio end as previo, w.precio as emitido,
      not v_admin and (coalesce(g.equipo, false) or (g.precio is null and coalesce(s.sin_precio, false))) as libre
    from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric)
    left join jsonb_to_recordset(coalesce(v_nave.lineas, '[]')) as g(id uuid, precio numeric, equipo boolean) on g.id = x.id
    left join jsonb_to_recordset(v_libres) as s(id uuid, sin_precio boolean) on s.id = x.id
    left join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = x.id::text and w.cantidad <> 0
  ) y;

  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);
  select jsonb_agg(l || jsonb_build_object('sin_precio', coalesce(a.sin_precio, false) and (l->>'cantidad')::numeric <> 0)) into v_lineas
  from jsonb_array_elements(v_lineas) l
  left join jsonb_to_recordset(v_alb->'lineas') as a(id uuid, sin_precio boolean) on a.id = (l->>'id')::uuid;

  select string_agg(format('%s a %s €', a.producto, replace(a.precio::text, '.', ',')), ' · ') into v_avisos
  from jsonb_to_recordset(v_lineas) as l(id uuid, precio numeric, equipo boolean)
  join jsonb_to_recordset(v_alb->'lineas') as a(id uuid, producto text, precio numeric) on a.id = l.id
  left join jsonb_to_recordset(coalesce(v_nave.lineas, '[]')) as g(id uuid, precio numeric) on g.id = l.id
  where l.equipo and g.precio is distinct from l.precio;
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
  select jsonb_agg(jsonb_build_object('id', w.id, 'cantidad', l.cantidad, 'precio', coalesce(l.precio, w.precio))) into v_cambios
  from jsonb_to_recordset(v_lineas) as l(id uuid, cantidad numeric, precio numeric)
  join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = l.id::text
  where l.cantidad <> w.cantidad or (l.cantidad <> 0 and coalesce(l.precio, w.precio) <> w.precio);
  if v_cambios is null then return v_doc.documento; end if;
  v_res := public.facturacion_rectificar_interno(v_doc.id, v_cambios, 'Corrección del peso', null);
  perform public.facturacion_avisar_correccion(p_pedido_id, v_doc.numero, v_nave.total, v_nave.total + (v_res->>'total')::numeric);
  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.pedidos_wa_nave_anadir(p_pedido_id uuid, p_cliente_id uuid, p_fecha_reparto date, p_lineas jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid := p_pedido_id;
  v_estado text;
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_orden integer;
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then
    raise exception 'todavía se factura con Holded' using errcode = '55000';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) not between 1 and 60
    or exists (select 1 from jsonb_to_recordset(p_lineas) as x(producto text, cantidad numeric, unidad text)
               where btrim(coalesce(x.producto, '')) = '' or length(x.producto) > 120 or x.unidad is null
                 or x.cantidad is null or x.cantidad <= 0 or x.cantidad > 9999999 or scale(x.cantidad) > 3) then
    raise exception 'indica producto, cantidad y unidad' using errcode = '22023';
  end if;

  if v_id is null then
    if p_fecha_reparto is null or (public.is_admin() is not true and p_fecha_reparto not between v_hoy - 1 and v_hoy + 1) then
      raise exception 'solo se pueden añadir ventas de ayer, hoy o mañana' using errcode = '42501';
    end if;
    if not exists (select 1 from public.pedidos_wa_clientes c where c.id = p_cliente_id and c.activo) then
      raise exception 'elige un cliente' using errcode = '22023';
    end if;
    insert into public.pedidos_wa (cliente_id, fecha, texto_original, estado, created_by)
    values (p_cliente_id, p_fecha_reparto - 1, 'Venta añadida en Pedidos', 'confirmado', auth.uid())
    returning id into v_id;
  else
    select p.estado into v_estado from public.pedidos_wa p where p.id = v_id for update;
    if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
    if v_estado = 'cancelado' then raise exception 'el pedido está cancelado' using errcode = '55000'; end if;
    if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = v_id) then
      if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = v_id and not public.facturacion_documento_editable(d.id)) then
        return public.pedidos_wa_nave_anadir(null, (select p.cliente_id from public.pedidos_wa p where p.id = v_id), (select p.fecha + 1 from public.pedidos_wa p where p.id = v_id), p_lineas);
      end if;
    end if;
    if public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(v_id) then
      raise exception 'solo se pueden tocar pedidos que se reparten hoy o mañana' using errcode = '42501';
    end if;
  end if;

  -- Producto que solo existía en factura: se enlaza para que salga con su precio de siempre.
  -- Lo puede disparar el equipo, así que solo vale lo del catálogo: mismo nombre, vendido hace poco,
  -- un único producto posible y aún sin enlazar. Un enlace existente nunca se cambia.
  insert into public.pedidos_wa_productos_holded (producto_normalizado, holded_product_id, holded_product_name, source)
  select lower(btrim(v.nombre)), min(v.product_id), min(v.nombre), 'manual'
  from public.manager_lineas v
  where v.tipo = 'VENTA' and v.product_id <> '0' and v.fecha >= current_date - 180
    and lower(btrim(v.nombre)) in (select lower(btrim(x.producto)) from jsonb_to_recordset(p_lineas) as x(producto text))
  group by lower(btrim(v.nombre))
  having count(distinct v.product_id) = 1
    and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = min(v.product_id))
  on conflict (producto_normalizado) do nothing;

  select coalesce(max(l.orden), 0) into v_orden from public.pedidos_wa_lineas l where l.pedido_id = v_id;
  insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, metodo, anadida_equipo)
  select v_id, v_orden + e.n, (e.v->>'cantidad')::numeric, e.v->>'unidad', btrim(e.v->>'producto'), btrim(e.v->>'producto'), 'manual', true
  from jsonb_array_elements(p_lineas) with ordinality as e(v, n);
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
      'cliente', c.nombre,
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
    left join lateral (
      select s.faltas_sugeridas from public.pedidos_wa_faltas_sugeridas(p_fecha_reparto - 1) s
      where v_inventario and s.pedido_id = p.id
    ) f on true
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pedidos_wa_nave_catalogo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre) order by c.nombre)
      from public.pedidos_wa_clientes c where c.activo), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'unidad', x.unidad) order by x.nombre) from (
      -- Lo que se pide, con su unidad más habitual, y lo que solo se ha vendido en factura.
      select min(l.producto_normalizado) as nombre, mode() within group (order by l.unidad) as unidad
      from public.pedidos_wa_lineas l
      join public.pedidos_wa p on p.id = l.pedido_id
      join public.pedidos_wa_productos_holded h on h.producto_normalizado = lower(l.producto_normalizado)
      where p.fecha >= current_date - 180 group by lower(l.producto_normalizado)
      union all
      select min(v.nombre), case when min(v.nombre) ~* '\mkg\M' and min(v.nombre) !~* '\d\s*kg' then 'kg' else 'unidad' end
      from public.manager_lineas v
      where v.tipo = 'VENTA' and v.fecha >= current_date - 180 and btrim(v.nombre) <> ''
        and not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = v.product_id or h.producto_normalizado = lower(btrim(v.nombre)))
      group by lower(btrim(v.nombre))
      -- Escrito a mano en la factura, sin ficha (tomate azul, jengibre): cuenta si se vende de verdad.
      having bool_or(v.product_id <> '0') or count(*) >= 3
    ) x), '[]'::jsonb));
end;
$function$;

-- Cambiar un producto por otro (p_producto) o quitar uno añadido por error (null). Devuelve la línea nueva, o null si se quitó.
create or replace function public.pedidos_wa_nave_linea(p_linea_id uuid, p_producto text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  l public.pedidos_wa_lineas%rowtype; v_pedido public.pedidos_wa%rowtype; v_doc uuid; v_id uuid; v_nombre text := btrim(p_producto);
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
    if not l.anadida_equipo then raise exception 'lo pidió el cliente: ponlo como «Falta»' using errcode = '22023'; end if;
    if exists (select 1 from public.facturacion_lineas_vigentes(v_doc) w where w.id = l.id::text) then
      raise exception 'ya está en el papel: ponlo como «Falta»' using errcode = '55000';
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
  return v_id;
end;
$$;
revoke all on function public.pedidos_wa_nave_linea(uuid, text) from public, anon;
grant execute on function public.pedidos_wa_nave_linea(uuid, text) to authenticated, service_role;
