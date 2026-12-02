-- Faltas: el coste normal (coste de compra de Manager) solo lo ve administración.
-- Los trabajadores no leen compras; sin esto podrían ver coste_normal en sus propias filas.

revoke select on public.trabajadores_faltas from authenticated;
grant select (id, empleado_id, fecha, referencia, motivo, nota, precio_fuera, cantidad, unidad, created_by, created_at)
  on public.trabajadores_faltas to authenticated;

-- Coste normal de las faltas de un periodo, solo para administración.
create or replace function public.faltas_costes_normales(p_desde date, p_hasta date)
returns table (id uuid, coste_normal numeric)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.coste_normal
  from public.trabajadores_faltas f
  where public.is_admin()
    and f.fecha between p_desde and p_hasta;
$$;

revoke all on function public.faltas_costes_normales(date, date) from public, anon;
grant execute on function public.faltas_costes_normales(date, date) to authenticated;
