-- La incidencia de faltas se actualiza la corrija quien la corrija, y nadie puede poner o cambiar a mano de qué pedido viene.
do $$ declare f text; n text; begin
  f := pg_get_functiondef('public.pedidos_wa_nave_faltas_a_incidencia()'::regprocedure);
  n := replace(f, '  if v_texto is null then
    delete from public.incidencias i where i.origen_pedido_id = new.pedido_id and i.estado = ''pendiente'';
  else', '  delete from public.incidencias i where i.origen_pedido_id = new.pedido_id and i.estado = ''pendiente''
    and i.descripcion is distinct from v_texto;
  if v_texto is not null then');
  n := replace(n, 'do update set descripcion = excluded.descripcion
    where i.estado = ''pendiente'' and i.descripcion is distinct from excluded.descripcion;', 'do nothing;');
  if n not like '%is distinct from v_texto;%' or n not like '%do nothing;%' then raise exception 'pedidos_wa_nave_faltas_a_incidencia ha cambiado'; end if;
  execute n;

  f := pg_get_functiondef('public.incidencias_guard_gestion()'::regprocedure);
  n := replace(f, 'or new.origen_contact_key is distinct from old.origen_contact_key then', 'or new.origen_contact_key is distinct from old.origen_contact_key
     -- Se queda vacío solo si se borra el pedido.
     or (new.origen_pedido_id is distinct from old.origen_pedido_id
         and (new.origen_pedido_id is not null or exists (select 1 from public.pedidos_wa p where p.id = old.origen_pedido_id))) then');
  if n = f then raise exception 'incidencias_guard_gestion ha cambiado'; end if;
  execute n;
end $$;
alter policy "incidencias: empleado crea" on public.incidencias with check (origen_pedido_id is null and (
  exists (select 1 from public.empleados e where e.user_id = (select auth.uid()) and e.id = incidencias.autor_empleado_id)
  or (select public.is_admin())));
