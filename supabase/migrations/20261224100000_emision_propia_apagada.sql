-- Emisión propia al confirmar el pedido en la app del equipo: asigna número,
-- congela el documento y lo devuelve para imprimir. NACE APAGADA:
-- app_settings.facturacion_emision_propia_enabled = 'true' la enciende.
-- Encendida, los pedidos dejan de enviarse a Holded. Apagada, el equipo no ve la pantalla Pedidos.

create table public.facturacion_series (
  clase text primary key check (clase in ('factura', 'albaran')),
  prefijo text not null unique check (btrim(prefijo) <> ''),
  siguiente integer not null default 1 check (siguiente > 0)
);
alter table public.facturacion_series enable row level security;
revoke all on public.facturacion_series from anon, authenticated;
grant select on public.facturacion_series to authenticated;
create policy "facturacion_series: admin read" on public.facturacion_series
  for select to authenticated using ((select public.is_admin()));
-- Series elegidas por Luis (25-12-2026).
insert into public.facturacion_series (clase, prefijo) values ('factura', 'F2027-'), ('albaran', 'A2027-');

create table public.facturacion_documentos (
  id uuid primary key default gen_random_uuid(),
  clase text not null references public.facturacion_series(clase),
  numero text not null unique,
  pedido_wa_id uuid not null unique references public.pedidos_wa(id) on delete restrict,
  borrador_id uuid not null unique references public.facturacion_borradores(id) on delete restrict,
  fecha_expedicion date not null,
  fecha_operacion date not null,
  emisor jsonb not null,
  cliente jsonb not null,
  documento jsonb not null,
  base numeric(12,2) not null,
  cuota numeric(12,2) not null,
  total numeric(12,2) not null,
  emitido_por uuid not null references auth.users(id),
  emitido_at timestamptz not null default now()
);
create index facturacion_documentos_emitido_por_idx on public.facturacion_documentos (emitido_por);
alter table public.facturacion_documentos enable row level security;
revoke all on public.facturacion_documentos from anon, authenticated;
grant select on public.facturacion_documentos to authenticated;
create policy "facturacion_documentos: admin read" on public.facturacion_documentos
  for select to authenticated using ((select public.is_admin()));

create or replace function public.facturacion_documentos_inmutable()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Un documento emitido no se modifica ni se borra' using errcode = '55000';
end;
$$;
revoke all on function public.facturacion_documentos_inmutable() from public, anon, authenticated;
create trigger facturacion_documentos_inmutable before update or delete on public.facturacion_documentos
  for each row execute function public.facturacion_documentos_inmutable();
create trigger facturacion_documentos_no_truncate before truncate on public.facturacion_documentos
  for each statement execute function public.facturacion_documentos_inmutable();

-- El único interruptor: o factura AbocadosOS o factura Holded, nunca los dos.
create or replace function public.facturacion_emision_propia_activa()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select lower(s.value) = 'true' from public.app_settings s
                   where s.key = 'facturacion_emision_propia_enabled'), false)
$$;
revoke all on function public.facturacion_emision_propia_activa() from public, anon;
grant execute on function public.facturacion_emision_propia_activa() to authenticated, service_role;

-- Quien factura. Queda copiado en cada documento: si cambia el domicilio, los ya emitidos no cambian.
create or replace function public.facturacion_emisor()
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object('nombre', 'FERLU PROJECT S.L.', 'nif', 'B22560510',
    'direccion', 'Camino de Coín, 29, planta 1, puerta A', 'cp', '29640', 'poblacion', 'Fuengirola', 'provincia', 'Málaga')
$$;
revoke all on function public.facturacion_emisor() from public, anon, authenticated;

