-- Lista de compra fiable (Luis, 24-12-2026): pedidos del día menos inventario del equipo, con pesos
-- medidos en vez de 10 kg por caja. Si no se sabe un peso, se avisa; no se supone.
-- Luis puede cambiar cualquier cantidad o añadir productos («a veces decido pedir algo de más»).

-- Nombres distintos para lo mismo, solo para comprar: no toca el buscador de precios.
create table public.pedidos_wa_compra_alias (
  nombre text primary key check (nombre = lower(btrim(nombre)) and nombre <> ''),
  como text not null check (como = lower(btrim(como)) and como <> '')
);
-- Cuánto es una caja, saco o unidad en la unidad del producto (kg si se vende por kg; si no, piezas).
create table public.pedidos_wa_pesos (
  producto_key text not null,
  unidad text not null check (unidad in ('caja','caja_pequena','kg','saco','bolsa','manojo','bandeja','lecho','carton','unidad')),
  equivale numeric not null check (equivale > 0 and equivale <= 1000),
  origen text not null default 'manual',
  updated_at timestamptz not null default now(),
  primary key (producto_key, unidad)
);
-- Lo que decide Luis para un día. Cantidad 0 = no comprar.
create table public.pedidos_wa_compra_ajustes (
  fecha date not null,
  producto_key text not null,
  producto text not null,
  cantidad numeric not null check (cantidad >= 0 and cantidad <= 100000),
  unidad text not null,
  updated_at timestamptz not null default now(),
  primary key (fecha, producto_key)
);
alter table public.pedidos_wa_compra_alias enable row level security;
alter table public.pedidos_wa_pesos enable row level security;
alter table public.pedidos_wa_compra_ajustes enable row level security;
revoke all on public.pedidos_wa_compra_alias, public.pedidos_wa_pesos, public.pedidos_wa_compra_ajustes from anon, authenticated;
grant select, insert, update, delete on public.pedidos_wa_compra_alias, public.pedidos_wa_pesos, public.pedidos_wa_compra_ajustes to authenticated;
create policy "pedidos_wa_compra_alias: admin" on public.pedidos_wa_compra_alias for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "pedidos_wa_pesos: admin" on public.pedidos_wa_pesos for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "pedidos_wa_compra_ajustes: admin" on public.pedidos_wa_compra_ajustes for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.pedidos_wa_compra_alias (nombre, como) values
  ('maracuyá','fruta pasion'), ('maracuya','fruta pasion'), ('fruta pasión','fruta pasion'), ('fruta de la pasion','fruta pasion'), ('fruta de la pasión','fruta pasion'),
  ('uvas','uva'), ('kiwi a granel','kiwi'), ('cebolla morada pequeña','cebolla morada'), ('aguacate consumo trops','aguacate'),
  ('apio en bolsa','apio'), ('espárrago fino','esparragos finos'), ('lechuga batavia','batavia'), ('mandarinas','mandarina'), ('melón','melon'),
  ('pimiento verde de asar','pimiento verde'), ('manzana golden barata','manzana golden'), ('manzana roja barata','manzana roja');

