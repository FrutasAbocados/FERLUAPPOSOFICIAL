-- Manager podía borrar de sus cuentas una factura propia, que seguía emitida: dejaba de contar en Manager y en Cobros.
create or replace function public.manager_facturas_delete(p_ids text[])
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_deleted integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin_full') then
    raise exception 'Solo admin_full puede eliminar facturas';
  end if;
  if exists (select 1 from unnest(p_ids) x where x like 'ao-%') then
    raise exception 'las facturas y albaranes de la app no se borran: se corrigen en Facturación' using errcode = '42501';
  end if;
  delete from public.manager_facturas where id = any(p_ids);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
