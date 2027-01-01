-- Para administración: qué pedidos han cambiado de manos ese día y quién lo hizo.
create function public.pedidos_wa_reparto_cambios_dia(p_fecha date)
returns table (id bigint, cuando text, cliente text, de text, a text, por text)
language sql stable set search_path to 'public' as $$
  select x.id, to_char(x.cuando at time zone 'Europe/Madrid', 'HH24:MI'), c.nombre, d.nombre, n.nombre, coalesce(q.nombre, pr.display_name)
  from public.pedidos_wa_reparto_cambios x
  join public.pedidos_wa p on p.id = x.pedido_id
  join public.pedidos_wa_clientes c on c.id = p.cliente_id
  left join public.empleados d on d.id = x.de
  left join public.empleados n on n.id = x.a
  left join public.empleados q on q.user_id = x.por
  left join public.profiles pr on pr.id = x.por
  where p.fecha = p_fecha - 1
  order by x.id desc
$$;
revoke all on function public.pedidos_wa_reparto_cambios_dia(date) from public, anon;
grant execute on function public.pedidos_wa_reparto_cambios_dia(date) to authenticated;
