-- El cierre también vale para quien escriba en las tablas sin pasar por las funciones de «Pedidos».
create function public.pedidos_wa_cerrado_solo_admin()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_id uuid; v_f date;
begin
  if auth.uid() is null or public.is_admin() is true then return coalesce(new, old); end if;
  if tg_table_name = 'pedidos_wa' then
    if tg_op = 'UPDATE' and new.fecha is distinct from old.fecha then
      raise exception 'el día de un pedido solo lo cambia administración' using errcode = '42501';
    end if;
    v_id := case when tg_op <> 'INSERT' then old.id end;
    v_f := case when tg_op = 'INSERT' then new.fecha else old.fecha end;
  else
    if tg_op = 'UPDATE' and new.pedido_id is distinct from old.pedido_id then
      raise exception 'una línea no se pasa a otro pedido' using errcode = '42501';
    end if;
    v_id := case when tg_op = 'INSERT' then new.pedido_id else old.pedido_id end;
    select p.fecha into v_f from public.pedidos_wa p where p.id = v_id;
  end if;
  v_f := v_f + 1;
  -- Lo de mañana no puede estar cerrado: así meter un pedido no paga el cálculo de la ruta.
  if v_f is null or v_f > v_hoy then return coalesce(new, old); end if;
  if v_f < v_hoy or (v_id is not null and not public.pedidos_wa_nave_en_ventana(v_id)) then
    raise exception 'este reparto ya está cerrado: lo corrige administración' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.pedidos_wa_cerrado_solo_admin() from public, anon, authenticated;
create trigger pedidos_wa_00_cerrado before insert or update or delete on public.pedidos_wa
  for each row execute function public.pedidos_wa_cerrado_solo_admin();
create trigger pedidos_wa_lineas_00_cerrado before insert or update or delete on public.pedidos_wa_lineas
  for each row execute function public.pedidos_wa_cerrado_solo_admin();
