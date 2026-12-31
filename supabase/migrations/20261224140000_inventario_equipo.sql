-- El equipo hace el inventario al acabar los pedidos, justo antes de salir de ruta (Luis, 24-12-2026).
-- Lo que queda ese día se compara con los pedidos que entran ese mismo día para el reparto siguiente.
alter table public.pedidos_wa_inventario
  add column guardado_por uuid references auth.users(id) on delete set null;
create index pedidos_wa_inventario_guardado_por_idx on public.pedidos_wa_inventario (guardado_por);

-- Todo o nada: si falla una línea, se conserva el inventario anterior.
create or replace function public.pedidos_wa_inventario_guardar(p_fecha date, p_texto text, p_lineas jsonb)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if public.pedidos_wa_nave_puede() is not true then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  if public.is_admin() is not true and p_fecha is distinct from (now() at time zone 'Europe/Madrid')::date then
    raise exception 'solo se puede subir el inventario de hoy' using errcode = '42501';
  end if;
  if length(coalesce(p_texto, '')) > 20000 or jsonb_typeof(p_lineas) is distinct from 'array'
     or jsonb_array_length(p_lineas) not between 1 and 500 then
    raise exception 'inventario vacío o demasiado largo' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lineas) x(producto text, unidad text, cantidad numeric)
    where coalesce(btrim(x.producto), '') = '' or length(x.producto) > 200
       or coalesce(btrim(x.unidad), '') = '' or length(x.unidad) > 30
       or x.cantidad is null or not (x.cantidad >= 0 and x.cantidad <= 100000)
  ) then
    raise exception 'hay una línea sin producto, unidad o cantidad válida' using errcode = '22023';
  end if;

  insert into public.pedidos_wa_inventario (fecha, texto_original, guardado_por)
  values (p_fecha, coalesce(p_texto, ''), auth.uid())
  on conflict (fecha) do update
    set texto_original = excluded.texto_original, guardado_por = excluded.guardado_por, updated_at = now();
  delete from public.pedidos_wa_inventario_lineas where fecha = p_fecha;
  insert into public.pedidos_wa_inventario_lineas (fecha, orden, producto_normalizado, unidad, cantidad, notas)
  select p_fecha, t.n, btrim(t.x->>'producto'), btrim(t.x->>'unidad'), (t.x->>'cantidad')::numeric,
    case when (t.x->>'mucho')::boolean then 'mucho' end
  from jsonb_array_elements(p_lineas) with ordinality t(x, n);
end;
$$;
revoke all on function public.pedidos_wa_inventario_guardar(date, text, jsonb) from public, anon;
grant execute on function public.pedidos_wa_inventario_guardar(date, text, jsonb) to authenticated;