-- La factura propia entra en las mismas tablas que leen Manager, Cobros y el histórico de precios.
create or replace function public.facturacion_documento_a_manager(p_documento_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.facturacion_documentos%rowtype;
  v_contacto text;
  v_subtipo text;
begin
  select * into strict d from public.facturacion_documentos where id = p_documento_id;
  v_subtipo := case d.clase when 'factura' then 'invoice' else 'waybill' end;
  select mc.id into v_contacto
  from public.pedidos_wa p
  join public.pedidos_wa_clientes c on c.id = p.cliente_id
  join public.manager_contactos mc on mc.id = c.holded_contact_id
  where p.id = d.pedido_wa_id;

  insert into public.manager_facturas (id, tipo, subtipo, doc_number, contact_id, contact_name, fecha, fecha_vencimiento,
    descripcion, subtotal, impuestos, descuento, total, status, payments_total, payments_pending, payments_refunds, currency, raw)
  values ('ao-' || d.id, 'VENTA', v_subtipo, d.numero, v_contacto, d.cliente->>'nombre', d.fecha_expedicion,
    case when d.clase = 'factura' then d.fecha_expedicion end, 'AbocadosOS', d.base, d.cuota, 0, d.total, 0,
    case when d.clase = 'factura' then 0 end, case when d.clase = 'factura' then d.total end,
    case when d.clase = 'factura' then 0 end, 'eur', jsonb_build_object('origen', 'abocadosos', 'documento_id', d.id));

  insert into public.manager_lineas (id, factura_id, tipo, subtipo, fecha, contact_id, nombre, nombre_raw, descripcion,
    product_id, units, price, tax_rate, discount, subtotal)
  select l->>'id', 'ao-' || d.id, 'VENTA', v_subtipo, d.fecha_expedicion, v_contacto, l->>'producto', l->>'producto',
    l->>'lote', l->>'holded_product_id', (l->>'cantidad')::numeric, (l->>'precio')::numeric,
    (l->>'iva_pct')::numeric, 0, (l->>'base')::numeric
  from jsonb_array_elements(d.documento->'lineas') l
  where (l->>'cantidad')::numeric > 0;
end;
$$;
revoke all on function public.facturacion_documento_a_manager(uuid) from public, anon, authenticated;

-- Si no se puede emitir, devuelve el motivo: el peso queda guardado y administración lo resuelve.
create or replace function public.facturacion_emitir_nave(p_pedido_id uuid, p_albaran jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
             where p.id = p_pedido_id and c.tipo_factura in ('DRIVE', 'NINGUNA')) then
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
    when v_b.estado <> 'ready' then coalesce(v_b.motivo_bloqueo, 'el borrador no está listo')
    when v_total <> (p_albaran->>'total')::numeric then 'el borrador no cuadra con lo pesado'
    when v_total <= 0 then 'no hay nada que cobrar'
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
$$;
revoke all on function public.facturacion_emitir_nave(uuid, jsonb) from public, anon, authenticated;

-- El borrador de un documento emitido ya no se toca desde ninguna pantalla.
create or replace function public.facturacion_bloquear_linea_emitida()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.facturacion_documentos d
             where d.borrador_id = case when tg_op = 'DELETE' then old.borrador_id else new.borrador_id end) then
    raise exception 'El documento ya está emitido' using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.facturacion_bloquear_linea_emitida() from public, anon, authenticated;
create trigger facturacion_borrador_lineas_01_guard_emitida
  before insert or update of cantidad, precio_unitario, iva_pct, descuento_pct, recargo_equivalencia_pct, descripcion, unidad or delete
  on public.facturacion_borrador_lineas
  for each row execute function public.facturacion_bloquear_linea_emitida();

create or replace function public.pedidos_wa_nave_guardar(p_pedido_id uuid, p_lineas jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v_admin boolean := public.is_admin() is true;
  v_estado text;
  v_previas jsonb;
  v_lineas jsonb;
  v_alb jsonb;
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  select p.estado into v_estado from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  if v_estado = 'cancelado' then raise exception 'el pedido está cancelado'; end if;
  if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id) then
    raise exception 'este pedido ya está emitido: solo se corrige con una rectificativa' using errcode = '55000';
  end if;
  if not v_admin and not public.pedidos_wa_nave_en_ventana(p_pedido_id) then
    raise exception 'solo se pueden pesar pedidos que se reparten hoy o mañana' using errcode = '42501';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array'
    or jsonb_array_length(p_lineas) <> (select count(*) from public.pedidos_wa_lineas where pedido_id = p_pedido_id)
    or (select count(distinct x.id) from jsonb_to_recordset(p_lineas) as x(id uuid)) <> jsonb_array_length(p_lineas)
    or exists (select 1 from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric) where x.cantidad is null)
  then
    raise exception 'indica la cantidad servida de todos los productos (0 si falta)' using errcode = '22023';
  end if;

  select n.lineas into v_previas from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id;
  -- Un trabajador no puede poner precio; si administración ya lo puso, se conserva.
  select jsonb_agg(jsonb_build_object('id', x.id, 'cantidad', x.cantidad,
      'precio', case when v_admin then x.precio
                     else (select (pv->>'precio')::numeric from jsonb_array_elements(coalesce(v_previas, '[]'::jsonb)) pv where (pv->>'id')::uuid = x.id) end))
    into v_lineas
  from jsonb_to_recordset(p_lineas) as x(id uuid, cantidad numeric, precio numeric);

  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);

  insert into public.pedidos_wa_nave as n (pedido_id, lineas, base, cuota, total, guardado_por)
  values (p_pedido_id, v_lineas, (v_alb->>'base')::numeric, (v_alb->>'cuota')::numeric, (v_alb->>'total')::numeric, auth.uid())
  on conflict (pedido_id) do update set lineas = excluded.lineas, base = excluded.base, cuota = excluded.cuota,
    total = excluded.total, guardado_por = excluded.guardado_por, guardado_at = now(), veces = n.veces + 1,
    holded_sync_at = null, holded_sync_ok = null, holded_sync_error = null;
  perform public.facturacion_aplicar_nave(p_pedido_id, v_alb);
  return public.facturacion_emitir_nave(p_pedido_id, v_alb);
