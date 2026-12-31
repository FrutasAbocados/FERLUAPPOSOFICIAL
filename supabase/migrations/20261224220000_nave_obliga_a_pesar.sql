-- «2 calabazas» no son 2 kg: lo que se pide por piezas o cajas y se cobra por kilo sale sin cantidad y hay que pesarlo.
-- Medido en 60 días de facturas: de 908 líneas así pedidas por unidad, solo 8 se facturaron con la misma cifra.
create function public.pedidos_wa_nave_sugerida(p_producto text, p_unidad text, p_cantidad numeric)
returns numeric language sql stable security definer set search_path = public as $$
  with n as (
    select coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(btrim(p_producto))), p_producto) as nombre
  )
  select case
    when p_unidad in ('kg', 'manojo', 'bandeja') then p_cantidad
    -- Saco de peso fijo conocido.
    when p_unidad = 'saco' then p_cantidad * (select w.equivale from public.pedidos_wa_pesos w
      where w.unidad = 'saco' and w.producto_key = regexp_replace(lower(btrim(n.nombre)), '\s+', ' ', 'g'))
    when p_unidad = 'unidad' and n.nombre !~* '\mkg\M' and not coalesce((
      -- Sin «KG» en el nombre, pero vendido casi siempre con decimales: también va al peso.
      select count(*) filter (where v.units <> trunc(v.units)) * 2 >= count(*)
      from (select m.units from public.manager_lineas m
            where m.tipo = 'VENTA' and lower(trim(m.nombre)) = lower(trim(n.nombre)) and m.units > 0
            order by m.fecha desc limit 10) v
      having count(*) > 0), false) then p_cantidad
  end
  from n;
$$;
revoke all on function public.pedidos_wa_nave_sugerida(text, text, numeric) from public, anon, authenticated;

do $parche$
declare v_def text := pg_get_functiondef('public.pedidos_wa_nave_listar(date)'::regprocedure); v_nueva text;
begin
  v_nueva := replace(v_def, '''cantidad'', l.cantidad,',
    '''cantidad'', l.cantidad, ''sugerida'', public.pedidos_wa_nave_sugerida(l.producto_normalizado, l.unidad, l.cantidad),');
  if v_nueva = v_def then raise exception 'pedidos_wa_nave_listar cambió'; end if;
  execute v_nueva;
end;
$parche$;
