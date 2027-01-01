-- Lote antes de pesar, o en pedidos sin borrador.
do $$ declare f text; n text; begin
  -- Antes de pesar, o sin borrador: la compra más reciente de las dos, y nada si tiene más de 15 días.
  f := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno'::regproc);
  n := replace(f, 'when r.wa_proveedor is not null then', 'when greatest(r.wa_fecha_compra, r.holded_fecha_compra) < (select cli.fecha_pedido from cliente cli) - 14 then null
      when r.wa_proveedor is not null and r.wa_fecha_compra >= coalesce(r.holded_fecha_compra, r.wa_fecha_compra) then');
  if n = f then raise exception 'pedidos_wa_resolver_completo_interno ha cambiado'; end if;
  execute n;
end $$;
