-- La hoja de ruta se hace sola al entrar el pedido (Luis, 31-12-2026): quién lo lleva, en qué orden y a qué hora aproximada.
-- El orden se aprende de las rutas reales de los últimos 45 días (cierres de los repartidores) y de las que ordenó
-- administración, que cuentan el triple; lo reciente pesa más. No se usa la hora de la ficha del cliente: está vieja.
-- Medido con diciembre: 81 % de las parejas de paradas en su orden, 64 % con la hora de la ficha.
-- Lo que administración mueve o la hora que escribe manda, y lo que entra después se coloca en su sitio.

create or replace function public.pedidos_wa_ruta_minutos(p_hora text)
returns int language sql immutable set search_path = public
as $$
  select case when btrim(p_hora) ~ '^([01]?\d|2[0-3]):[0-5]\d$'
    then split_part(btrim(p_hora), ':', 1)::int * 60 + split_part(btrim(p_hora), ':', 2)::int end;
$$;
revoke all on function public.pedidos_wa_ruta_minutos(text) from public, anon, authenticated;

create or replace function public.pedidos_wa_ruta_del_dia(p_fecha_reparto date)
returns table (pedido_id uuid, empleado_id uuid, orden int, hora text, hora_aprox boolean)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_pref jsonb;           -- «a|b» → de 0 a 1, cuánto conviene que «a» vaya antes que «b»
  v_grupo record; x record;
  v_ruta uuid[]; v_horas jsonb;
  v_coste numeric; v_mejor numeric; v_sitio int; v_paso int; v_t int; v_fija int; v_sig int; v_huecos int;
  i int; j int; n int;
