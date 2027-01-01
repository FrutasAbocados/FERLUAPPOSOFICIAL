-- Lista de cámara: lo que hay que sacar para los pedidos de un reparto, todo junto (Luis, 1-ene-2027).
-- Usa la misma cuenta que la lista de compra, así que las dos dicen siempre lo mismo.
create or replace function public.pedidos_wa_lista_camara(p_fecha_reparto date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_res jsonb; v_inv timestamptz;
begin
  if public.pedidos_wa_nave_puede() is not true then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  select i.updated_at into v_inv from public.pedidos_wa_inventario i
  where i.fecha = p_fecha_reparto - 1 and exists (select 1 from public.pedidos_wa_inventario_lineas l where l.fecha = i.fecha);

  with l as materialized (select * from public.pedidos_wa_compra_lineas(p_fecha_reparto - 1)),
  u as (
    select l.producto_key, l.origen, l.unidad, sum(l.cantidad) as q from l where not l.sobra group by 1, 2, 3
  ), t as (
    select u.producto_key, u.origen, jsonb_agg(jsonb_build_object('unidad', u.unidad, 'cantidad', u.q) order by u.unidad) as partes
    from u group by 1, 2
  ), corto as (
    -- Alguna unidad pedida de la que no hay bastante en esa misma unidad.
    select p.producto_key from u p left join u i on i.producto_key = p.producto_key and i.unidad = p.unidad and i.origen = 'inventario'
    where p.origen = 'pedido' group by 1 having bool_or(p.q > coalesce(i.q, 0))
  ), s as (
    select l.producto_key, min(l.producto) as producto, min(l.base) as base,
      bool_or(l.origen = 'pedido') as pedido, bool_or(l.origen = 'inventario') as hay, bool_or(l.sobra) as sobra,
      bool_or(l.factor is null and not l.sobra) as falta_peso,
      coalesce(sum(l.cantidad * l.factor) filter (where l.origen = 'pedido'), 0) as pide,
      coalesce(sum(l.cantidad * l.factor) filter (where l.origen = 'inventario'), 0) as stock
    from l group by 1
  )
  select jsonb_agg(jsonb_build_object(
      'producto', s.producto,
      'estado', case
        when not s.pedido then 'queda'
        when v_inv is null or s.sobra then 'sacar'
        when not s.hay then 'fuera'
        when s.falta_peso then case when s.producto_key in (select c.producto_key from corto c) then 'mirar' else 'sacar' end
        when s.pide >= s.stock - 0.001 then 'todo'
        else 'sacar' end,
      'pide', coalesce(tp.partes, '[]'), 'hay', coalesce(ti.partes, '[]'), 'sobra', s.sobra,
      -- Lo que no llega, en la medida en que se compra.
      'falta', case when s.pedido and s.hay and not s.sobra and not s.falta_peso and s.pide > s.stock + 0.001 then round(s.pide - s.stock, 2) end,
      'base', s.base
    ) order by s.producto_key)
  into v_res
  from s
  left join t tp on tp.producto_key = s.producto_key and tp.origen = 'pedido'
  left join t ti on ti.producto_key = s.producto_key and ti.origen = 'inventario';

  return jsonb_build_object('inventario', v_inv, 'productos', coalesce(v_res, '[]'::jsonb),
    'pedidos', (select count(*) from public.pedidos_wa p where p.fecha = p_fecha_reparto - 1 and p.estado <> 'cancelado'));
end;
$$;
revoke all on function public.pedidos_wa_lista_camara(date) from public, anon;
grant execute on function public.pedidos_wa_lista_camara(date) to authenticated;

-- Nombres con que el equipo escribe el inventario y que son el mismo producto que se pide.
insert into public.pedidos_wa_compra_alias (nombre, como) values
  ('pimiento rojo de asar', 'pimiento rojo asar kg'), ('patata agria torcal', 'patata torcal'), ('lechuga mixclum', 'mezclum'), ('lechuga mezclum', 'mezclum'),
  ('mix de flores', 'mix flores'), ('lechuga lollo verde', 'lollo verde'), ('apio bolsa', 'apio'), ('arándanos', 'arandanos'), ('kiwi italiano a granel', 'kiwi')
on conflict do nothing;
