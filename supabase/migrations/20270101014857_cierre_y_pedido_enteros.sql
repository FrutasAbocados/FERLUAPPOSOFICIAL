-- Repaso del recorrido del dinero (auditoría del 1-1-2027).

-- 1. Las líneas de un cierre se cambian todas o ninguna. Antes se borraban y, si se cortaba la conexión, el cierre quedaba vacío.
create function public.repartos_jornada_lineas_guardar(p_jornada_id uuid, p_lineas jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if public.is_admin() is not true then raise exception 'solo administración' using errcode = '42501'; end if;
  perform 1 from public.repartos_jornada where id = p_jornada_id for update;
  if not found then raise exception 'ese cierre ya no existe' using errcode = 'P0002'; end if;
  delete from public.repartos_jornada_lineas where jornada_id = p_jornada_id;
  insert into public.repartos_jornada_lineas
    (jornada_id, contact_id, contact_nombre, importe, forma_pago, orden, cobro_anterior, incidencia_texto, numero_documento, facturas_cobradas)
  select p_jornada_id, nullif(l->>'contact_id', ''), coalesce(l->>'contact_nombre', ''), coalesce((l->>'importe')::numeric, 0),
    coalesce(l->>'forma_pago', 'efectivo'), ord - 1, coalesce((l->>'cobro_anterior')::boolean, false),
    nullif(btrim(coalesce(l->>'incidencia_texto', '')), ''), nullif(l->>'numero_documento', ''),
    case when coalesce((l->>'cobro_anterior')::boolean, false) and jsonb_typeof(l->'facturas_cobradas') = 'array'
         then nullif(array(select jsonb_array_elements_text(l->'facturas_cobradas')), '{}') end
  from jsonb_array_elements(coalesce(p_lineas, '[]')) with ordinality t(l, ord) order by ord;
  perform public.repartos_jornada_sync_incidencias(p_jornada_id);
end;
$$;
revoke all on function public.repartos_jornada_lineas_guardar(uuid, jsonb) from public, anon;
grant execute on function public.repartos_jornada_lineas_guardar(uuid, jsonb) to authenticated;

-- 2. Un pedido entra con sus productos o no entra; y el mismo WhatsApp no entra dos veces.
create function public.pedidos_wa_crear(p_pedido jsonb, p_lineas jsonb, p_fila uuid default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if jsonb_array_length(coalesce(p_lineas, '[]')) = 0 then raise exception 'el pedido no tiene productos' using errcode = '22023'; end if;
  if p_fila is not null then
    select f.pedido_id into v_id from public.pedidos_wa_whatsapp_filas f where f.id = p_fila for update;
    if not found then raise exception 'ese WhatsApp ya no está: actualiza la pantalla' using errcode = 'P0002'; end if;
    if v_id is not null then return v_id; end if;
  end if;
  insert into public.pedidos_wa (cliente_id, fecha, texto_original, notas_admin, faltas, estado)
  values ((p_pedido->>'cliente_id')::uuid, (p_pedido->>'fecha')::date, p_pedido->>'texto_original', p_pedido->>'notas_admin',
    p_pedido->>'faltas', coalesce(p_pedido->>'estado', 'pendiente'))
  returning id into v_id;
  insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, subseccion, notas, es_gratis, metodo)
  select v_id, (l->>'orden')::int, (l->>'cantidad')::numeric, l->>'unidad', l->>'producto', l->>'productoRaw', l->>'subseccion', l->>'notas',
    coalesce((l->>'esGratis')::boolean, false), l->>'metodo'
  from jsonb_array_elements(p_lineas) l;
  if p_fila is not null then
    update public.pedidos_wa_whatsapp_filas set pedido_id = v_id, estado = 'listo' where id = p_fila;
  end if;
  return v_id;
end;
$$;
revoke all on function public.pedidos_wa_crear(jsonb, jsonb, uuid) from public, anon;
grant execute on function public.pedidos_wa_crear(jsonb, jsonb, uuid) to authenticated;

-- 3. Cambiar los datos de factura de un cliente cambia también lo que está por emitir: NIF y deuda van siempre al mismo sitio.
create function public.pedidos_wa_cliente_cambia_ficha()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ficha uuid; v_estado text;
begin
  if new.holded_contact_id is null then return null; end if;
  select id, estado_validacion into v_ficha, v_estado from public.facturacion_clientes where holded_contact_id = new.holded_contact_id;
  if v_ficha is null then
    insert into public.facturacion_clientes (holded_contact_id, nombre_fiscal, nombre_comercial, modalidad_habitual, activo, origen)
    values (new.holded_contact_id, new.nombre, new.nombre, case when new.holded_doc_type = 'waybill' then 'albaran' else 'factura_inmediata' end, true, 'holded')
    returning id, estado_validacion into v_ficha, v_estado;
  end if;
  insert into public.facturacion_cliente_operativo (pedido_wa_cliente_id, facturacion_cliente_id) values (new.id, v_ficha)
  on conflict (pedido_wa_cliente_id) do update set facturacion_cliente_id = excluded.facturacion_cliente_id, updated_at = now();
  update public.facturacion_borradores b
  set cliente_id = v_ficha,
      estado = case when v_estado = 'validado' then b.estado else 'blocked' end,
      motivo_bloqueo = case when v_estado = 'validado' then b.motivo_bloqueo else 'Ficha fiscal ' || v_estado end
  from public.pedidos_wa p
  where p.id = b.pedido_wa_id and p.cliente_id = new.id and b.cliente_id <> v_ficha and b.estado in ('ready', 'blocked')
    and not exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = p.id);
  return null;
