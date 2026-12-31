-- El equipo nunca se queda atascado (Luis, 25-12-2026: «no quiero que me digan que esto no se puede modificar»).
-- * Confirmado con el peso mal: se corrige y se vuelve a imprimir, siempre desde el mismo botón.
--   - El mismo día, mientras no esté en un cierre, en Cobros ni en otra factura: mismo número, guardando la versión anterior.
--   - Después: la base emite sola la rectificativa (o el albarán de abono) por la diferencia.
-- * Producto sin precio: lo pone quien prepara y administración recibe un aviso.
-- * Dos a la vez o sin cobertura: no se pisa el trabajo de otro y repetir el envío no duplica.

create table public.facturacion_documentos_versiones (
  id bigint generated always as identity primary key,
  documento_id uuid not null references public.facturacion_documentos(id) on delete restrict,
  documento jsonb not null, base numeric(12,2) not null, cuota numeric(12,2) not null, total numeric(12,2) not null,
  cambiado_por uuid, cambiado_at timestamptz not null default now()
);
create index facturacion_documentos_versiones_documento_idx on public.facturacion_documentos_versiones (documento_id);
alter table public.facturacion_documentos_versiones enable row level security;
revoke all on public.facturacion_documentos_versiones from anon, authenticated;
grant select on public.facturacion_documentos_versiones to authenticated;
create policy "facturacion_documentos_versiones: admin read" on public.facturacion_documentos_versiones
  for select to authenticated using ((select public.is_admin()));

create function public.facturacion_documento_editable(p_documento_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.facturacion_documentos d where d.id = p_documento_id
    and d.pedido_wa_id is not null and d.fecha_expedicion = (now() at time zone 'Europe/Madrid')::date
    and not exists (select 1 from public.facturacion_documentos r where r.corrige_id = d.id)
    and not exists (select 1 from public.facturacion_mensual_albaranes a where a.albaran_id = d.id)
    and not exists (select 1 from public.repartos_jornada_lineas l where l.numero_documento = d.numero)
    and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = d.numero)
    -- Cerrado con otro importe: la línea no lleva número, pero el cliente ya está en el cierre de ese día.
    and not exists (select 1 from public.manager_facturas f join public.repartos_jornada_lineas l on l.contact_id = f.contact_id
      join public.repartos_jornada j on j.id = l.jornada_id
      where f.id = 'ao-' || d.id and l.numero_documento is null and not l.cobro_anterior and j.fecha >= d.fecha_operacion))
$$;
revoke all on function public.facturacion_documento_editable(uuid) from public, anon, authenticated;

-- Lo único que se puede tocar de un documento emitido es su contenido, desde pedidos_wa_nave_guardar y dejando copia.
create or replace function public.facturacion_documentos_inmutable()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'facturacion_documentos' then
    if current_setting('ao.corrige', true) = old.id::text and public.facturacion_documento_editable(old.id)
       and to_jsonb(new) - array['documento', 'base', 'cuota', 'total'] = to_jsonb(old) - array['documento', 'base', 'cuota', 'total'] then
      insert into public.facturacion_documentos_versiones (documento_id, documento, base, cuota, total, cambiado_por)
      values (old.id, old.documento, old.base, old.cuota, old.total, auth.uid());
      return new;
    end if;
  end if;
  raise exception 'Un documento emitido no se modifica ni se borra' using errcode = '55000';
end;
$$;
create trigger facturacion_versiones_inmutable before update or delete on public.facturacion_documentos_versiones
  for each row execute function public.facturacion_documentos_inmutable();
create trigger facturacion_versiones_no_truncate before truncate on public.facturacion_documentos_versiones
  for each statement execute function public.facturacion_documentos_inmutable();

