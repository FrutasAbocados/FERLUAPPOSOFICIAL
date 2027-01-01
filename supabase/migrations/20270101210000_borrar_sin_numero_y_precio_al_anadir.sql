-- Un pedido sin número es un borrador: se cambia y se borra. Y al añadir una venta se ve y se pone el precio. Luis, 1-ene-2027.

-- 1. Borrar -------------------------------------------------------------------------------------------------------
create table public.pedidos_wa_borrados (
  id bigint generated always as identity primary key,
  pedido_id uuid not null,
  cliente text,
  fecha_reparto date,
  lineas jsonb not null default '[]',
  por uuid default auth.uid(),
  cuando timestamptz not null default now()
);
alter table public.pedidos_wa_borrados enable row level security;
create policy "pedidos_wa_borrados: admin lee" on public.pedidos_wa_borrados for select to authenticated using ((select public.is_admin()));
revoke all on public.pedidos_wa_borrados from anon, authenticated;
grant select on public.pedidos_wa_borrados to authenticated;

create or replace function public.pedidos_wa_eliminar(p_pedido_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_pedido public.pedidos_wa%rowtype;
  v_borrador record;
  v_numero text;
begin
  if coalesce(public.is_admin() or public.puede_operar_pedidos_wa() or public.es_responsable(), false) is not true then
    raise exception 'Sin permiso para borrar pedidos' using errcode = '42501';
  end if;
  select p.* into v_pedido from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'El pedido no existe' using errcode = 'P0002'; end if;

  select d.numero into v_numero from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id;
  if found then
    raise exception 'Este pedido ya es %: no se borra, se corrige', v_numero using errcode = '55000';
  end if;
  if v_pedido.holded_invoice_id is not null or v_pedido.holded_invoice_num is not null then
    raise exception 'Este pedido ya tiene documento en Holded: no se borra' using errcode = '55000';
  end if;
  if exists (select 1 from public.facturacion_albaranes a where a.pedido_wa_id = p_pedido_id) then
    raise exception 'El pedido tiene un albarán en Facturación: no se puede borrar' using errcode = '55000';
  end if;
  -- El equipo, hasta que se cierra el reparto.
  if auth.uid() is not null and public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(p_pedido_id) then
    raise exception 'este reparto ya está cerrado: lo corrige administración' using errcode = '42501';
  end if;

  select b.id, b.estado into v_borrador from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id for update;
  if found then
    if v_borrador.estado = 'emitting'
      or exists (select 1 from public.facturacion_albaranes a where a.borrador_id = v_borrador.id)
      or exists (select 1 from public.facturacion_revision_sombra_eventos e where e.borrador_id = v_borrador.id)
      or exists (select 1 from public.facturacion_verifactu_simulaciones s where s.borrador_id = v_borrador.id)
    then
      raise exception 'Este pedido ya se revisó en Facturación: bórralo desde allí' using errcode = '55000';
    end if;
    if exists (select 1 from public.facturacion_linea_trazas t where t.borrador_id = v_borrador.id) then
      -- Los lotes asignados no se borran nunca: se anulan con su apunte, y la compra vuelve a quedar libre.
      insert into public.facturacion_linea_trazas (
        borrador_linea_id, borrador_id, fuente, compra_id, compra_linea_id, manager_factura_id, manager_linea_id, cantidad_imputada, unidad,
        lote, origen, proveedor_nombre, num_factura, fecha_compra, descripcion_compra, metodo, confianza, alcance, anula_traza_id, motivo)
      select t.borrador_linea_id, t.borrador_id, t.fuente, t.compra_id, t.compra_linea_id, t.manager_factura_id, t.manager_linea_id, t.cantidad_imputada, t.unidad,
        t.lote, t.origen, t.proveedor_nombre, t.num_factura, t.fecha_compra, t.descripcion_compra, t.metodo, t.confianza, t.alcance, t.id,
        'Pedido borrado antes de tener número: ' || p_pedido_id
      from public.facturacion_linea_trazas t
      where t.borrador_id = v_borrador.id and t.anula_traza_id is null
        and not exists (select 1 from public.facturacion_linea_trazas a where a.anula_traza_id = t.id);
      update public.facturacion_borradores set estado = 'cancelled', origen = 'manual', pedido_wa_id = null,
        origen_referencia = concat_ws(' · ', origen_referencia, 'Pedido borrado: ' || p_pedido_id),
        motivo_bloqueo = 'El pedido se borró antes de tener número.'
      where id = v_borrador.id;
    else
      delete from public.facturacion_borradores where id = v_borrador.id;
    end if;
  end if;

  insert into public.pedidos_wa_borrados (pedido_id, cliente, fecha_reparto, lineas)
  select p_pedido_id, (select c.nombre from public.pedidos_wa_clientes c where c.id = v_pedido.cliente_id), v_pedido.fecha + 1,
    coalesce((select jsonb_agg(jsonb_build_object('producto', l.producto_normalizado, 'cantidad', l.cantidad, 'unidad', l.unidad) order by l.orden)
      from public.pedidos_wa_lineas l where l.pedido_id = p_pedido_id), '[]');
  -- Lo que «se le debía» por este pedido ya no se le debe.
  delete from public.incidencias i where i.origen_pedido_id = p_pedido_id and i.tipo = 'falta' and i.estado = 'pendiente';

  if v_pedido.estado <> 'cancelado' and v_pedido.fecha + 1 = (now() at time zone 'Europe/Madrid')::date
    and now() >= (v_pedido.fecha + 1 + time '04:00') at time zone 'Europe/Madrid' then
    -- Con el reparto en marcha se anula: deja de verse, y los pedidos de los demás no cambian de repartidor.
    delete from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id;
    update public.pedidos_wa set estado = 'cancelado' where id = p_pedido_id;
  else
    delete from public.pedidos_wa where id = p_pedido_id;
  end if;
end;
$$;
revoke all on function public.pedidos_wa_eliminar(uuid) from public, anon;
grant execute on function public.pedidos_wa_eliminar(uuid) to authenticated;
comment on function public.pedidos_wa_eliminar(uuid) is
  'Borra un pedido sin número (queda en pedidos_wa_borrados), libera sus lotes y su borrador. Con documento emitido no deja.';

-- Borrando directamente en la tabla se saltarían las reglas y el apunte: el equipo solo borra con la función.
create function public.pedidos_wa_borrado_protegido() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('authenticated', 'anon') and public.is_admin() is not true then
    raise exception 'los pedidos se borran desde «Eliminar pedido»' using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.pedidos_wa_borrado_protegido() from public, anon, authenticated;
create trigger pedidos_wa_01_borrado before delete on public.pedidos_wa
  for each row execute function public.pedidos_wa_borrado_protegido();

-- 2. Precio al añadir ---------------------------------------------------------------------------------------------
alter table public.pedidos_wa_lineas add column precio_puesto numeric
  check (precio_puesto > 0 and precio_puesto <= 999999 and scale(precio_puesto) <= 6);
comment on column public.pedidos_wa_lineas.precio_puesto is 'Precio escrito al añadir la venta; manda sobre el último cobrado. Nulo = el de siempre.';

-- Solo se escribe por «Añadir», que avisa a administración: nadie del equipo lo cambia directamente en la tabla.
create function public.pedidos_wa_precio_puesto_protegido() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('authenticated', 'anon') and public.is_admin() is not true
     and new.precio_puesto is distinct from (case when tg_op = 'UPDATE' then old.precio_puesto end) then
    raise exception 'el precio se pone desde «Pedidos»' using errcode = '42501';
  end if;
  -- El precio es de ese producto y esa unidad: si cambian, vuelve el de siempre.
  if tg_op = 'UPDATE' and new.precio_puesto is not distinct from old.precio_puesto
     and (lower(new.producto_normalizado), new.unidad) is distinct from (lower(old.producto_normalizado), old.unidad) then
    new.precio_puesto := null;
  end if;
  return new;
end;
$$;
revoke all on function public.pedidos_wa_precio_puesto_protegido() from public, anon, authenticated;
create trigger pedidos_wa_lineas_01_precio_puesto before insert or update on public.pedidos_wa_lineas
  for each row execute function public.pedidos_wa_precio_puesto_protegido();

do $mig$
declare v text; r text[];
begin
  foreach r slice 1 in array array[
    ['public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)', 'coalesce(a.precio, pm.precio) as precio_ajustado', 'coalesce(a.precio, pm.precio, pp.precio_puesto) as precio_ajustado'],
    ['public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)', 'when pm.precio is not null then pm.precio', E'when pm.precio is not null then pm.precio\n           when pp.precio_puesto is not null then pp.precio_puesto'],
    ['public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)', 'left join ajustes a on a.id = r.linea_id', E'left join ajustes a on a.id = r.linea_id\n    left join public.pedidos_wa_lineas pp on pp.id = r.linea_id'],
    ['public.pedidos_wa_nave_anadir(uuid,uuid,date,jsonb)', 'producto_raw, metodo, anadida_equipo)', 'producto_raw, metodo, anadida_equipo, precio_puesto)'],
    ['public.pedidos_wa_nave_anadir(uuid,uuid,date,jsonb)', '''manual'', true', '''manual'', true, (e.v->>''precio'')::numeric'],
    ['public.pedidos_wa_nave_anadir(uuid,uuid,date,jsonb)', E'  return v_id;\nend;', E'  perform public.pedidos_wa_avisar_precio_puesto(v_id, v_orden);\n  return v_id;\nend;']
  ] loop
    v := pg_get_functiondef(r[1]::regprocedure);
    if (length(v) - length(replace(v, r[2], ''))) / length(r[2]) <> 1 then raise exception '%: no encaja «%»', r[1], r[2]; end if;
    execute replace(v, r[2], r[3]);
  end loop;
end $mig$;

-- Lo que se le cobraría a ese cliente por un producto, con las mismas reglas que al pesar.
-- Se calcula sobre un pedido anulado que se deshace aquí mismo: no queda nada ni se mueve ninguna ruta.
create function public.pedidos_wa_precio_de_cliente(p_cliente_id uuid, p_producto text, p_unidad text)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_id uuid; l jsonb; v_precio numeric;
begin
  begin
    insert into public.pedidos_wa (cliente_id, fecha, texto_original, estado)
    values (p_cliente_id, (now() at time zone 'Europe/Madrid')::date + 1, 'Consulta de precio', 'cancelado') returning id into v_id;
    insert into public.pedidos_wa_lineas (pedido_id, orden, cantidad, unidad, producto_normalizado, producto_raw, metodo)
    values (v_id, 1, 1, p_unidad, btrim(p_producto), btrim(p_producto), 'manual');
    l := public.pedidos_wa_albaran_valorado_interno(v_id, null, false)->'lineas'->0;
    if not (l->>'sin_precio')::boolean then v_precio := nullif((l->>'precio')::numeric, 0); end if;
    raise exception using errcode = 'AO001', message = 'deshacer';
  exception when sqlstate 'AO001' then null;
  end;
  return v_precio;
end;
$$;
revoke all on function public.pedidos_wa_precio_de_cliente(uuid, text, text) from public, anon, authenticated;

create function public.pedidos_wa_nave_precio(p_pedido_id uuid, p_cliente_id uuid, p_producto text, p_unidad text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cliente uuid := p_cliente_id;
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if p_pedido_id is not null then select p.cliente_id into v_cliente from public.pedidos_wa p where p.id = p_pedido_id; end if;
  if v_cliente is null or btrim(coalesce(p_producto, '')) = '' or length(p_producto) > 120 or p_unidad is null then
    raise exception 'elige cliente y producto' using errcode = '22023';
  end if;
  return jsonb_build_object('precio', public.pedidos_wa_precio_de_cliente(v_cliente, p_producto, p_unidad),
    'medida', public.pedidos_wa_nave_medida(p_producto, p_unidad));
end;
$$;
revoke all on function public.pedidos_wa_nave_precio(uuid, uuid, text, text) from public, anon;
grant execute on function public.pedidos_wa_nave_precio(uuid, uuid, text, text) to authenticated;

-- Igual que al pesar: si el precio lo pone el equipo, administración recibe el aviso.
create function public.pedidos_wa_avisar_precio_puesto(p_pedido_id uuid, p_desde integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_avisos text; v_cliente uuid; v_nombre text;
begin
  if public.is_admin() is true then return; end if;
  if not exists (select 1 from public.pedidos_wa_lineas l where l.pedido_id = p_pedido_id and l.orden > p_desde and l.precio_puesto is not null) then return; end if;
  select c.id, c.nombre into v_cliente, v_nombre from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id where p.id = p_pedido_id;
  select string_agg(format('%s %sa %s €', x.producto_normalizado, 'de ' || replace(trim_scale(x.antes)::text, '.', ',') || ' ', replace(trim_scale(x.precio_puesto)::text, '.', ',')), ' · ')
    into v_avisos
  from (select l.producto_normalizado, l.precio_puesto, public.pedidos_wa_precio_de_cliente(v_cliente, l.producto_normalizado, l.unidad) as antes
    from public.pedidos_wa_lineas l where l.pedido_id = p_pedido_id and l.orden > p_desde and l.precio_puesto is not null) x
  where x.antes is distinct from x.precio_puesto;
  if v_avisos is null then return; end if;
  insert into public.notificaciones (audience, empleado_id, tipo, titulo, cuerpo, payload, expires_at)
  select 'admin', e.id, 'precio_equipo', 'Precio puesto en Pedidos: ' || coalesce(v_nombre, ''),
    coalesce(nullif(btrim(e.alias), ''), e.nombre, 'El equipo') || ' ha puesto ' || v_avisos, jsonb_build_object('pedido_id', p_pedido_id), now() + interval '7 days'
  from (select 1) uno left join public.empleados e on e.user_id = auth.uid() limit 1;
end;
$$;
revoke all on function public.pedidos_wa_avisar_precio_puesto(uuid, integer) from public, anon, authenticated;
