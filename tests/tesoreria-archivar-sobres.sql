-- BD local desechable, después de la migración base.
begin;
create role authenticated;
create role anon;
create function public.is_admin() returns boolean language sql stable as
  $$ select coalesce(current_setting('app.test_admin',true),'false') = 'true' $$;
create table public.tesoreria_movimientos (
  id uuid primary key default gen_random_uuid(), fecha date not null,
  tipo text not null, importe numeric not null, concepto text not null default '',
  ajuste boolean not null default false, created_at timestamptz not null default now()
);
alter table public.tesoreria_movimientos enable row level security;
create policy admin on public.tesoreria_movimientos for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select,insert,update,delete on public.tesoreria_movimientos to authenticated;
\ir ../supabase/migrations/20261030120000_tesoreria_sobres.sql
\ir ../supabase/migrations/20261030133000_tesoreria_editar_sobres.sql
\ir ../supabase/migrations/20261226130000_tesoreria_archivar_sobres.sql
set local role authenticated;
set local app.test_admin = 'true';
insert into public.tesoreria_sobres(id,nombre) values ('00000000-0000-0000-0000-000000000001','IVA');
insert into public.tesoreria_movimientos(fecha,tipo,importe,sobre_id)
values ('2026-10-30','salida',440,'00000000-0000-0000-0000-000000000001');
insert into public.tesoreria_sobres(id,nombre) values ('00000000-0000-0000-0000-000000000002','Otro');
select public.tesoreria_editar_sobre('00000000-0000-0000-0000-000000000001','IVA',0,440);
update public.tesoreria_sobres set archivado=true where nombre='IVA';
do $$ begin
  assert (select array_agg(nombre)=array['Otro'] from public.tesoreria_sobres_resumen('2026-10-01','2026-10-31')), 'El archivado sale de la lista';
  assert (select count(*)=1 and sum(importe)=440 from public.tesoreria_movimientos where sobre_id='00000000-0000-0000-0000-000000000001'), 'Conserva movimientos';
end $$;
update public.tesoreria_sobres set archivado=false where nombre='IVA';
do $$ begin
  assert (select acumulado=0 and salidas_total=440 and movimientos=1 from public.tesoreria_sobres_resumen('2026-10-01','2026-10-31') where nombre='IVA'), 'Se recupera igual';
end $$;
set local app.test_admin = 'false';
update public.tesoreria_sobres set archivado=true;
set local app.test_admin = 'true';
do $$ begin
  assert (select count(*)=0 from public.tesoreria_sobres where archivado), 'Sin permiso no se archiva';
end $$;
rollback;
