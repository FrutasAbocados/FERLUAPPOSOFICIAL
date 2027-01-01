-- 1) Cobrar varias facturas a la vez: o todas o ninguna.
create function public.cobros_cobrar_varias(p_ids uuid[], p_fecha date, p_metodo public.cobros_metodo_cobro, p_total numeric)
returns integer language plpgsql set search_path to 'public' as $$
declare v_n int; v_suma numeric;
begin
  if p_fecha is null or p_metodo is null or coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'elige las facturas, el día y cómo se ha cobrado' using errcode = '22023';
  end if;
  perform 1 from public.cobros_movimientos m where m.id = any (p_ids) order by m.id for update;
  select count(*), sum(m.importe - coalesce(m.importe_cobrado, 0)) into v_n, v_suma
  from public.cobros_movimientos m where m.id = any (p_ids) and not m.pagado;
  if v_n <> (select count(distinct x) from unnest(p_ids) x) or abs(v_suma - p_total) > 0.005 then
    raise exception 'alguna factura ha cambiado mientras tanto: no se ha cobrado ninguna, revisa la lista' using errcode = '40001';
  end if;
  update public.cobros_movimientos set pagado = true, importe_cobrado = importe, fecha_cobro = p_fecha, metodo_cobro = p_metodo where id = any (p_ids);
  return v_n;
end $$;
revoke all on function public.cobros_cobrar_varias(uuid[], date, public.cobros_metodo_cobro, numeric) from public, anon;
grant execute on function public.cobros_cobrar_varias(uuid[], date, public.cobros_metodo_cobro, numeric) to authenticated;

-- 2) WhatsApp que llega con el pedido ya pasado: qué mensajes lleva dentro.
alter table public.pedidos_wa_whatsapp_filas add column mensajes_pasados text[];
do $$ declare f text := pg_get_functiondef('public.pedidos_wa_crear(jsonb,jsonb,uuid)'::regprocedure); n text; begin
  n := replace(f, 'set pedido_id = v_id, estado = ''listo'' where id = p_fila', 'set pedido_id = v_id, estado = ''listo'', mensajes_pasados = coalesce(array(select jsonb_array_elements_text(p_pedido->''mensajes'')), ''{}'') where id = p_fila');
  if n = f then raise exception 'pedidos_wa_crear ha cambiado'; end if;
  execute n;
end $$;

-- Sin confirmar todavía, se añade al pedido; ya confirmado, pedido nuevo. Sin productos, solo se da por visto.
create function public.pedidos_wa_whatsapp_tarde(p_fila uuid, p_texto text, p_lineas jsonb, p_mensajes text[])
returns jsonb language plpgsql set search_path to 'public' as $$
declare v public.pedidos_wa_whatsapp_filas%rowtype; v_id uuid; v_orden int; v_nuevo boolean := false;
begin
  select * into v from public.pedidos_wa_whatsapp_filas f where f.id = p_fila for update;
  if not found or v.pedido_id is null then raise exception 'ese pedido ya no está: actualiza la pantalla' using errcode = 'P0002'; end if;
  v_id := v.pedido_id;
  if p_mensajes <@ coalesce(v.mensajes_pasados, '{}') then return jsonb_build_object('pedido_id', v_id, 'repetido', true); end if;
  if jsonb_array_length(coalesce(p_lineas, '[]')) > 0 then
    perform 1 from public.pedidos_wa p where p.id = v_id for update;
    if exists (select 1 from public.pedidos_wa p where p.id = v_id and p.estado = 'cancelado')
      or exists (select 1 from public.pedidos_wa_nave n where n.pedido_id = v_id)
      or exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = v_id) then
      v_nuevo := true;
      insert into public.pedidos_wa (cliente_id, fecha, texto_original, estado)
      select p.cliente_id, p.fecha, p_texto, 'confirmado' from public.pedidos_wa p where p.id = v_id returning id into v_id;
    else
      update public.pedidos_wa set texto_original = concat_ws(' / ', nullif(texto_original, ''), p_texto) where id = v_id;
    end if;
    select coalesce(max(l.orden), 0) into v_orden from public.pedidos_wa_lineas l where l.pedido_id = v_id;
    insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, subseccion, notas, es_gratis, metodo)
    select v_id, v_orden + e.n, (e.l->>'cantidad')::numeric, e.l->>'unidad', e.l->>'producto', e.l->>'productoRaw', e.l->>'subseccion', e.l->>'notas',
      coalesce((e.l->>'esGratis')::boolean, false), e.l->>'metodo'
    from jsonb_array_elements(p_lineas) with ordinality e(l, n);
  end if;
  update public.pedidos_wa_whatsapp_filas set pedido_id = v_id, mensajes_pasados = coalesce(v.mensajes_pasados, '{}') || p_mensajes where id = p_fila;
  return jsonb_build_object('pedido_id', v_id, 'nuevo', v_nuevo);
