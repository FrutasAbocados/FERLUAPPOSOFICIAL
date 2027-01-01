-- Segunda parte de «pesar_rapido»: el coste del producto solo se calcula donde se usa.
--   · Coste + 30 %: únicamente si la línea no tiene precio. · Margen mínimo: solo de los productos de ese pedido.
-- Comparado en producción antes de aplicar: 15 días de rutas y todos los pedidos desde el 24-12, idénticos.
do $mig$
declare v text; r text[];
begin
  foreach r slice 1 in array array[
    ['public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)', 'where c.product_id = r.holded_product_id and c.coste_eur > 0', 'where r.precio_fuente = ''no_resuelto'' and c.product_id = r.holded_product_id and c.coste_eur > 0'],
    ['public.pedidos_wa_resolver_completo_interno(uuid,boolean)', E'    join public.manager_producto_coste c\n      on c.product_id = m.holded_product_id\n     and c.coste_eur > 0\n    where m.activo', E'    cross join lateral (select k.coste_eur from public.manager_producto_coste k\n      where k.product_id = m.holded_product_id and k.coste_eur > 0 offset 0) c\n    where m.activo and m.holded_product_id in (select p.holded_product_id from prods p)']
  ] loop
    v := pg_get_functiondef(r[1]::regprocedure);
    if (length(v) - length(replace(v, r[2], ''))) / length(r[2]) <> 1 then raise exception '%: no encaja', r[1]; end if;
    execute replace(v, r[2], r[3]);
  end loop;
end $mig$;