-- Medido en albaranes de proveedor (150 días, peso más repetido de un bulto) y en ventas (peso por pieza).
insert into public.pedidos_wa_pesos (producto_key, unidad, equivale, origen) values
  ('aguacate extra trops kg','caja',4,'albaranes'), ('aguacate extra trops kg','unidad',0.24,'ventas'),
  ('champiñón entero kg','caja',2.5,'albaranes'), ('naranja zumo kg','caja',15,'albaranes'),
  ('tomate daniela kg','caja',11.5,'albaranes'), ('tomate pera extra kg','caja',11,'albaranes'),
  ('pimiento rojo asar kg','caja',6,'albaranes'), ('pimiento verde asar kg','caja',6,'albaranes'),
  ('pimiento amarillo kg','caja',6,'albaranes'), ('pimiento amarillo kg','unidad',0.26,'ventas'),
  ('patata agria torcal kg','saco',15,'albaranes'), ('patata nueva kg','saco',15,'albaranes'),
  ('cebolla blanca kg','saco',15,'albaranes'), ('cebolla morada kg','saco',10,'albaranes'),
  ('berenjena kg','caja',8.5,'albaranes'), ('berenjena kg','unidad',0.33,'ventas'),
  ('calabacín kg','caja',10.5,'albaranes'), ('limón verna kg','caja',12,'albaranes'), ('limón verna kg','unidad',0.14,'ventas'),
  ('lima extra kg','unidad',0.11,'ventas'), ('banana kg','caja',18.5,'albaranes'), ('puerro kg','caja',10,'albaranes'),
  ('pepino terreno kg','caja',10.5,'albaranes'), ('mandarina kg','caja',10,'albaranes'), ('kiwi italiano kg','caja',6,'albaranes'),
  ('pera conferencia kg','caja',12,'albaranes'), ('pera conferencia kg','unidad',0.25,'ventas'),
  ('manzana golden marlene c15 kg','lecho',4,'albaranes'), ('manzana golden marlene c15 kg','unidad',0.28,'ventas'),
  ('zanahoria bolsa','kg',0.2,'albaranes'),
  ('mango extra kg','caja',4,'Luis'), ('mango extra kg','unidad',0.35,'Luis'), ('pimiento rojo asar kg','unidad',0.3,'Luis');

create or replace function public.pedidos_wa_compra_nombre(p_nombre text)
returns text language sql stable security definer set search_path = public
as $$
  with n as (
    select coalesce((select a.como from public.pedidos_wa_compra_alias a where a.nombre = lower(btrim(p_nombre))), lower(btrim(p_nombre))) as v
  )
  select regexp_replace(btrim(coalesce(
    (select ph.holded_product_name from public.pedidos_wa_productos_holded ph where ph.producto_normalizado = n.v), n.v)), '\s+', ' ', 'g')
  from n;
$$;

-- Cada línea del día (pedida o inventariada) en la unidad común de su producto. factor nulo = no se sabe.
create or replace function public.pedidos_wa_compra_lineas(p_fecha date)
returns table (origen text, pedido_id uuid, linea_id uuid, orden int, nombre text, producto text, producto_key text,
               unidad text, cantidad numeric, sobra boolean, base text, factor numeric)
language sql stable security definer set search_path = public
as $$
  with l as (
    select 'pedido' as origen, p.id as pedido_id, x.id as linea_id, x.orden, x.producto_normalizado as nombre, x.unidad, x.cantidad, false as sobra
    from public.pedidos_wa p join public.pedidos_wa_lineas x on x.pedido_id = p.id
    where p.fecha = p_fecha and p.estado <> 'cancelado'
    union all
    select 'inventario', null, i.id, i.orden, i.producto_normalizado, i.unidad, i.cantidad, coalesce(i.notas = 'mucho', false)
    from public.pedidos_wa_inventario_lineas i where i.fecha = p_fecha
  ), n as (
    select l.*, public.pedidos_wa_compra_nombre(l.nombre) as producto from l
  ), b as (
    select n.*, lower(n.producto) as producto_key, case when n.producto ~* '\mkg\M' then 'kg' else 'unidad' end as base from n
  ), f as (
    select b.*, coalesce(w.equivale, case
        when b.unidad = b.base then 1
        when b.base = 'unidad' and b.unidad in ('bolsa','bandeja','manojo') then 1 end) as factor
    from b left join public.pedidos_wa_pesos w on w.producto_key = b.producto_key and w.unidad = b.unidad
  ), g as (
    select f.producto_key, bool_or(f.factor is null) as falta_peso, count(distinct f.unidad) as unidades, min(f.unidad) as unica
    from f where not f.sobra group by 1
  )
  -- Sin peso pero todo en la misma unidad: se cuenta en esa unidad y ya está.
  select f.origen, f.pedido_id, f.linea_id, f.orden, f.nombre, f.producto, f.producto_key, f.unidad, f.cantidad, f.sobra,
    case when g.falta_peso and g.unidades = 1 then g.unica else f.base end,
    case when g.falta_peso and g.unidades = 1 then 1 else f.factor end
  from f left join g on g.producto_key = f.producto_key;
