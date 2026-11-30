-- Vacaciones: cada cupo anual puede bonificar los festivos trabajados.
alter table public.trabajadores_vacaciones_cupos_anuales
  add column if not exists bonifica_festivos_trabajados boolean not null default false;

alter table public.empleados
  add column if not exists participa_vacaciones boolean not null default true;

insert into public.trabajadores_vacaciones_cupos_anuales (
  empleado_id, anio, dias_anuales, nota, bonifica_festivos_trabajados
)
select distinct v.empleado_id, 2027, 30, 'Cupo base de vacaciones de 2027', true
from public.trabajadores_vacaciones v
where v.nota = 'Sorteo de vacaciones 2027 · 30/11/2026'
  and v.fecha_inicio >= date '2027-01-01' and v.fecha_fin < date '2028-01-01'
on conflict (empleado_id, anio) do update
  set dias_anuales = excluded.dias_anuales,
      bonifica_festivos_trabajados = excluded.bonifica_festivos_trabajados,
      updated_at = now();

update public.empleados
set participa_vacaciones = false
where nombre = 'Repartidor extra' and user_id is null and participa_vacaciones;

-- Calendario laboral de Málaga de 2027:
-- https://www.juntadeandalucia.es/boja/2026/84/1
-- https://www.malaga.eu/la-ciudad/dias-festivos/
insert into public.trabajadores_festivos_catalogo (fecha, nombre, ambito) values
  ('2027-01-01', 'Año Nuevo', 'nacional'),
  ('2027-01-06', 'Reyes', 'andalucia'),
  ('2027-03-01', 'Día de Andalucía', 'andalucia'),
  ('2027-03-25', 'Jueves Santo', 'andalucia'),
  ('2027-03-26', 'Viernes Santo', 'nacional'),
  ('2027-05-01', 'Fiesta del Trabajo', 'nacional'),
  ('2027-08-16', 'Asunción de la Virgen', 'nacional'),
  ('2027-08-19', 'Incorporación de Málaga a la Corona de Castilla', 'malaga'),
  ('2027-09-08', 'Virgen de la Victoria', 'malaga'),
  ('2027-10-12', 'Fiesta Nacional', 'nacional'),
  ('2027-11-01', 'Todos los Santos', 'nacional'),
  ('2027-12-06', 'Día de la Constitución', 'nacional'),
  ('2027-12-08', 'Inmaculada Concepción', 'nacional'),
  ('2027-12-25', 'Navidad', 'nacional')
on conflict (fecha) do nothing;

create or replace function public.trabajadores_vacaciones_resumen_anual(p_anio integer default null)
returns table (
  empleado_id uuid, nombre text, pack smallint, dias_anuales integer,
  festivos_no_trabajados integer, dias_descontados_festivos integer,
  dias_anuales_efectivos integer, disfrutados bigint, aprobados bigint,
  pendientes bigint, restantes integer
)
language sql stable security invoker set search_path to 'public'
as $function$
  with anio as (
    select coalesce(p_anio, extract(year from current_date)::int) as y
  ), agg as (
    select
      v.empleado_id,
      sum(v.dias) filter (where v.estado = 'disfrutado') as disfrutados,
      sum(v.dias) filter (where v.estado = 'aprobado') as aprobados,
      sum(v.dias) filter (where v.estado = 'pendiente') as pendientes
    from public.trabajadores_vacaciones v
    cross join anio a
    where extract(year from v.fecha_inicio) = a.y
    group by v.empleado_id
  ), fest as (
    select
      m.empleado_id,
      count(*) filter (where m.trabajado)::int as trabajados,
      count(*) filter (where not m.trabajado)::int as no_trabajados
    from public.trabajadores_festivos_marcados m
    cross join anio a
    where extract(year from m.fecha) = a.y
    group by m.empleado_id
  ), cfg as (
    select
      e.id,
      e.nombre,
      e.pack,
      coalesce(
        c.dias_anuales,
        round(
          (case e.pack when 1 then 60 when 2 then 48 else 0 end)
          * coalesce(e.jornada_factor, 1)
        )::int
      ) as dias_anuales,
      case when e.vacaciones_descuenta_festivos and not coalesce(c.bonifica_festivos_trabajados, false)
        then coalesce(f.no_trabajados, 0) else 0
      end as festivos_descontables,
      case when c.bonifica_festivos_trabajados
        then coalesce(f.trabajados, 0) * 2 else 0
      end as dias_bonificados
    from public.empleados e
    cross join anio a
    left join public.trabajadores_vacaciones_cupos_anuales c
      on c.empleado_id = e.id and c.anio = a.y
    left join fest f on f.empleado_id = e.id
    where e.activo and e.participa_vacaciones
  ), calc as (
    select
      c.*,
      c.festivos_descontables * 2 as dias_descontados,
      c.dias_anuales + c.dias_bonificados - c.festivos_descontables * 2 as dias_efectivos
    from cfg c
  )
  select
    c.id,
    c.nombre,
    c.pack,
    c.dias_anuales,
    c.festivos_descontables,
    c.dias_descontados,
    c.dias_efectivos,
    coalesce(g.disfrutados, 0),
    coalesce(g.aprobados, 0),
    coalesce(g.pendientes, 0),
    c.dias_efectivos - coalesce(g.disfrutados, 0)::int - coalesce(g.aprobados, 0)::int
  from calc c
  left join agg g on g.empleado_id = c.id
  order by c.nombre;
$function$;

create or replace function public.trabajadores_festivos_lista_anio(p_anio integer default null)
returns table (
  fecha date, nombre text, ambito text, empleado_id uuid,
  empleado_nombre text, trabajado boolean, notas text, marca_id uuid
)
language sql stable security invoker set search_path to 'public'
as $function$
  select
    c.fecha, c.nombre, c.ambito, e.id, e.nombre, m.trabajado, m.notas, m.id
  from public.trabajadores_festivos_catalogo c
  cross join public.empleados e
  left join public.trabajadores_festivos_marcados m
    on m.empleado_id = e.id and m.fecha = c.fecha
  where e.activo and e.participa_vacaciones
    and extract(year from c.fecha) = coalesce(p_anio, extract(year from current_date)::int)
  order by c.fecha, e.nombre;
$function$;
