-- Tareas del día para el equipo (las que Luis ponía al final de la hoja de ruta:
-- «repasar inventario», «clasificar aguacates»). Las pone administración; las marca cualquiera del equipo.
create table public.pedidos_wa_tareas (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  empleado_id uuid references public.empleados(id) on delete set null,
  texto text not null check (btrim(texto) <> '' and length(texto) <= 500),
  hecha_at timestamptz,
  hecha_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index pedidos_wa_tareas_fecha_idx on public.pedidos_wa_tareas (fecha);
create index pedidos_wa_tareas_empleado_idx on public.pedidos_wa_tareas (empleado_id);
create index pedidos_wa_tareas_hecha_por_idx on public.pedidos_wa_tareas (hecha_por);
alter table public.pedidos_wa_tareas enable row level security;
revoke all on public.pedidos_wa_tareas from anon, authenticated;
grant select, insert, delete on public.pedidos_wa_tareas to authenticated;
create policy "pedidos_wa_tareas: equipo lee" on public.pedidos_wa_tareas
  for select to authenticated using ((select public.pedidos_wa_nave_puede()));
create policy "pedidos_wa_tareas: admin crea" on public.pedidos_wa_tareas
  for insert to authenticated with check ((select public.is_admin()));
create policy "pedidos_wa_tareas: admin borra" on public.pedidos_wa_tareas
  for delete to authenticated using ((select public.is_admin()));

create or replace function public.pedidos_wa_tarea_marcar(p_id uuid, p_hecha boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.pedidos_wa_nave_puede() then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  update public.pedidos_wa_tareas
  set hecha_at = case when p_hecha then now() end, hecha_por = case when p_hecha then auth.uid() end
  where id = p_id;
  if not found then raise exception 'tarea no encontrada' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.pedidos_wa_tarea_marcar(uuid, boolean) from public, anon;
grant execute on function public.pedidos_wa_tarea_marcar(uuid, boolean) to authenticated;