$$;
revoke all on function public.pedidos_wa_compra_nombre(text) from public, anon, authenticated;
revoke all on function public.pedidos_wa_compra_lineas(date) from public, anon, authenticated;

create or replace function public.pedidos_wa_lista_compra(p_fecha date)
returns table (producto_key text, producto text, proveedor text, estado text, base text, pedido text, inventario text,
               falta numeric, sin_peso text[], cantidad numeric, unidad text, ajustado boolean)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  return query
  with l as materialized (select * from public.pedidos_wa_compra_lineas(p_fecha)),
  u as (
    select l.producto_key, l.origen, l.unidad, sum(l.cantidad) as q, bool_or(l.sobra) as mucho from l group by 1, 2, 3
  ), t as (
    select u.producto_key, u.origen,
      string_agg(case when u.mucho then 'mucho' else trim(to_char(u.q, 'FM999990.999'), '.') || ' ' || replace(u.unidad, '_', ' ') end, ' + ' order by u.unidad) as texto
    from u group by 1, 2
  ), s as (
    select l.producto_key, min(l.producto) as producto, min(l.base) as base,
      bool_or(l.origen = 'pedido') as pedido, bool_or(l.origen = 'inventario') as hay, bool_or(l.sobra) as sobra,
      bool_or(l.factor is null and not l.sobra) as falta_peso,
      array_agg(distinct l.unidad) filter (where l.factor is null and not l.sobra) as sin_peso,
      coalesce(sum(l.cantidad * l.factor) filter (where l.origen = 'pedido'), 0)
        - coalesce(sum(l.cantidad * l.factor) filter (where l.origen = 'inventario'), 0) as dif,
      count(distinct l.unidad) filter (where l.origen = 'pedido') as unidades_pedido,
      min(l.unidad) filter (where l.origen = 'pedido') as unidad_pedido,
      sum(l.cantidad) filter (where l.origen = 'pedido') as cantidad_pedido
    from l group by 1
  ), e as (
    select s.*, case when s.sobra then 'cubierto' when s.falta_peso and s.hay then 'revisar'
                     when s.falta_peso or s.dif > 0.001 then 'comprar' else 'cubierto' end as estado
    from s where s.pedido
  ), p as (
    select e.*, w.unidad as bulto, w.equivale
    from e left join lateral (
      select x.unidad, x.equivale from public.pedidos_wa_pesos x
      where x.producto_key = e.producto_key and x.unidad in ('caja','saco') order by x.equivale limit 1
    ) w on e.base = 'kg'
  ), propuesta as (
    -- A partir de tres cuartos de bulto se pide el bulto entero; por debajo, el peso, de medio en medio kilo.
    select p.*,
      case when p.estado <> 'comprar' then null
           when p.falta_peso then case when p.unidades_pedido = 1 then p.cantidad_pedido end
           when p.dif >= p.equivale * 0.75 then ceil(p.dif / p.equivale - 0.05)
           when p.base = 'kg' then ceil(round(p.dif, 3) * 2) / 2
           else ceil(p.dif) end as c,
      case when p.falta_peso then p.unidad_pedido when p.dif >= p.equivale * 0.75 then p.bulto else p.base end as un
    from p
  )
  select coalesce(q.producto_key, a.producto_key), coalesce(q.producto, a.producto), coalesce(pp.proveedor, 'alcalde'),
    case when a.producto_key is null then q.estado when a.cantidad > 0 then 'comprar' else 'cubierto' end,
    q.base, tp.texto, ti.texto, case when q.falta_peso or q.sobra then null else greatest(q.dif, 0) end,
    case when q.falta_peso and not q.sobra then q.sin_peso end,
    coalesce(a.cantidad, q.c), coalesce(a.unidad, q.un), a.producto_key is not null
  from propuesta q
  full join (select * from public.pedidos_wa_compra_ajustes z where z.fecha = p_fecha) a on a.producto_key = q.producto_key
  left join t tp on tp.producto_key = q.producto_key and tp.origen = 'pedido'
  left join t ti on ti.producto_key = coalesce(q.producto_key, a.producto_key) and ti.origen = 'inventario'
  left join public.pedidos_wa_producto_proveedor pp on pp.producto_key = coalesce(q.producto_key, a.producto_key)
  order by 2;
