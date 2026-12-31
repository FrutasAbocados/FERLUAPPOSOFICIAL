-- «¿Seguro?» cuando el peso no cuadra con lo que ese producto pesa siempre (Luis, 25-12-2026). Avisa, no impide confirmar.
-- Medido con 120 días de pedidos y sus facturas: con más de 2,5 veces lo normal o menos de un tercio, 59 avisos en 15.086 líneas.
create table public.pedidos_wa_pesos_habituales (
  producto_key text not null, unidad text not null,
  normal numeric not null check (normal > 0),   -- lo servido por cada unidad pedida (mediana)
  maximo numeric not null check (maximo > 0),   -- lo más que ha llevado una línea
  muestras integer not null,
  primary key (producto_key, unidad)
);
alter table public.pedidos_wa_pesos_habituales enable row level security;
revoke all on public.pedidos_wa_pesos_habituales from anon, authenticated;
grant select on public.pedidos_wa_pesos_habituales to authenticated;
create policy "pedidos_wa_pesos_habituales: admin" on public.pedidos_wa_pesos_habituales for select to authenticated using ((select public.is_admin()));

-- Se puede volver a lanzar para refrescarlo; tarda, no va en la carga de la pantalla.
create function public.pedidos_wa_pesos_habituales_recalcular()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  with x as (
    select l.id, lower(btrim(coalesce(h.holded_product_name, l.producto_normalizado))) as k, l.unidad, l.cantidad, sum(m.units) as servido, count(*) as lineas
    from public.pedidos_wa p
    join public.pedidos_wa_lineas l on l.pedido_id = p.id
    left join public.facturacion_documentos d on d.pedido_wa_id = p.id
    left join public.pedidos_wa_productos_holded h on h.producto_normalizado = lower(btrim(l.producto_normalizado))
    join public.manager_lineas m on m.factura_id = coalesce(p.holded_invoice_id, 'ao-' || d.id)
      and lower(btrim(m.nombre)) = lower(btrim(coalesce(h.holded_product_name, l.producto_normalizado)))
    where p.fecha > current_date - 120 and l.cantidad > 0 and m.units > 0
    group by l.id, 2, 3, 4
  )
  insert into public.pedidos_wa_pesos_habituales as t (producto_key, unidad, normal, maximo, muestras)
  select k, unidad, percentile_cont(0.5) within group (order by servido / cantidad)::numeric, max(servido), count(*)
  from x where lineas = 1 group by k, unidad having count(*) >= 6
  on conflict (producto_key, unidad) do update set normal = excluded.normal, maximo = excluded.maximo, muestras = excluded.muestras;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.pedidos_wa_pesos_habituales_recalcular() from public, anon, authenticated;
select public.pedidos_wa_pesos_habituales_recalcular();

create function public.pedidos_wa_nave_habitual(p_producto text, p_unidad text)
returns jsonb language sql stable security definer set search_path = public as $$
  with n as (
    select lower(btrim(coalesce((select h.holded_product_name from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(btrim(p_producto))), p_producto))) as k
  )
  select jsonb_build_object(
    'normal', coalesce((select t.normal from public.pedidos_wa_pesos_habituales t where t.producto_key = n.k and t.unidad = p_unidad),
      -- Los que dio Luis o salen de albaranes, si es un producto que va por kilo.
      case when n.k ~ '\mkg\M' then case when p_unidad = 'kg' then 1 else
        (select w.equivale from public.pedidos_wa_pesos w where w.producto_key = regexp_replace(n.k, '\s+', ' ', 'g') and w.unidad = p_unidad) end end),
    'maximo', (select max(t.maximo) from public.pedidos_wa_pesos_habituales t where t.producto_key = n.k),
    'medida', case when n.k ~ '\mkg\M' then 'kg' else '' end)
  from n;
$$;
revoke all on function public.pedidos_wa_nave_habitual(text, text) from public, anon, authenticated;

do $parche$
declare v_def text := pg_get_functiondef('public.pedidos_wa_nave_listar(date)'::regprocedure); v_nueva text;
begin
  v_nueva := replace(v_def, '''cantidad'', l.cantidad,', '''cantidad'', l.cantidad, ''habitual'', public.pedidos_wa_nave_habitual(l.producto_normalizado, l.unidad),');
  if v_nueva = v_def then raise exception 'pedidos_wa_nave_listar cambió'; end if;
  execute v_nueva;
end;
$parche$;
