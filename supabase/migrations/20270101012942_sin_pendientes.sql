-- «Confirmar» mandaba el pedido a Holded. Con la facturación propia no hace nada útil, pero un pedido sin confirmar se podía
-- pesar y salía SIN factura. Ya no hay pedidos pendientes: entran confirmados, los meta quien los meta.
create function public.pedidos_wa_sin_pendientes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'pendiente' and public.facturacion_emision_propia_activa() then new.estado := 'confirmado'; end if;
  return new;
end;
$$;
revoke all on function public.pedidos_wa_sin_pendientes() from public, anon, authenticated;
create trigger pedidos_wa_01_sin_pendientes before insert or update of estado on public.pedidos_wa
  for each row execute function public.pedidos_wa_sin_pendientes();
update public.pedidos_wa set estado = 'confirmado'
where estado = 'pendiente' and fecha >= date '2026-12-31' and public.facturacion_emision_propia_activa();