end $$;
revoke all on function public.pedidos_wa_whatsapp_tarde(uuid, text, jsonb, text[]) from public, anon;
grant execute on function public.pedidos_wa_whatsapp_tarde(uuid, text, jsonb, text[]) to authenticated;

-- 3) Lo que entra con el reparto en marcha se queda con quien le tocó: otro pedido tardío ya no lo mueve.
do $$ declare f text := pg_get_functiondef('public.pedidos_wa_repartidor_del_dia(date)'::regprocedure); c text[]; begin
  foreach c slice 1 in array array[
    ['v_tarde boolean[];', 'v_tarde boolean[]; v_fijo boolean[];'],
    ['array_agg(coalesce(array_position(v_equipo, p.repartidor_empleado_id), 0) order by h.tarde, p.created_at, p.id)
  into v_ids, v_tarde, v_de', 'array_agg(coalesce(array_position(v_equipo, coalesce(p.repartidor_empleado_id, j.empleado_id)), 0) order by h.tarde, p.created_at, p.id),
    array_agg(p.repartidor_empleado_id is null and j.empleado_id is not null order by h.tarde, p.created_at, p.id)
  into v_ids, v_tarde, v_de, v_fijo'],
    ['from public.pedidos_wa p
  cross join lateral (select p.created_at >= (p_fecha_reparto + time ''04:00'') at time zone ''Europe/Madrid'' as tarde) h', 'from public.pedidos_wa p
  left join public.pedidos_wa_reparto_fijado j on j.pedido_id = p.id
  cross join lateral (select j.pedido_id is not null or p.created_at >= (p_fecha_reparto + time ''04:00'') at time zone ''Europe/Madrid'' as tarde) h'],
    ['
    and not exists (select 1 from public.pedidos_wa_reparto_fijado j where j.pedido_id = p.id)
    and (p.repartidor_empleado_id is null or p.repartidor_empleado_id = any (v_equipo))', '
    and (coalesce(p.repartidor_empleado_id, j.empleado_id) is null or coalesce(p.repartidor_empleado_id, j.empleado_id) = any (v_equipo))'],
    ['g(i) where v_de[g.i] = d)', 'g(i) where v_de[g.i] = d and (f = 1 or not v_fijo[g.i]))'],
    ['where p.repartidor_empleado_id is null and p.estado <> ''cancelado'';', 'where p.repartidor_empleado_id is null and not v_fijo[u.i] and p.estado <> ''cancelado'';']
  ] loop
    if (length(f) - length(replace(f, c[1], ''))) / length(c[1]) <> 1 then raise exception 'pedidos_wa_repartidor_del_dia ha cambiado: %', c[1]; end if;
    f := replace(f, c[1], c[2]);
  end loop;
  execute f;
  f := pg_get_functiondef('public.pedidos_wa_fijar_reparto()'::regprocedure);
  if position('and f.empleado_id = old.empleado_id' in f) = 0 then raise exception 'pedidos_wa_fijar_reparto ha cambiado'; end if;
  execute replace(f, 'and f.empleado_id = old.empleado_id', 'and f.empleado_id = old.empleado_id
        and p.created_at < (old.fecha + time ''04:00'') at time zone ''Europe/Madrid''');
end $$;

create function public.pedidos_wa_fijar_tarde() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.repartidor_empleado_id is null and new.created_at >= (new.fecha + 1 + time '04:00') at time zone 'Europe/Madrid' then
    insert into public.pedidos_wa_reparto_fijado (pedido_id, empleado_id)
    select r.pedido_id, r.empleado_id from public.pedidos_wa_repartidor_del_dia(new.fecha + 1) r where r.pedido_id = new.id and r.empleado_id is not null
    on conflict (pedido_id) do nothing;
  end if;
  return null;
end $$;
revoke all on function public.pedidos_wa_fijar_tarde() from public, anon, authenticated;
create trigger pedidos_wa_02_fijar_tarde after insert on public.pedidos_wa for each row execute function public.pedidos_wa_fijar_tarde();

-- Si al final esa persona no trabaja, lo suyo vuelve a repartirse.
create function public.pedidos_wa_soltar_ausente() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.tipo::text in ('libre', 'vacaciones') then
    delete from public.pedidos_wa_reparto_fijado f using public.pedidos_wa p
    where p.id = f.pedido_id and p.fecha = new.fecha - 1 and f.empleado_id = new.empleado_id
      and not public.pedidos_wa_reparto_cerrado(new.fecha, new.empleado_id);
  end if;
  return null;
end $$;
revoke all on function public.pedidos_wa_soltar_ausente() from public, anon, authenticated;
create trigger turnos_soltar_ausente after insert or update on public.turnos for each row execute function public.pedidos_wa_soltar_ausente();

-- 4) El equipo se pasa pedidos entre ellos hasta el cierre, y queda apuntado quién lo cambió.
create table public.pedidos_wa_reparto_cambios (
  id bigint generated always as identity primary key,
  pedido_id uuid not null references public.pedidos_wa(id) on delete cascade,
  de uuid references public.empleados(id) on delete set null,
  a uuid references public.empleados(id) on delete set null,
  por uuid default auth.uid(),
  cuando timestamptz not null default now()
);
create index pedidos_wa_reparto_cambios_pedido on public.pedidos_wa_reparto_cambios (pedido_id, id desc);
alter table public.pedidos_wa_reparto_cambios enable row level security;
create policy "pedidos_wa_reparto_cambios: admin lee" on public.pedidos_wa_reparto_cambios for select to authenticated using ((select public.is_admin()));
revoke all on public.pedidos_wa_reparto_cambios from anon, authenticated;
grant select on public.pedidos_wa_reparto_cambios to authenticated;

create or replace function public.pedidos_wa_repartidor_solo_admin() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if auth.uid() is null or public.is_admin() is true then return new; end if;
  -- Solo pedidos_wa_nave_asignar lo permite, y para ese pedido.
  if tg_op = 'UPDATE' and current_setting('ao.reparto', true) = new.id::text then return new; end if;
  if new.repartidor_empleado_id is distinct from (case when tg_op = 'UPDATE' then old.repartidor_empleado_id end) then
    raise exception 'solo administración puede cambiar el repartidor' using errcode = '42501';
  end if;
  if (new.override_orden is distinct from (case when tg_op = 'UPDATE' then old.override_orden end)
      or new.override_horario is distinct from (case when tg_op = 'UPDATE' then old.override_horario end)
      or new.override_salida is distinct from (case when tg_op = 'UPDATE' then old.override_salida end))
     and public.facturacion_emision_propia_activa() then
    raise exception 'solo administración puede cambiar la ruta' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.pedidos_wa_nave_asignar(p_pedido_id uuid, p_empleado_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_admin boolean := public.is_admin() is true; v_fecha date; v_actual uuid; v_nuevo uuid; v_yo uuid; v_tarde boolean;
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  select p.fecha + 1, p.created_at >= (p.fecha + 1 + time '04:00') at time zone 'Europe/Madrid' into v_fecha, v_tarde
  from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  select r.empleado_id into v_actual from public.pedidos_wa_repartidor_del_dia(v_fecha) r where r.pedido_id = p_pedido_id;
  if p_empleado_id is not null and not exists (select 1 from public.empleados e where e.id = p_empleado_id and e.activo) then
    raise exception 'ese trabajador no está activo' using errcode = '22023';
  end if;
  if not v_admin then
    select e.id into v_yo from public.empleados e where e.user_id = auth.uid() and e.activo limit 1;
    if p_empleado_id is null or v_yo is null or (v_yo is distinct from v_actual and v_yo <> p_empleado_id) then
      raise exception 'puedes pasar un pedido tuyo o quedarte uno de otro; lo demás lo cambia administración' using errcode = '42501';
    end if;
    if not exists (select 1 from public.empleados e where e.id = p_empleado_id and e.orden > 0) then
      raise exception 'esa persona no reparte' using errcode = '22023';
    end if;
    if public.pedidos_wa_reparto_cerrado(v_fecha, p_empleado_id) then
      raise exception 'ese reparto ya está cerrado: lo corrige administración' using errcode = '42501';
    end if;
  end if;
  if v_actual is distinct from p_empleado_id then
    if exists (select 1 from public.repartos_jornada j where j.fecha = v_fecha and j.empleado_id = v_actual and (j.enviado_at is not null or j.revisado)) then
      raise exception 'quien lo llevaba ya ha enviado el cierre de ese día: corrígelo antes en Caja' using errcode = '55000';
    end if;
    if exists (select 1 from public.repartos_jornada j where j.fecha = v_fecha and j.empleado_id = p_empleado_id and (j.enviado_at is not null or j.revisado)) then
      raise exception 'esa persona ya ha enviado el cierre de ese día: corrígelo antes en Caja' using errcode = '55000';
    end if;
  end if;
  perform set_config('ao.reparto', p_pedido_id::text, true);
  update public.pedidos_wa set repartidor_empleado_id = p_empleado_id,
    override_orden = case when repartidor_empleado_id is not distinct from p_empleado_id then override_orden end
  where id = p_pedido_id;
  perform set_config('ao.reparto', '', true);
  if p_empleado_id is null and not public.pedidos_wa_reparto_cerrado(v_fecha, v_actual) then
    delete from public.pedidos_wa_reparto_fijado where pedido_id = p_pedido_id;
    if v_tarde then
      insert into public.pedidos_wa_reparto_fijado (pedido_id, empleado_id)
      select r.pedido_id, r.empleado_id from public.pedidos_wa_repartidor_del_dia(v_fecha) r where r.pedido_id = p_pedido_id and r.empleado_id is not null;
    end if;
  end if;
  select r.empleado_id into v_nuevo from public.pedidos_wa_repartidor_del_dia(v_fecha) r where r.pedido_id = p_pedido_id;
  if v_nuevo is distinct from v_actual then
    insert into public.pedidos_wa_reparto_cambios (pedido_id, de, a) values (p_pedido_id, v_actual, v_nuevo);
  end if;
end $$;

-- 5) Facturación: todos los documentos, por páginas.
do $$ declare f text := pg_get_functiondef('public.facturacion_documentos_lista(date,date)'::regprocedure); n text; begin
  n := replace(f, '
  limit 1000;', ';');
  if n = f then raise exception 'facturacion_documentos_lista ha cambiado'; end if;
  execute n;
end $$;
create function public.facturacion_documentos_pagina(p_desde date, p_hasta date, p_que text, p_texto text default null, p_pagina integer default 1, p_ids uuid[] default null)
returns jsonb language sql stable set search_path to 'public' as $$
  with t as materialized (
    select d.*, row_number() over () as n from public.facturacion_documentos_lista(p_desde, p_hasta) d
    where case p_que when 'facturas' then d.clase <> 'albaran' when 'facturados' then d.clase = 'albaran' and d.factura_agrupada is not null else d.id = any (p_ids) end
      and (coalesce(btrim(p_texto), '') = '' or position(lower(btrim(p_texto)) in lower(concat_ws(' ', d.numero, d.cliente->>'nombre', d.cliente->>'comercial'))) > 0)
  )
  select jsonb_build_object('cuantos', count(*), 'total', coalesce(sum(t.total), 0), 'falta', coalesce(sum(t.falta), 0),
    'filas', coalesce(jsonb_agg(to_jsonb(t) - 'n' order by t.n) filter (where p_ids is not null or (t.n > (greatest(p_pagina, 1) - 1) * 50 and t.n <= greatest(p_pagina, 1) * 50)), '[]'))
  from t
$$;
revoke all on function public.facturacion_documentos_pagina(date, date, text, text, integer, uuid[]) from public, anon;
grant execute on function public.facturacion_documentos_pagina(date, date, text, text, integer, uuid[]) to authenticated;