end;
$$;
revoke all on function public.pedidos_wa_cliente_cambia_ficha() from public, anon, authenticated;
create trigger pedidos_wa_cliente_cambia_ficha after update of holded_contact_id on public.pedidos_wa_clientes
  for each row when (new.holded_contact_id is distinct from old.holded_contact_id) execute function public.pedidos_wa_cliente_cambia_ficha();

-- 4. Los datos del documento de Holded de un pedido solo los toca administración o el servidor: con uno puesto, el pedido no se factura.
create function public.pedidos_wa_documento_protegido()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and public.is_admin() is not true
     and (new.holded_invoice_id, new.holded_invoice_num, new.holded_invoice_doc_type, new.holded_status, new.holded_total)
         is distinct from (case when tg_op = 'UPDATE' then old.holded_invoice_id end, case when tg_op = 'UPDATE' then old.holded_invoice_num end,
           case when tg_op = 'UPDATE' then old.holded_invoice_doc_type end, case when tg_op = 'UPDATE' then old.holded_status end, case when tg_op = 'UPDATE' then old.holded_total end) then
    raise exception 'el documento del pedido solo lo cambia administración' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.pedidos_wa_documento_protegido() from public, anon, authenticated;
create trigger pedidos_wa_02_documento_protegido before insert or update on public.pedidos_wa
  for each row execute function public.pedidos_wa_documento_protegido();

do $mig$
declare v text; r text[]; n int;
begin
  foreach r slice 1 in array array[
    -- 5. Cada entrega del cierre conserva su número: con dos iguales del mismo cliente ya no se cambian.
    ['repartos_linea_unir_factura()', 'declare v_fecha date;', 'declare v_pista text := new.numero_documento; v_fecha date;', '1'],
    ['repartos_linea_unir_factura()', 'order by coalesce((', 'order by (f.doc_number is not distinct from v_pista) desc, coalesce((', '1'],
    ['repartos_jornada_empleado_guardar(date,time,time,text,numeric,numeric,jsonb,jsonb)', 'incidencia_texto, facturas_cobradas)', 'incidencia_texto, numero_documento, facturas_cobradas)', '1'],
    ['repartos_jornada_empleado_guardar(date,time,time,text,numeric,numeric,jsonb,jsonb)', 'NULLIF(btrim(coalesce(l->>''incidencia_texto'','''')), ''''),',
      'NULLIF(btrim(coalesce(l->>''incidencia_texto'','''')), ''''), nullif(l->>''numero_documento'', ''''),', '1'],
    ['repartos_jornada_volcar_deuda(uuid)', 'order by exists (select 1 from public.cobros_movimientos m', 'order by (f.doc_number is not distinct from r.numero_documento) desc, exists (select 1 from public.cobros_movimientos m', '1'],
    -- 6. La corrección de un albarán se factura con él, aunque se haga ya en el mes siguiente.
    ['facturacion_mensual_pendientes(date)', 'date_trunc(''month'', d.fecha_expedicion)', 'date_trunc(''month'', coalesce(o.fecha_expedicion, d.fecha_expedicion))', '2'],
    ['facturacion_mensual_pendientes(date)', 'd.fecha_expedicion <= p_hasta', 'coalesce(o.fecha_expedicion, d.fecha_expedicion) <= p_hasta', '1'],
    ['facturacion_mensual_pendientes(date)', 'join public.manager_facturas f on f.id = ''ao-'' || d.id', 'join public.manager_facturas f on f.id = ''ao-'' || d.id
  left join public.facturacion_documentos o on o.id = d.corrige_id', '1'],
    ['facturacion_mensual_emitir(uuid[],numeric)', 'date_trunc(''month'', d.fecha_expedicion)', 'date_trunc(''month'', coalesce((select o.fecha_expedicion from public.facturacion_documentos o where o.id = d.corrige_id), d.fecha_expedicion))', '1'],
    ['facturacion_mensual_emitir(uuid[],numeric)', '  if v.total <> p_total then', '  if exists (select 1 from public.facturacion_documentos x where x.corrige_id = any(p_albaranes) and x.id <> all(p_albaranes))
     or exists (select 1 from public.facturacion_documentos x where x.id = any(p_albaranes) and x.corrige_id is not null and x.corrige_id <> all(p_albaranes)) then
    raise exception ''un albarán tiene correcciones que no están en la lista: actualízala'' using errcode = ''40001'';
  end if;
  if v.total <> p_total then', '1'],
    -- 7. Lo que ya está en un cierre enviado no se cambia de repartidor sin abrir ese cierre.
    ['pedidos_wa_nave_asignar(uuid,uuid)', '  update public.pedidos_wa set repartidor_empleado_id', '  if exists (select 1 from public.pedidos_wa p
             cross join lateral (select x.empleado_id from public.pedidos_wa_ruta_del_dia(p.fecha + 1) x where x.pedido_id = p.id) q
             join public.repartos_jornada j on j.fecha = p.fecha + 1 and j.empleado_id = q.empleado_id and (j.enviado_at is not null or j.revisado)
             where p.id = p_pedido_id and q.empleado_id is distinct from p_empleado_id) then
    raise exception ''quien lo llevaba ya ha enviado el cierre de ese día: corrígelo antes en Caja'' using errcode = ''55000'';
  end if;
  update public.pedidos_wa set repartidor_empleado_id', '1']
  ] loop
    v := pg_get_functiondef(('public.' || r[1])::regprocedure);
    n := (length(v) - length(replace(v, r[2], ''))) / length(r[2]);
    if n <> r[4]::int then raise exception '%: «%» sale % veces', r[1], r[2], n; end if;
    execute replace(v, r[2], r[3]);
  end loop;
end $mig$;