begin
  with hoy as (
    select p.id, coalesce(c.holded_contact_id, c.id::text) as clave
    from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
  ), hechas as (
    select j.id::text as ruta, l.contact_id as clave, min(l.orden) as orden,
      power(0.5, (p_fecha_reparto - j.fecha) / 15.0) as peso
    from public.repartos_jornada j join public.repartos_jornada_lineas l on l.jornada_id = j.id
    where j.fecha >= p_fecha_reparto - 45 and j.fecha < p_fecha_reparto
      and not coalesce(l.cobro_anterior, false) and l.contact_id is not null
    group by j.id, l.contact_id, j.fecha
    union all
    select p.fecha || '|' || p.repartidor_empleado_id, coalesce(c.holded_contact_id, c.id::text), min(p.override_orden),
      3 * power(0.5, (p_fecha_reparto - 1 - p.fecha) / 15.0)
    from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
    where p.fecha >= p_fecha_reparto - 46 and p.fecha < p_fecha_reparto - 1 and p.estado <> 'cancelado'
      and p.override_orden is not null and p.repartidor_empleado_id is not null
    group by p.fecha, p.repartidor_empleado_id, coalesce(c.holded_contact_id, c.id::text)
  ), puestos as (
    select h.*, rank() over (partition by h.ruta order by h.orden) - 1 as puesto, count(*) over (partition by h.ruta) as paradas
    from hechas h
  ), medias as (
    select q.clave, sum(q.peso * q.puesto / (q.paradas - 1)) / sum(q.peso) as media
    from puestos q where q.paradas > 1 group by q.clave
  ), parejas as (
    select a.clave as antes, b.clave as despues, sum(a.peso) as veces
    from puestos a join puestos b on b.ruta = a.ruta and a.puesto < b.puesto
    where a.clave in (select h.clave from hoy h) and b.clave in (select h.clave from hoy h)
    group by a.clave, b.clave
  )
  select jsonb_object_agg(a.id || '|' || b.id,
    (coalesce(ab.veces, 0) + 0.5 + 0.98 * least(0.5, greatest(-0.5, coalesce(mb.media, 0.5) - coalesce(ma.media, 0.5))))
      / (coalesce(ab.veces, 0) + coalesce(ba.veces, 0) + 1))
    || coalesce(jsonb_object_agg(a.id || '|', coalesce(ma.media, 0.5)), '{}')
  into v_pref
  from hoy a cross join hoy b
  left join medias ma on ma.clave = a.clave
  left join medias mb on mb.clave = b.clave
  left join parejas ab on ab.antes = a.clave and ab.despues = b.clave
  left join parejas ba on ba.antes = b.clave and ba.despues = a.clave;

  for v_grupo in
    select r.empleado_id, count(*)::int as paradas
    from public.pedidos_wa_repartidor_del_dia(p_fecha_reparto) r group by r.empleado_id
  loop
    n := 0;
    v_paso := case when v_grupo.paradas > 1 then least(35, greatest(15, round(190.0 / (v_grupo.paradas - 1) / 5) * 5)) else 30 end;
    v_ruta := '{}'; v_horas := '{}';
    -- Primero lo ordenado a mano, luego lo automático y al final lo que solo tiene hora puesta.
    for x in
      select p.id, p.override_orden, public.pedidos_wa_ruta_minutos(p.override_horario) as minutos,
        coalesce(p.override_salida, 'PRIMERA') = 'SEGUNDA' as segunda
      from public.pedidos_wa_repartidor_del_dia(p_fecha_reparto) r join public.pedidos_wa p on p.id = r.pedido_id
      where r.empleado_id is not distinct from v_grupo.empleado_id
      order by p.override_orden is null, p.override_orden, public.pedidos_wa_ruta_minutos(p.override_horario) nulls first,
        (v_pref->>(p.id || '|'))::numeric, p.id
    loop
      if x.minutos is not null then v_horas := v_horas || jsonb_build_object(x.id::text, x.minutos); end if;
      v_sitio := n;
      if x.override_orden is null and x.minutos is not null then
        v_sitio := 0;
        for i in 1..n loop
          exit when coalesce((v_horas->>(v_ruta[i]::text))::int, 540 + (i - 1) * v_paso) >= x.minutos;
          v_sitio := i;
        end loop;
      elsif x.override_orden is null then
        v_mejor := null;
        for i in 0..n loop
          v_coste := 0;
          for j in 1..n loop
            v_coste := v_coste + (v_pref->>(case when j <= i then x.id || '|' || v_ruta[j] else v_ruta[j] || '|' || x.id end))::numeric;
          end loop;
          if v_mejor is null or v_coste <= v_mejor then v_mejor := v_coste; v_sitio := i; end if;
        end loop;
      end if;
      v_ruta := v_ruta[1:v_sitio] || x.id || v_ruta[v_sitio + 1:n];
      n := n + 1;
    end loop;
    -- La segunda salida, detrás.
    select array_agg(u.id order by coalesce(p.override_salida, 'PRIMERA') = 'SEGUNDA', u.k) into v_ruta
    from unnest(v_ruta) with ordinality u(id, k) join public.pedidos_wa p on p.id = u.id;

    -- Hora: la escrita a mano o, si no, una aproximada desde las 9:00 que respeta la siguiente fija.
    v_t := null;
    for i in 1..n loop
      v_fija := (v_horas->>(v_ruta[i]::text))::int;
      if v_fija is not null then
        v_t := v_fija;
      else
        v_sig := null; v_huecos := 0;
        for j in i + 1..n loop
          v_huecos := v_huecos + 1;
          v_sig := (v_horas->>(v_ruta[j]::text))::int;
          exit when v_sig is not null;
        end loop;
        if v_t is null then
          v_t := case when v_sig is null then 540 else least(540, v_sig - v_huecos * v_paso) end;
        elsif v_sig is null or v_sig <= v_t then
          v_t := greatest(540, v_t + v_paso);
        else
          v_t := v_t + least(v_paso, (v_sig - v_t) / (v_huecos + 1));
        end if;
      end if;
      v_t := greatest(0, least(1435, v_t));
      pedido_id := v_ruta[i]; empleado_id := v_grupo.empleado_id; orden := i;
      hora_aprox := v_fija is null;
      hora := to_char(make_time(v_t / 60, case when v_fija is null then v_t % 60 / 5 * 5 else v_t % 60 end, 0), 'FMHH24:MI');
      return next;
    end loop;
  end loop;
