-- Papel: lo lleva quien reparte hoy, y lo marcado como «Falta» no sale. Lo que falta queda como incidencia del cliente. Luis, 1-ene-2027.
create function public.pedidos_wa_quien_lo_lleva(p_pedido_id uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('repartidor', coalesce(nullif(btrim(e.alias), ''), e.nombre), 'horario', r.hora)
  from public.pedidos_wa p
  cross join lateral public.pedidos_wa_ruta_del_dia(p.fecha + 1) r
  join public.empleados e on e.id = r.empleado_id
  where p.id = p_pedido_id and r.pedido_id = p.id
$$;
revoke all on function public.pedidos_wa_quien_lo_lleva(uuid) from public, anon, authenticated;

create or replace function public.pedidos_wa_nave_documentos(p_pedido_id uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_quien jsonb := coalesce(public.pedidos_wa_quien_lo_lleva(p_pedido_id), '{}');
begin
  if not public.pedidos_wa_nave_puede() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return (
    select jsonb_agg(x.doc || v_quien || jsonb_build_object('lineas', coalesce(
      (select jsonb_agg(l order by k) from jsonb_array_elements(x.doc->'lineas') with ordinality as t(l, k) where (l->>'cantidad')::numeric <> 0),
      x.doc->'lineas')) order by x.orden)
    from (
      select public.pedidos_wa_albaran_valorado(p_pedido_id) as doc, '' as orden
      union all
      select r.documento, r.numero from public.facturacion_documentos r
      join public.facturacion_documentos d on d.id = r.corrige_id where d.pedido_wa_id = p_pedido_id
    ) x);
end;
$function$;

do $$ declare f text; n text; begin
  f := pg_get_functiondef('public.pedidos_wa_albaran_valorado_interno(uuid,jsonb,boolean)'::regprocedure);
  -- Solo al preparar el papel (p_lote): la lista de pedidos no lo necesita y sería lenta.
  n := replace(f, '  return v_res;
end;', '  if p_lote then v_res := v_res || coalesce(public.pedidos_wa_quien_lo_lleva(p_pedido_id), ''{}''); end if;
  return v_res;
end;');
  if n = f then raise exception 'pedidos_wa_albaran_valorado_interno ha cambiado'; end if;
  execute n;
end $$;

alter table public.incidencias add column origen_pedido_id uuid references public.pedidos_wa(id) on delete set null;
create unique index incidencias_origen_pedido_uidx on public.incidencias (origen_pedido_id) where origen_pedido_id is not null;

create function public.pedidos_wa_nave_faltas_a_incidencia() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_texto text; v_cliente text; v_fecha date;
begin
  select coalesce(k.nombre_canon, c.nombre), p.fecha + 1 into v_cliente, v_fecha
  from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
  left join public.manager_contacto_canon k on k.id = c.holded_contact_id
  where p.id = new.pedido_id;
  if v_fecha < date '2027-01-01' then return null; end if;
  select 'Debemos ' || string_agg(replace(trim_scale(l.cantidad)::text, '.', ',') || ' '
      || case l.unidad when 'unidad' then 'ud' when 'caja_pequena' then 'caja pequeña' else l.unidad end || ' ' || l.producto_normalizado, ', ' order by l.orden, l.id)
    into v_texto
  from jsonb_to_recordset(new.lineas) as s(id uuid, cantidad numeric)
  join public.pedidos_wa_lineas l on l.id = s.id
  where s.cantidad = 0 and l.cantidad > 0;

  if v_texto is null then
    delete from public.incidencias i where i.origen_pedido_id = new.pedido_id and i.estado = 'pendiente';
  else
    insert into public.incidencias as i (contact_name_canon, fecha, tipo, descripcion, autor_empleado_id, origen_pedido_id)
    values (v_cliente, v_fecha, 'falta', v_texto, (select e.id from public.empleados e where e.user_id = new.guardado_por limit 1), new.pedido_id)
    on conflict (origen_pedido_id) where origen_pedido_id is not null
    do update set descripcion = excluded.descripcion
    where i.estado = 'pendiente' and i.descripcion is distinct from excluded.descripcion;
  end if;
  return null;
exception when others then
  -- Que no se apunte no puede impedir que salga el papel.
  raise warning 'falta sin apuntar en incidencias: %', sqlerrm;
  return null;
end $$;
revoke all on function public.pedidos_wa_nave_faltas_a_incidencia() from public, anon, authenticated;
create trigger pedidos_wa_nave_faltas after insert or update of lineas on public.pedidos_wa_nave
  for each row execute function public.pedidos_wa_nave_faltas_a_incidencia();
