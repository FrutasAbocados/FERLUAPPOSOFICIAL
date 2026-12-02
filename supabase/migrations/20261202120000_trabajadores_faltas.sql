-- Faltas de género (2026-12-02, Luis)
-- Cada trabajador apunta el artículo que ha faltado y por qué, para saber de dónde
-- vienen las compras externas (≈1.000 € en noviembre de 2026).
-- Motivos: falta de pedido, fallo del proveedor, fallo de inventario u otro, más nota libre.
-- Importe de la compra externa opcional (lo puede completar administración después).

create table if not exists public.trabajadores_faltas (
  id uuid primary key default gen_random_uuid(),
  empleado_id uuid references public.empleados(id) on delete restrict,
  fecha date not null default (now() at time zone 'Europe/Madrid')::date,
  referencia text not null check (length(btrim(referencia)) between 1 and 120),
  motivo text not null check (motivo in ('falta_pedido', 'fallo_proveedor', 'fallo_inventario', 'otro')),
  nota text check (nota is null or length(nota) <= 500),
  importe numeric(10, 2) check (importe is null or (importe > 0 and importe <= 100000)),
  created_by uuid not null default auth.uid(),
  created_at timestamp with time zone not null default now(),
  -- «Otro» obliga a explicar qué pasó.
  constraint trabajadores_faltas_otro_con_nota check (motivo <> 'otro' or length(btrim(coalesce(nota, ''))) > 0)
);

comment on table public.trabajadores_faltas is
  'Faltas de artículos apuntadas por el equipo: referencia, motivo (pedido, proveedor, inventario, otro), nota e importe opcional de la compra externa.';

create index if not exists trabajadores_faltas_fecha_idx
  on public.trabajadores_faltas (fecha desc, empleado_id);

-- Ficha activa del usuario actual (cualquier trabajador, sin interruptor).
create or replace function public.faltas_empleado_propio_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.id
  from public.empleados e
  where e.user_id = auth.uid() and e.activo
  limit 1;
$$;

revoke all on function public.faltas_empleado_propio_id() from public, anon;
grant execute on function public.faltas_empleado_propio_id() to authenticated;

-- Referencias para el buscador: nombres del catálogo Holded (solo nombres).
create or replace function public.faltas_referencias()
returns table (referencia text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct p.holded_product_name
  from public.pedidos_wa_productos_holded p
  where p.holded_product_name is not null
    and (public.is_admin() or public.faltas_empleado_propio_id() is not null)
  order by 1;
$$;

revoke all on function public.faltas_referencias() from public, anon;
grant execute on function public.faltas_referencias() to authenticated;

alter table public.trabajadores_faltas enable row level security;

drop policy if exists "faltas: leer" on public.trabajadores_faltas;
create policy "faltas: leer"
  on public.trabajadores_faltas
  for select
  to authenticated
  using (
    (select public.is_admin())
    or created_by = (select auth.uid())
  );

-- Trabajador: solo con su ficha y fecha de hoy. Administración: cualquier fecha y ficha (o sin ficha).
drop policy if exists "faltas: alta" on public.trabajadores_faltas;
create policy "faltas: alta"
  on public.trabajadores_faltas
  for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and (
      (select public.is_admin())
      or (
        empleado_id = (select public.faltas_empleado_propio_id())
        and fecha = (now() at time zone 'Europe/Madrid')::date
      )
    )
  );

-- Solo administración corrige (motivo, nota, importe…).
drop policy if exists "faltas: corregir" on public.trabajadores_faltas;
create policy "faltas: corregir"
  on public.trabajadores_faltas
  for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- El trabajador corrige borrando y volviendo a apuntar, solo el mismo día.
drop policy if exists "faltas: borrar" on public.trabajadores_faltas;
create policy "faltas: borrar"
  on public.trabajadores_faltas
  for delete
  to authenticated
  using (
    (select public.is_admin())
    or (
      created_by = (select auth.uid())
      and fecha = (now() at time zone 'Europe/Madrid')::date
    )
  );

grant select, insert, update, delete on public.trabajadores_faltas to authenticated;
revoke all on public.trabajadores_faltas from anon;
