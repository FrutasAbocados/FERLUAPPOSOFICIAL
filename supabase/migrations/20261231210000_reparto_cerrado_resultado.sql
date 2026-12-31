-- También cuenta cómo queda el pedido: ni uno nuevo ni uno anulado que se reactiva entran en un reparto ya cerrado.
create function public.pedidos_wa_cerrado_resultado()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() is true or new.estado = 'cancelado'
    or new.fecha + 1 > (now() at time zone 'Europe/Madrid')::date then return null; end if;
  if not public.pedidos_wa_nave_en_ventana(new.id) then
    raise exception 'este reparto ya está cerrado: lo corrige administración' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function public.pedidos_wa_cerrado_resultado() from public, anon, authenticated;
create trigger pedidos_wa_zz_cerrado_resultado after insert or update on public.pedidos_wa
  for each row execute function public.pedidos_wa_cerrado_resultado();
