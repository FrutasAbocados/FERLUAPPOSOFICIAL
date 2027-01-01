-- El papel lleva el artículo que se pidió: aguacate terreno y cherry tricolor dejan de salir como Trops e Imperial. Luis, 1-ene-2027.
alter table public.pedidos_wa_productos_holded add column if not exists precio_como text;
comment on column public.pedidos_wa_productos_holded.precio_como is 'Nombre con el que se vendía antes: de ahí sale el último precio de cada cliente.';

do $$ declare f text; n text; begin
  f := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno'::regproc);
  n := replace(f, 'lower(trim(ph.holded_product_name)) as nombre_holded', 'lower(trim(coalesce(ph.precio_como, ph.holded_product_name))) as nombre_holded');
  if n = f then raise exception 'pedidos_wa_resolver_completo_interno ha cambiado'; end if;
  execute n;
end $$;

insert into public.pedidos_wa_abreviaturas (abreviatura, producto_normalizado, creada_por_user)
select x, 'Tomate cherry tricolor', false from unnest(array['cherry tricolor', 'tomate cherry tricolor', 'tomate tricolor']) x
on conflict (abreviatura) do update set producto_normalizado = excluded.producto_normalizado;

update public.pedidos_wa_productos_holded set holded_product_id = '698d94b89f422186690dc8c2', holded_product_name = 'TOMATE CHERRY TRICOLOR'
where producto_normalizado in ('tomate cherry tricolor', '* tomate cherry tricolor:');
update public.pedidos_wa_productos_holded set holded_product_name = 'AGUACATE TERRENO KG', precio_como = 'AGUACATE EXTRA TROPS KG'
where producto_normalizado in ('aguacate terreno', '* aguacate terreno: 4 kg');

insert into public.pedidos_wa_pesos (producto_key, unidad, equivale, origen)
select 'aguacate terreno kg', unidad, equivale, origen from public.pedidos_wa_pesos where producto_key = 'aguacate extra trops kg' on conflict do nothing;
insert into public.pedidos_wa_pesos_habituales (producto_key, unidad, normal, maximo, muestras)
select 'aguacate terreno kg', unidad, normal, maximo, muestras from public.pedidos_wa_pesos_habituales where producto_key = 'aguacate extra trops kg' on conflict do nothing;
