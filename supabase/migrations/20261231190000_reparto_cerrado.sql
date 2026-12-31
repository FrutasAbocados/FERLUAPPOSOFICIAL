-- El equipo no toca un reparto cerrado: cuando quien lo lleva ha enviado su cierre, o cuando ha pasado el día.
-- Antes había un día de margen y se podía cambiar un pedido ya cerrado (Luis, 31-12-2026). Administración sí corrige.
create function public.pedidos_wa_reparto_cerrado(p_fecha_reparto date, p_empleado_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_fecha_reparto < (now() at time zone 'Europe/Madrid')::date
    or exists (select 1 from public.repartos_jornada j where j.fecha = p_fecha_reparto and j.empleado_id = p_empleado_id
      and (j.enviado_at is not null or j.revisado))
$$;
revoke all on function public.pedidos_wa_reparto_cerrado(date, uuid) from public, anon, authenticated;

create or replace function public.pedidos_wa_nave_en_ventana(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pedidos_wa p
    left join lateral (select x.empleado_id from public.pedidos_wa_ruta_del_dia(p.fecha + 1) x where x.pedido_id = p.id) r on true
    where p.id = p_pedido_id and p.fecha + 1 <= (now() at time zone 'Europe/Madrid')::date + 1
      and not public.pedidos_wa_reparto_cerrado(p.fecha + 1, r.empleado_id));
$$;

do $parches$
declare
  c record; v_def text; v_nueva text;
begin
  for c in select * from (values
    ('public.pedidos_wa_nave_guardar(uuid, jsonb, integer)',
      'este pedido es de hace días: lo corrige administración en Facturación', 'este reparto ya está cerrado: lo corrige administración'),
    ('public.pedidos_wa_nave_linea(uuid, text)',
      'solo se pueden tocar pedidos que se reparten hoy o mañana', 'este reparto ya está cerrado: lo corrige administración'),
    ('public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb)',
      'solo se pueden tocar pedidos que se reparten hoy o mañana', 'este reparto ya está cerrado: lo corrige administración'),
    ('public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb)',
      'not between v_hoy - 1 and v_hoy + 1', 'not between v_hoy and v_hoy + 1'),
    ('public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb)',
      'solo se pueden añadir ventas de ayer, hoy o mañana', 'solo se pueden añadir ventas de hoy o mañana'),
    -- Una venta nueva tampoco entra en la ruta de quien ya cerró.
    ('public.pedidos_wa_nave_anadir(uuid, uuid, date, jsonb)',
      E'    returning id into v_id;\n  else', E'    returning id into v_id;\n    if public.is_admin() is not true and not public.pedidos_wa_nave_en_ventana(v_id) then\n      raise exception ''este reparto ya está cerrado: lo corrige administración'' using errcode = ''42501'';\n    end if;\n  else'),
    ('public.pedidos_wa_nave_listar(date)',
      '''documento'', d.numero,', '''cerrado'', public.pedidos_wa_reparto_cerrado(p_fecha_reparto, r.empleado_id), ''documento'', d.numero,')
  ) v(f, antes, despues) loop
    v_def := pg_get_functiondef(c.f::regprocedure);
    v_nueva := replace(v_def, c.antes, c.despues);
    if v_nueva = v_def then raise exception '% cambió: no se encuentra «%»', c.f, c.antes; end if;
    execute v_nueva;
  end loop;
end;
$parches$;
