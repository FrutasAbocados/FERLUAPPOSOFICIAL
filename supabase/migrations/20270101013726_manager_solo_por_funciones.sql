-- Las cuentas de Manager solo se escriben por sus funciones y por el servidor, nunca directamente desde una sesión.
revoke insert, update, delete, truncate on public.manager_facturas, public.manager_lineas from anon, authenticated;
create or replace function public.manager_facturas_delete(p_ids text[])
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_deleted integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin_full') then
    raise exception 'Solo admin_full puede eliminar facturas';
  end if;
  if exists (select 1 from unnest(p_ids) x where x like 'ao-%' or x like 'aoc-%') then
    raise exception 'lo hecho en la app no se borra aquí: las ventas se corrigen en Facturación y las compras en Pedidos' using errcode = '42501';
  end if;
  delete from public.manager_facturas where id = any(p_ids);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
