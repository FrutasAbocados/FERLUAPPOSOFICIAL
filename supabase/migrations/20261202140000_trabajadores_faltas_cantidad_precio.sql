-- Faltas: cantidad con formato y precio de la compra fuera por unidad (2026-12-02, Luis)
-- · cantidad + unidad (kg, unidad, manojo, bolsa, caja), obligatoria.
-- · importe pasa a ser precio_fuera: €/kg (o €/unidad del formato) pagado fuera.
-- · coste_normal: coste de compra habitual de Manager (manager_producto_coste) del artículo,
--   congelado al apuntar, para que la pérdida = (precio_fuera − coste_normal) × cantidad
--   no cambie si Manager recalcula después. La tabla estaba vacía al aplicar esto.

alter table public.trabajadores_faltas
  rename column importe to precio_fuera;

comment on column public.trabajadores_faltas.precio_fuera is
  'Precio pagado fuera por kg o por unidad del formato (€/kg, €/manojo…). Opcional.';

alter table public.trabajadores_faltas
  add column if not exists cantidad numeric(10, 3) not null check (cantidad > 0 and cantidad <= 10000),
  add column if not exists unidad text not null default 'kg' check (unidad in ('kg', 'unidad', 'manojo', 'bolsa', 'caja')),
  add column if not exists coste_normal numeric(12, 4);

comment on column public.trabajadores_faltas.coste_normal is
  'Coste habitual de compra del artículo según Manager al apuntar la falta (por unidad de Holded). Lo pone un trigger.';

-- Coste habitual por nombre del catálogo. security definer: el trabajador no lee Manager.
create or replace function public.trabajadores_faltas_coste_normal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.referencia is distinct from old.referencia then
    select c.coste_eur
      into new.coste_normal
      from public.pedidos_wa_productos_holded p
      join public.manager_producto_coste c on c.product_id = p.holded_product_id
     where upper(btrim(p.holded_product_name)) = upper(btrim(new.referencia))
       and c.coste_eur > 0
     order by c.ultima_compra desc nulls last
     limit 1;
  elsif tg_op = 'UPDATE' then
    new.coste_normal := old.coste_normal;
  end if;
  return new;
end;
$$;

revoke all on function public.trabajadores_faltas_coste_normal() from public, anon, authenticated;

drop trigger if exists trabajadores_faltas_coste_normal on public.trabajadores_faltas;
create trigger trabajadores_faltas_coste_normal
  before insert or update on public.trabajadores_faltas
  for each row execute function public.trabajadores_faltas_coste_normal();