end;
$$;
revoke all on function public.pedidos_wa_ruta_del_dia(date) from public, anon, authenticated;

-- Administración deja la ruta de una persona como la ha puesto: fija orden y repartidor, y enseña a la regla.
create or replace function public.pedidos_wa_ruta_ordenar(p_fecha_reparto date, p_empleado_id uuid, p_pedidos uuid[], p_movido uuid default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if public.is_admin() is not true then
    raise exception 'solo administración puede cambiar la ruta' using errcode = '42501';
  end if;
  if not exists (select 1 from public.empleados e where e.id = p_empleado_id and e.activo) then
    raise exception 'ese trabajador no está activo' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_pedidos), 0) = 0 or (select count(distinct p.id) from public.pedidos_wa p
      where p.id = any (p_pedidos) and p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado') <> cardinality(p_pedidos) then
    raise exception 'la ruta acaba de cambiar: vuelve a ordenarla' using errcode = '40001';
  end if;
  update public.pedidos_wa p
  set override_orden = u.k, repartidor_empleado_id = p_empleado_id,
    -- Si la hora escrita del que se mueve ya no cuadra con sus vecinos, vuelve a ser aproximada.
    override_horario = case when p.id = p_movido and exists (
        select 1 from unnest(p_pedidos) with ordinality v(id, k) join public.pedidos_wa o on o.id = v.id
        where v.id <> p.id and sign(v.k - u.k) * (public.pedidos_wa_ruta_minutos(o.override_horario) - public.pedidos_wa_ruta_minutos(p.override_horario)) < 0
      ) then null else p.override_horario end
  from unnest(p_pedidos) with ordinality u(id, k)
  where p.id = u.id;
end;
$$;
revoke all on function public.pedidos_wa_ruta_ordenar(date, uuid, uuid[], uuid) from public, anon;
grant execute on function public.pedidos_wa_ruta_ordenar(date, uuid, uuid[], uuid) to authenticated;

-- El equipo puede editar pedidos: que la ruta la mueva solo administración se asegura aquí y no solo en la pantalla.
-- Con Holded todavía encendido no se toca nada: la hoja antigua sigue como estaba.
create or replace function public.pedidos_wa_repartidor_solo_admin()
returns trigger language plpgsql set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() is true then return new; end if;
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
end;
$$;

-- El puesto que tenía en la ruta de otro no vale en la nueva.
create or replace function public.pedidos_wa_nave_asignar(p_pedido_id uuid, p_empleado_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if public.is_admin() is not true then
    raise exception 'solo administración puede cambiar el repartidor' using errcode = '42501';
  end if;
  if p_empleado_id is not null and not exists (
    select 1 from public.empleados e where e.id = p_empleado_id and e.activo
  ) then
    raise exception 'ese trabajador no está activo' using errcode = '22023';
  end if;
  update public.pedidos_wa set repartidor_empleado_id = p_empleado_id,
    override_orden = case when repartidor_empleado_id is not distinct from p_empleado_id then override_orden end
  where id = p_pedido_id;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
end;
$$;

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
      'salida', coalesce(p.override_salida, 'PRIMERA'),
      'horario', r.hora, 'horario_aprox', r.hora_aprox,
      'orden', r.orden, 'orden_manual', p.override_orden is not null,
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
    ) order by e.orden nulls last, e.id, r.orden)
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    left join public.pedidos_wa_nave n on n.pedido_id = p.id
    left join public.facturacion_documentos d on d.pedido_wa_id = p.id
    left join public.pedidos_wa_ruta_del_dia(p_fecha_reparto) r on r.pedido_id = p.id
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
