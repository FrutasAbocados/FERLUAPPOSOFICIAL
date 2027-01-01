-- Quién lleva cada pedido, según el día (Luis, 1-1-2027): ningún cliente tiene repartidor fijo.
-- Con los que trabajan ese día se llena primero la ruta de Álvaro Gómez, luego la de Adrián y lo que quede va a Raúl.
-- «Llena» son 8 paradas; si no caben, se reparten por igual. Para elegir cuáles, cuenta qué clientes han ido juntos y
-- con quién en los últimos 45 días (lo reciente pesa más; lo que administración corrige, el triple).
-- Medido con 25 días de diciembre: 77,7 % de las paradas con quien las llevó (78,2 % la regla anterior, por cliente).
-- Reparten solos los de `orden` 1 a 3 en `empleados`; los de 4 en adelante (Alex y los socios), solo si se les pone a mano.

update public.empleados e set orden = o.orden
from (values ('Alvaro Gomez', 1), ('Adrian Torres', 2), ('Raul Pedros', 3)) o(nombre, orden)
where e.nombre = o.nombre and e.activo;

create or replace function public.pedidos_wa_repartidor_del_dia(p_fecha_reparto date)
returns table (pedido_id uuid, empleado_id uuid)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  c_llena constant int := 8;
  v_ids uuid[]; v_equipo uuid[]; v_de int[];  -- v_de: posición en el equipo de quien lleva cada pedido
  v_con numeric[];                            -- veces de cada pedido con cada uno: (pedido - 1) * k + persona
  v_juntos numeric[]; v_ambos numeric[];      -- veces en la misma ruta y veces los dos ese día: (a - 1) * n + b
  v_s numeric[]; v_b numeric[]; v_llevan int[]; v_tarde boolean[];
  n int; k int; v_tope int; v_toca int; v_mejor int; v_nota numeric; v_max numeric; v_tot numeric;
  f int; d int; i int; x int;