end;
$$;

-- Reimprimir un documento emitido devuelve siempre la copia congelada.
create or replace function public.pedidos_wa_albaran_valorado(p_pedido_id uuid, p_lineas jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_doc jsonb;
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso para preparar albaranes' using errcode = '42501';
  end if;
  select d.documento into v_doc from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id;
  if v_doc is not null then return v_doc; end if;
  if p_lineas is not null and public.is_admin() is not true and exists (
    select 1 from jsonb_to_recordset(p_lineas) as x(precio numeric) where x.precio is not null
  ) then
    raise exception 'solo administración puede cambiar precios' using errcode = '42501';
  end if;
  return public.pedidos_wa_albaran_valorado_interno(
    p_pedido_id,
    coalesce(p_lineas, (select n.lineas from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id))
  );
end;
$$;

create or replace function public.pedidos_wa_nave_listar(p_fecha_reparto date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'cliente', c.nombre,
      'repartidor', coalesce(p.override_repartidor, c.repartidor),
      'salida', coalesce(p.override_salida, c.salida),
      'horario', coalesce(p.override_horario, c.horario),
      'orden', p.override_orden,
      'notas', p.notas_admin,
      'numero', p.holded_invoice_num,
      'tipo_holded', coalesce(p.holded_invoice_doc_type, c.holded_doc_type),
      'en_holded', p.holded_invoice_id is not null,
      'guardado_at', n.guardado_at,
      'total', n.total,
      'documento', d.numero,
      'holded_sync_ok', n.holded_sync_ok,
      'holded_sync_error', n.holded_sync_error,
      'lineas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', l.id, 'producto', l.producto_normalizado, 'cantidad', l.cantidad,
          'unidad', l.unidad, 'notas', l.notas, 'gratis', l.es_gratis, 'subseccion', l.subseccion,
          'servido', (select (x->>'cantidad')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id),
          'precio_manual', (select (x->>'precio')::numeric from jsonb_array_elements(n.lineas) x where (x->>'id')::uuid = l.id)
        ) order by l.orden, l.id)
        from public.pedidos_wa_lineas l where l.pedido_id = p.id), '[]'::jsonb)
    ) order by coalesce(p.override_repartidor, c.repartidor), coalesce(p.override_orden, 2147483647),
               coalesce(p.override_horario, c.horario), c.nombre)
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.pedidos_wa_nave n on n.pedido_id = p.id
    left join public.facturacion_documentos d on d.pedido_wa_id = p.id
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), '[]'::jsonb);
end;
$$;

-- Con la emisión propia encendida no sale ningún pedido hacia Holded.
do $corte$
declare v_def text; v_nueva text;
begin
  v_def := pg_get_functiondef('public.pedidos_wa_confirmado_dispatch()'::regprocedure);
  v_nueva := replace(v_def, 'if v_url is not null and v_url <> '''' and v_service_key is not null then',
    'if v_url is not null and v_url <> '''' and v_service_key is not null and not public.facturacion_emision_propia_activa() then');
  if v_nueva = v_def then raise exception 'pedidos_wa_confirmado_dispatch cambió: revisar el corte'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.pedidos_wa_reconciliar_holded()'::regprocedure);
  v_nueva := replace(v_def, 'if v_url is null or v_url = '''' or v_service_key is null then return 0; end if;',
    'if public.facturacion_emision_propia_activa() or v_url is null or v_url = '''' or v_service_key is null then return 0; end if;');
  if v_nueva = v_def then raise exception 'pedidos_wa_reconciliar_holded cambió: revisar el corte'; end if;
  execute v_nueva;
end;
$corte$;
