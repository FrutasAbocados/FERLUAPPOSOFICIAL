-- El papel lleva el mismo lote que el registro de ventas, y lo servido de menos se apunta solo. Luis, 1-ene-2027.
create function public.pedidos_wa_nave_poner_lotes(p_pedido_id uuid, p_albaran jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_b uuid; v_lineas jsonb; v_sin text[];
begin
  select b.id into v_b from public.facturacion_borradores b where b.pedido_wa_id = p_pedido_id;
  if v_b is null then return p_albaran; end if;
  -- El borrador nace con el pedido: la compra de esa mañana puede haber entrado después.
  begin
    perform 1 from public.facturacion_trazar_borrador_interno(v_b, 15);
  exception when others then
    raise warning 'lotes de % sin repasar: %', p_pedido_id, sqlerrm;
  end;

  select jsonb_agg(e.l || jsonb_build_object('lote', t.lote) order by e.k),
    array_agg(distinct e.l->>'producto') filter (where t.lote is null and (e.l->>'cantidad')::numeric > 0)
    into v_lineas, v_sin
  from jsonb_array_elements(p_albaran->'lineas') with ordinality e(l, k)
  cross join lateral (
    select string_agg(distinct coalesce(nullif(btrim(z.lote), ''), 'L' || to_char(z.fecha_compra, 'YYMMDD') || coalesce(' · ' || z.num_factura, '')), ' / ') as lote
    from public.facturacion_borrador_lineas b
    join public.facturacion_linea_trazas_vigentes z on z.borrador_linea_id = b.id
    where b.borrador_id = v_b and b.pedido_wa_linea_id::text = e.l->>'id'
  ) t;

  -- Un aviso por producto y semana: el mismo producto falla en casi todos los pedidos.
  select array_agg(x order by x) into v_sin from unnest(v_sin) x
  where not exists (select 1 from public.notificaciones n where n.tipo = 'sin_lote' and n.expires_at > now() and n.payload->'productos' ? x);
  if v_sin is not null then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'sin_lote', 'Sin lote en el papel: ' || coalesce(p_albaran->'cliente'->>'comercial', ''),
      'No hay compra de los últimos 15 días de ' || array_to_string(v_sin, ', ') || '. Búscala en Facturación, pestaña Control.',
      jsonb_build_object('pedido_id', p_pedido_id, 'productos', to_jsonb(v_sin)), now() + interval '7 days');
  end if;
  return p_albaran || jsonb_build_object('lineas', coalesce(v_lineas, '[]'));
exception when others then
  -- Un lote no puede impedir que salga el papel.
  raise warning 'lotes de % sin poner: %', p_pedido_id, sqlerrm;
  return p_albaran;
end $$;
revoke all on function public.pedidos_wa_nave_poner_lotes(uuid, jsonb) from public, anon, authenticated;

do $$ declare f text; n text; m text; begin
  f := pg_get_functiondef('public.pedidos_wa_nave_guardar(uuid,jsonb,integer)'::regprocedure);
  n := replace(f, 'return public.facturacion_emitir_nave(p_pedido_id, v_alb);',
    'return public.facturacion_emitir_nave(p_pedido_id, public.pedidos_wa_nave_poner_lotes(p_pedido_id, v_alb));');
  m := replace(n, '    update public.facturacion_documentos set documento = v_res,',
    '    v_res := v_res || jsonb_build_object(''lineas'', public.pedidos_wa_nave_poner_lotes(p_pedido_id, v_alb)->''lineas'');
    update public.facturacion_documentos set documento = v_res,');
  if n = f or m = n then raise exception 'pedidos_wa_nave_guardar ha cambiado'; end if;
  execute m;

  -- Servido a medias: solo lo que va por unidades enteras. Al peso nunca sale exacto.
  f := pg_get_functiondef('public.pedidos_wa_nave_faltas_a_incidencia()'::regprocedure);
  n := replace(f, 'trim_scale(l.cantidad)::text', 'trim_scale(l.cantidad - s.cantidad)::text');
  m := replace(n, 'where s.cantidad = 0 and l.cantidad > 0;', 'where l.cantidad > 0 and (s.cantidad = 0 or (s.cantidad > 0 and s.cantidad < l.cantidad
    and s.cantidad = trunc(s.cantidad) and l.cantidad = trunc(l.cantidad)
    and public.pedidos_wa_nave_medida(l.producto_normalizado, l.unidad) = ''ud''));');
  if n = f or m = n then raise exception 'pedidos_wa_nave_faltas_a_incidencia ha cambiado'; end if;
  execute m;
end $$;