end;
$$;
revoke all on function public.pedidos_wa_lista_compra(date) from public, anon;
grant execute on function public.pedidos_wa_lista_compra(date) to authenticated;

-- Cambiar lo propuesto o pedir de más. p_cantidad nula = volver a lo automático.
create or replace function public.pedidos_wa_compra_ajustar(p_fecha date, p_producto text, p_cantidad numeric, p_unidad text)
returns void language plpgsql security definer set search_path = public
as $$
declare v_nombre text := public.pedidos_wa_compra_nombre(p_producto);
begin
  if public.is_admin() is not true then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  if coalesce(v_nombre, '') = '' then raise exception 'falta el producto' using errcode = '22023'; end if;
  if p_cantidad is null then
    delete from public.pedidos_wa_compra_ajustes where fecha = p_fecha and producto_key = lower(v_nombre);
  else
    insert into public.pedidos_wa_compra_ajustes (fecha, producto_key, producto, cantidad, unidad)
    values (p_fecha, lower(v_nombre), upper(left(v_nombre, 1)) || substr(v_nombre, 2), p_cantidad, p_unidad)
    on conflict (fecha, producto_key) do update set cantidad = excluded.cantidad, unidad = excluded.unidad, updated_at = now();
  end if;
end;
$$;
revoke all on function public.pedidos_wa_compra_ajustar(date, text, numeric, text) from public, anon;
grant execute on function public.pedidos_wa_compra_ajustar(date, text, numeric, text) to authenticated;

-- «Hay que comprar» de cada pedido, con el mismo cálculo. El inventario se gasta en orden de reparto.
create or replace function public.pedidos_wa_faltas_sugeridas(p_fecha date)
returns table (pedido_id uuid, faltas_sugeridas text)
language sql stable security definer set search_path = public
as $$
  with l as materialized (
    select * from public.pedidos_wa_compra_lineas(p_fecha) where public.pedidos_wa_nave_puede()
  ), s as (
    select l.producto_key, bool_or(l.sobra) as sobra, bool_or(l.origen = 'inventario') as hay,
      bool_or(l.factor is null and not l.sobra) as falta_peso,
      coalesce(sum(l.cantidad * l.factor) filter (where l.origen = 'inventario'), 0) as stock
    from l group by 1
  ), c as (
    select l.*, s.sobra as de_sobra, s.hay, s.falta_peso, s.stock,
      sum(l.cantidad * l.factor) over (partition by l.producto_key
        order by coalesce(p.override_salida, k.salida, 'PRIMERA'), lpad(coalesce(p.override_horario, k.horario), 5, '0') nulls last, p.id, l.orden, l.linea_id
        rows unbounded preceding) as acumulado
    from l join s using (producto_key)
    join public.pedidos_wa p on p.id = l.pedido_id
    join public.pedidos_wa_clientes k on k.id = p.cliente_id
    where l.origen = 'pedido'
  ), f as (
    select c.pedido_id, c.orden, c.unidad, c.nombre, case
        when c.de_sobra or (c.falta_peso and c.hay) then 0
        when c.falta_peso then c.cantidad
        else least(c.cantidad, greatest(c.acumulado - c.stock, 0) / c.factor) end as falta
    from c
  )
  select f.pedido_id, string_agg(trim(to_char(f.falta, 'FM999990.99'), '.') || ' ' || replace(f.unidad, '_', ' ') || ' ' || f.nombre, ' / ' order by f.orden)
  from f where f.falta >= 0.01 group by 1;
$$;
revoke all on function public.pedidos_wa_faltas_sugeridas(date) from public, anon;
grant execute on function public.pedidos_wa_faltas_sugeridas(date) to authenticated;