do $parches$
declare v_def text; v_nueva text;
begin
  -- El borrador acompaña a la corrección del mismo documento.
  v_def := pg_get_functiondef('public.facturacion_bloquear_linea_emitida()'::regprocedure);
  v_nueva := replace(v_def, 'else new.borrador_id end) then',
    'else new.borrador_id end and current_setting(''ao.corrige'', true) is distinct from d.id::text) then');
  if v_nueva = v_def then raise exception 'facturacion_bloquear_linea_emitida cambió'; end if;
  execute v_nueva;

  -- Un albarán no necesita la ficha fiscal completa: hace falta al facturar el mes.
  v_def := pg_get_functiondef('public.facturacion_emitir_nave(uuid, jsonb)'::regprocedure);
  v_nueva := replace(v_def, 'when v_b.estado <> ''ready'' then',
    'when v_b.estado <> ''ready'' and not (v_b.tipo_documento_previsto = ''albaran'' and v_b.estado = ''blocked'' and v_b.motivo_bloqueo ~ ''^Ficha fiscal [a-z_]+$'') then');
  if v_nueva = v_def then raise exception 'facturacion_emitir_nave cambió'; end if;
  execute v_nueva;

  -- Lo que se marcó «Falta» también se puede corregir después.
  v_def := pg_get_functiondef('public.facturacion_lineas_vigentes(uuid)'::regprocedure);
  v_nueva := replace(v_def, 'where d.id = p_documento_id and (l.v->>''cantidad'')::numeric > 0', 'where d.id = p_documento_id');
  if v_nueva = v_def then raise exception 'facturacion_lineas_vigentes cambió'; end if;
  execute v_nueva;

  -- Misma corrección para administración y para el equipo; cada puerta comprueba sus permisos.
  v_def := pg_get_functiondef('public.facturacion_rectificar(uuid, jsonb, text, jsonb)'::regprocedure);
  v_nueva := replace(replace(v_def, 'public.facturacion_rectificar(', 'public.facturacion_rectificar_interno('),
    'if public.is_admin() is not true then raise exception ''solo administración puede corregir documentos'' using errcode = ''42501''; end if;', '');
  if v_nueva like '%is_admin%' or v_nueva not like '%facturacion_rectificar_interno(%' then raise exception 'facturacion_rectificar cambió'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.pedidos_wa_nave_listar(date)'::regprocedure);
  v_nueva := replace(replace(v_def, '''guardado_at'', n.guardado_at,', '''guardado_at'', n.guardado_at, ''veces'', coalesce(n.veces, 0),'),
    '''cantidad'', l.cantidad,', '''cantidad'', l.cantidad,
          ''sin_precio'', coalesce((select (x->>''sin_precio'')::boolean from jsonb_array_elements(n.lineas) x where (x->>''id'')::uuid = l.id), false),
          ''precio_equipo'', coalesce((select (x->>''equipo'')::boolean from jsonb_array_elements(n.lineas) x where (x->>''id'')::uuid = l.id), false),');
  if v_nueva not like '%''veces''%' or v_nueva not like '%precio_equipo%' then raise exception 'pedidos_wa_nave_listar cambió'; end if;
  execute v_nueva;
end;
$parches$;
revoke all on function public.facturacion_rectificar_interno(uuid, jsonb, text, jsonb) from public, anon, authenticated;

create or replace function public.facturacion_rectificar(p_documento_id uuid, p_lineas jsonb, p_motivo text, p_descuento jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_res jsonb;
begin
  if public.is_admin() is not true then raise exception 'solo administración puede corregir documentos' using errcode = '42501'; end if;
  v_res := public.facturacion_rectificar_interno(p_documento_id, p_lineas, p_motivo, p_descuento);
  -- El equipo parte de lo corregido por administración: ni lo deshace ni guarda desde una pantalla antigua.
  update public.pedidos_wa_nave n set veces = n.veces + 1,
    base = n.base + (v_res->>'base')::numeric, cuota = n.cuota + (v_res->>'cuota')::numeric, total = n.total + (v_res->>'total')::numeric,
    lineas = (select jsonb_agg(case when w.id is null then l else l || jsonb_build_object('cantidad', w.cantidad, 'precio', w.precio, 'sin_precio', false,
        'equipo', coalesce((l->>'equipo')::boolean, false) and (l->>'precio')::numeric is not distinct from w.precio) end order by o)
      from jsonb_array_elements(n.lineas) with ordinality x(l, o) left join public.facturacion_lineas_vigentes(p_documento_id) w on w.id = l->>'id')
  from public.facturacion_documentos d where d.id = p_documento_id and n.pedido_id = d.pedido_wa_id;
  return v_res;
end;
$$;

-- Ayer, hoy y mañana: quien vuelve tarde de ruta también puede corregir.
create or replace function public.pedidos_wa_nave_en_ventana(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pedidos_wa p where p.id = p_pedido_id
    and p.fecha + 1 between (now() at time zone 'Europe/Madrid')::date - 1 and (now() at time zone 'Europe/Madrid')::date + 1);
$$;

-- El equipo corrige sin pedir permiso, pero administración se entera de cada cambio en un documento con número.
create function public.facturacion_avisar_correccion(p_pedido_id uuid, p_numero text, p_antes numeric, p_ahora numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() is true then return; end if;
  insert into public.notificaciones (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
  select 'admin', e.id, 'documento_corregido', format('%s corregido: %s', p_numero, c.nombre),
    format('%s: de %s a %s €', coalesce(nullif(btrim(e.alias), ''), e.nombre, 'El equipo'), replace(p_antes::text, '.', ','), replace(p_ahora::text, '.', ',')),
    jsonb_build_object('pedido_id', p_pedido_id), now() + interval '7 days'
  from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
  left join public.empleados e on e.user_id = auth.uid() where p.id = p_pedido_id limit 1;
end;
$$;
revoke all on function public.facturacion_avisar_correccion(uuid, text, numeric, numeric) from public, anon, authenticated;

drop function public.pedidos_wa_nave_guardar(uuid, jsonb);
-- p_veces: cuántas veces estaba guardado cuando se abrió. Evita pisar lo que otro acaba de confirmar.
create function public.pedidos_wa_nave_guardar(p_pedido_id uuid, p_lineas jsonb, p_veces integer default null)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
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
    left join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = x.id::text and w.cantidad > 0
  ) y;

  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);
  select jsonb_agg(l || jsonb_build_object('sin_precio', coalesce(a.sin_precio, false) and (l->>'cantidad')::numeric > 0)) into v_lineas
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
             where l.cantidad > 0 and not exists (select 1 from public.facturacion_lineas_vigentes(v_doc.id) w where w.id = l.id::text)) then
    raise exception 'hay un producto que no estaba en %: ponlo en «Venta nueva» y aquí como «Falta»', v_doc.numero using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('id', w.id, 'cantidad', l.cantidad, 'precio', coalesce(l.precio, w.precio))) into v_cambios
  from jsonb_to_recordset(v_lineas) as l(id uuid, cantidad numeric, precio numeric)
  join public.facturacion_lineas_vigentes(v_doc.id) w on w.id = l.id::text
  where l.cantidad <> w.cantidad or (l.cantidad > 0 and coalesce(l.precio, w.precio) <> w.precio);
  if v_cambios is null then return v_doc.documento; end if;
  v_res := public.facturacion_rectificar_interno(v_doc.id, v_cambios, 'Corrección del peso', null);
  perform public.facturacion_avisar_correccion(p_pedido_id, v_doc.numero, v_nave.total, v_nave.total + (v_res->>'total')::numeric);
  return v_res;
end;
$$;
revoke all on function public.pedidos_wa_nave_guardar(uuid, jsonb, integer) from public, anon;
grant execute on function public.pedidos_wa_nave_guardar(uuid, jsonb, integer) to authenticated;

-- Todo lo que hay que imprimir de un pedido: su documento y, si las tiene, sus correcciones.
create function public.pedidos_wa_nave_documentos(p_pedido_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return jsonb_build_array(public.pedidos_wa_albaran_valorado(p_pedido_id)) || coalesce((
    select jsonb_agg(r.documento order by r.numero) from public.facturacion_documentos r
    join public.facturacion_documentos d on d.id = r.corrige_id where d.pedido_wa_id = p_pedido_id), '[]');
end;
$$;
revoke all on function public.pedidos_wa_nave_documentos(uuid) from public, anon;
grant execute on function public.pedidos_wa_nave_documentos(uuid) to authenticated;

-- Añadir un producto a un pedido con número: el mismo día entra en ese; si ya está cerrado, abre otra venta del cliente.
do $parche$
declare v_def text; v_nueva text;
begin
  v_def := pg_get_functiondef('public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb)'::regprocedure);
  v_nueva := replace(v_def, '      raise exception ''este pedido ya tiene número: añade una venta nueva'' using errcode = ''55000'';',
    '      if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = v_id and not public.facturacion_documento_editable(d.id)) then
        return public.pedidos_wa_nave_anadir(null, (select p.cliente_id from public.pedidos_wa p where p.id = v_id), (select p.fecha + 1 from public.pedidos_wa p where p.id = v_id), p_lineas);
      end if;');
  v_nueva := replace(replace(v_nueva, 'not between v_hoy and v_hoy + 1', 'not between v_hoy - 1 and v_hoy + 1'), 'ventas de hoy o mañana', 'ventas de ayer, hoy o mañana');
  if v_nueva like '%añade una venta nueva%' or v_nueva not like '%v_hoy - 1%' then raise exception 'pedidos_wa_nave_anadir cambió'; end if;
  execute v_nueva;
end;
$parche$;

-- Cierre ya revisado: el dinero está cuadrado y no se toca, pero el repartidor cuenta desde ahí qué hay que cambiar.
create function public.repartos_cierre_pedir_correccion(p_fecha date, p_texto text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare v_id uuid; v_nombre text; v_texto text := left(btrim(coalesce(p_texto, '')), 500);
begin
  select e.id, coalesce(nullif(btrim(e.alias), ''), e.nombre) into v_id, v_nombre
  from public.empleados e where e.user_id = auth.uid() and e.activo limit 1;
  if v_id is null then raise exception 'sin permiso' using errcode = '42501'; end if;
  if v_texto = '' then raise exception 'escribe qué hay que cambiar' using errcode = '22023'; end if;
  if not exists (select 1 from public.repartos_jornada j where j.empleado_id = v_id and j.fecha = p_fecha) then
    raise exception 'no hay cierre de ese día' using errcode = 'P0002';
  end if;
  insert into public.notificaciones (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
  values ('admin', v_id, 'cierre_correccion', format('%s pide corregir su cierre del %s', v_nombre, to_char(p_fecha, 'DD/MM')),
    v_texto, jsonb_build_object('fecha', p_fecha, 'empleado_id', v_id), now() + interval '7 days');
end;
$$;
revoke all on function public.repartos_cierre_pedir_correccion(date, text) from public, anon;
grant execute on function public.repartos_cierre_pedir_correccion(date, text) to authenticated;