begin
  -- Lo puesto a mano manda.
  return query select p.id, p.repartidor_empleado_id from public.pedidos_wa p
    where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado' and p.repartidor_empleado_id is not null;

  -- Si aún no hay turnos puestos para ese día, cuentan todos.
  select array_agg(e.id order by e.orden, e.id) into v_equipo
  from public.empleados e left join public.turnos t on t.empleado_id = e.id and t.fecha = p_fecha_reparto
  where e.activo and e.orden between 1 and 3
    and (not exists (select 1 from public.turnos o where o.fecha = p_fecha_reparto)
      or coalesce(t.tipo::text not in ('vacaciones', 'libre'), false));
  k := coalesce(cardinality(v_equipo), 0);

  -- Lo que entra con el reparto en marcha (desde las 4:00) se coloca el último, para no mover lo que ya está repartido.
  select array_agg(p.id order by h.tarde, p.created_at, p.id), array_agg(h.tarde order by h.tarde, p.created_at, p.id),
    array_agg(coalesce(array_position(v_equipo, p.repartidor_empleado_id), 0) order by h.tarde, p.created_at, p.id)
  into v_ids, v_tarde, v_de
  from public.pedidos_wa p
  cross join lateral (select p.created_at >= (p_fecha_reparto + time '04:00') at time zone 'Europe/Madrid' as tarde) h
  where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'
    and (p.repartidor_empleado_id is null or p.repartidor_empleado_id = any (v_equipo));
  n := coalesce(cardinality(v_ids), 0);
  if n = 0 then return; end if;

  if k > 0 then
    with hoy as (
      select u.i, coalesce(c.holded_contact_id, c.id::text) as clave
      from unnest(v_ids) with ordinality u(id, i) join public.pedidos_wa p on p.id = u.id join public.pedidos_wa_clientes c on c.id = p.cliente_id
    ), hechas as (
      select j.id::text as ruta, j.fecha as dia, j.empleado_id, l.contact_id as clave, power(0.5, (p_fecha_reparto - j.fecha) / 15.0) as peso
      from public.repartos_jornada j join public.repartos_jornada_lineas l on l.jornada_id = j.id
      where j.fecha >= p_fecha_reparto - 45 and j.fecha < p_fecha_reparto
        and not coalesce(l.cobro_anterior, false) and l.contact_id is not null
      group by j.id, j.fecha, j.empleado_id, l.contact_id
      union all
      select p.fecha || '|' || p.repartidor_empleado_id, p.fecha + 1, p.repartidor_empleado_id, coalesce(c.holded_contact_id, c.id::text),
        3 * power(0.5, (p_fecha_reparto - 1 - p.fecha) / 15.0)
      from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
      where p.fecha >= p_fecha_reparto - 46 and p.fecha < p_fecha_reparto - 1 and p.estado <> 'cancelado'
        and p.repartidor_empleado_id is not null
      group by p.fecha, p.repartidor_empleado_id, coalesce(c.holded_contact_id, c.id::text)
    ), mias as materialized (
      select h.i, r.ruta, r.dia, r.empleado_id, r.peso from hoy h join hechas r on r.clave = h.clave
    ), con as (
      select m.i, array_position(v_equipo, m.empleado_id) as quien, sum(m.peso) as peso from mias m group by 1, 2
    ), parejas as (
      select a.i as a, b.i as b, sum(a.peso) filter (where a.ruta = b.ruta) as juntos, sum(a.peso) as ambos
      from mias a join mias b on b.dia = a.dia and b.i <> a.i group by 1, 2
    )
    select
      (select array_agg(coalesce(c.peso, 0) order by g.i, q.q) from generate_series(1, n) g(i) cross join generate_series(1, k) q(q)
        left join con c on c.i = g.i and c.quien = q.q),
      (select array_agg(coalesce(p.juntos, 0) order by g.a, t.b) from generate_series(1, n) g(a) cross join generate_series(1, n) t(b)
        left join parejas p on p.a = g.a and p.b = t.b),
      (select array_agg(coalesce(p.ambos, 0) order by g.a, t.b) from generate_series(1, n) g(a) cross join generate_series(1, n) t(b)
        left join parejas p on p.a = g.a and p.b = t.b)
    into v_con, v_juntos, v_ambos;

    for f in 0..1 loop  -- primero lo que entró a su hora, después lo de última hora
      v_toca := case when f = 0 then (select count(*) from unnest(v_tarde) t(t) where not t.t) else n end;
      v_tope := greatest(c_llena, ceil(v_toca / k::numeric));
      for d in 1..k loop
        v_s := array_fill(0::numeric, array[n]); v_b := v_s;
        v_llevan := array(select g.i from generate_series(1, n) g(i) where v_de[g.i] = d);
        foreach x in array v_llevan loop
          for i in 1..n loop v_s[i] := v_s[i] + v_juntos[(i - 1) * n + x]; v_b[i] := v_b[i] + v_ambos[(i - 1) * n + x]; end loop;
        end loop;
        while d = k or cardinality(v_llevan) < v_tope loop
          v_mejor := null; v_max := null;
          for i in 1..v_toca loop
            continue when v_de[i] <> 0;
            v_tot := 0;  -- se compara con quienes quedan por llenar
            for x in d..k loop v_tot := v_tot + v_con[(i - 1) * k + x]; end loop;
            v_nota := (v_con[(i - 1) * k + d] + 0.5 / (k - d + 1)) / (v_tot + 0.5);
            if cardinality(v_llevan) > 0 then v_nota := v_nota + 0.5 * (v_s[i] + 0.5) / (v_b[i] + 1); end if;
            if v_max is null or v_nota > v_max then v_max := v_nota; v_mejor := i; end if;
          end loop;
          exit when v_mejor is null;
          v_de[v_mejor] := d; v_llevan := v_llevan || v_mejor;
          for i in 1..n loop v_s[i] := v_s[i] + v_juntos[(i - 1) * n + v_mejor]; v_b[i] := v_b[i] + v_ambos[(i - 1) * n + v_mejor]; end loop;
        end loop;
      end loop;
    end loop;
  end if;

  return query select p.id, v_equipo[v_de[u.i]]
    from unnest(v_ids) with ordinality u(id, i) join public.pedidos_wa p on p.id = u.id
    where p.repartidor_empleado_id is null;
end;
$$;
revoke all on function public.pedidos_wa_repartidor_del_dia(date) from public, anon, authenticated;
