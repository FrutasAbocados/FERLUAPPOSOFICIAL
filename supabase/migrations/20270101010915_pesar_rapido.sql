-- «Ruta», «Pesar» y «Cambiar por otro producto» tardaban de 3 a 14 s (Luis, 1-1-2027). Medido en el pedido más largo:
--   · 93 de 113 ms por pedido se iban en buscar el lote de cada producto, que esas pantallas no enseñan. Solo se busca
--     donde se guarda: al confirmar, en el papel y en el borrador.
--   · La lista de productos repasaba 43.600 ventas una a una contra las fichas: ahora agrupa primero y lee solo un índice.
-- Además, lo escrito a mano y ya facturado desde aquí («cherry tricolor») sale en la lista a la primera.

create index if not exists manager_lineas_venta_catalogo on public.manager_lineas (fecha)
  include (nombre, product_id, factura_id) where tipo = 'VENTA';

-- Se parte de la función vigente y solo se añade el interruptor: si el texto no es el esperado, no se toca nada.
do $mig$
declare v text; a text; b text; r text[];
begin
  v := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno(uuid)'::regprocedure);
  foreach r slice 1 in array array[
    ['resolver_completo_interno(p_pedido_id uuid)', 'resolver_completo_interno(p_pedido_id uuid, p_lote boolean DEFAULT true)'],
    ['from (select distinct p.holded_product_id from prods p) pr', 'from (select distinct p.holded_product_id from prods p where p_lote) pr'],
    ['from (select distinct li.prod_lower from lineas li) l', 'from (select distinct li.prod_lower from lineas li where p_lote) l']
  ] loop
    if (length(v) - length(replace(v, r[1], ''))) / length(r[1]) <> 1 then raise exception 'resolver: no encaja «%»', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  drop function public.pedidos_wa_resolver_completo_interno(uuid);
  execute v;

  v := pg_get_functiondef('public.pedidos_wa_albaran_valorado_interno(uuid,jsonb)'::regprocedure);
  foreach r slice 1 in array array[
    ['p_lineas jsonb DEFAULT NULL::jsonb)', 'p_lineas jsonb DEFAULT NULL::jsonb, p_lote boolean DEFAULT true)'],
    ['resolver_completo_interno(p_pedido_id) r', 'resolver_completo_interno(p_pedido_id, p_lote) r']
  ] loop
    if (length(v) - length(replace(v, r[1], ''))) / length(r[1]) <> 1 then raise exception 'valorado: no encaja «%»', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  drop function public.pedidos_wa_albaran_valorado_interno(uuid, jsonb);
  execute v;

  foreach r slice 1 in array array[
    ['public.pedidos_wa_nave_listar(date)', 'albaran_valorado_interno(p.id)->', 'albaran_valorado_interno(p.id, null, false)->'],
    ['public.pedidos_wa_nave_revisar_precios(uuid,jsonb)', 'albaran_valorado_interno(p_pedido_id)->', 'albaran_valorado_interno(p_pedido_id, null, false)->']
  ] loop
    v := pg_get_functiondef(r[1]::regprocedure);
    if (length(v) - length(replace(v, r[2], ''))) / length(r[2]) <> 1 then raise exception '%: no encaja', r[1]; end if;
    execute replace(v, r[2], r[3]);
  end loop;
end $mig$;
revoke all on function public.pedidos_wa_resolver_completo_interno(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.pedidos_wa_albaran_valorado_interno(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.pedidos_wa_albaran_valorado_interno(uuid, jsonb, boolean) to service_role;

create or replace function public.pedidos_wa_nave_catalogo()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre) order by c.nombre)
      from public.pedidos_wa_clientes c where c.activo), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'unidad', x.unidad) order by x.nombre) from (
      -- Lo que se pide, con su unidad más habitual, y lo que solo se ha vendido en factura.
      select min(l.producto_normalizado) as nombre, mode() within group (order by l.unidad) as unidad
      from public.pedidos_wa_lineas l
      join public.pedidos_wa p on p.id = l.pedido_id
      join public.pedidos_wa_productos_holded h on h.producto_normalizado = lower(l.producto_normalizado)
      where p.fecha >= current_date - 180 group by lower(l.producto_normalizado)
      union all
      select min(v.nombre), case when min(v.nombre) ~* '\mkg\M' and min(v.nombre) !~* '\d\s*kg' then 'kg' else 'unidad' end
      from (
        select lower(btrim(m.nombre)) as clave, m.product_id, min(m.nombre) as nombre, count(*) as veces, bool_or(m.factura_id like 'ao-%') as propia
        from public.manager_lineas m
        where m.tipo = 'VENTA' and m.fecha >= current_date - 180 and btrim(m.nombre) <> ''
        group by 1, 2
      ) v
      where not exists (select 1 from public.pedidos_wa_productos_holded h where h.holded_product_id = v.product_id)
        and not exists (select 1 from public.pedidos_wa_productos_holded h where h.producto_normalizado = v.clave)
      group by v.clave
      -- Escrito a mano, sin ficha (tomate azul, jengibre): cuenta si se vende de verdad o si ya se facturó desde aquí.
      having bool_or(v.product_id <> '0') or sum(v.veces) >= 3 or bool_or(v.propia)
    ) x), '[]'::jsonb));
end;
$$;
