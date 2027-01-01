-- 1. Cobro a medias: lo ya pagado cuenta. Antes al repartidor se le ofrecía la factura entera y, al deshacer un cierre, se perdía.
-- 2. Un descuento repetido al reintentar sin cobertura no sale dos veces.
-- 3. Dos entregas iguales al mismo cliente: cada cierre se casa con la que llevó esa persona.
alter table public.cobros_movimientos add column cobrado_antes numeric;
comment on column public.cobros_movimientos.cobrado_antes is 'Lo que ya había pagado a mano antes de que un cierre la saldara.';

create function public.cobros_queda(m public.cobros_movimientos) returns numeric
language sql immutable set search_path = public as $$
  select m.importe - coalesce(case when m.cobro_jornada_id is not null then m.cobrado_antes else m.importe_cobrado end, 0)
$$;
revoke all on function public.cobros_queda(public.cobros_movimientos) from public, anon;
grant execute on function public.cobros_queda(public.cobros_movimientos) to authenticated;

do $mig$
declare v text; f text; r text[]; n int;
begin
  foreach r slice 1 in array array[
    ['repartos_facturas_pendientes(text,text[])', 'select m.numero_factura, m.fecha_factura, m.importe', 'select m.numero_factura, m.fecha_factura, public.cobros_queda(m)', '1'],
    ['repartos_facturas_cobradas_validar(uuid)', 'sum(m.importe)', 'sum(public.cobros_queda(m))', '1'],
    ['repartos_aplicar_cobros_trigger()', 'importe_cobrado = null, metodo_cobro', 'importe_cobrado = cobrado_antes, cobrado_antes = null, metodo_cobro', '1'],
    ['repartos_jornada_aplicar_cobros(uuid)', 'importe_cobrado = null, metodo_cobro', 'importe_cobrado = m.cobrado_antes, cobrado_antes = null, metodo_cobro', '1'],
    ['repartos_jornada_aplicar_cobros(uuid)', 'sum(x.importe)', 'sum(public.cobros_queda(x))', '1'],
    ['repartos_jornada_aplicar_cobros(uuid)', 'importe_cobrado = case when s.cuadra then m.importe end,',
      'importe_cobrado = case when s.cuadra then m.importe else m.cobrado_antes end,
        cobrado_antes = case when s.cuadra then case when m.cobro_jornada_id is not null then m.cobrado_antes else m.importe_cobrado end end,', '1'],
    ['repartos_jornada_aplicar_cobros(uuid)', 'fecha_cobro = s.fecha, importe_cobrado = m.importe,',
      'fecha_cobro = s.fecha, importe_cobrado = m.importe,
      cobrado_antes = case when m.cobro_jornada_id is not null then m.cobrado_antes else m.importe_cobrado end,', '1'],
    ['facturacion_cobrado(text)', 'sum(coalesce(m.importe_cobrado, m.importe)) from public.cobros_movimientos m where m.numero_factura = p_numero and m.pagado)',
      'sum(coalesce(m.importe_cobrado, case when m.pagado then m.importe end)) from public.cobros_movimientos m where m.numero_factura = p_numero)', '1'],
    ['facturacion_rectificar(uuid,jsonb,text,jsonb)', 'declare v_res jsonb;', 'declare v_res jsonb; v_repetida text;', '1'],
    ['facturacion_rectificar(uuid,jsonb,text,jsonb)', '  v_res := public.facturacion_rectificar_interno(',
      '  if p_descuento is not null then
    perform 1 from public.facturacion_documentos where id = p_documento_id for update;
    select r.numero into v_repetida from public.facturacion_documentos r cross join lateral jsonb_array_elements(r.documento->''lineas'') l
    where r.corrige_id = p_documento_id and r.emitido_at > now() - interval ''15 minutes'' and r.motivo = btrim(p_motivo)
      and l->>''id'' = ''l99999'' and l->>''producto'' = btrim(p_descuento->>''concepto'')
      and (l->>''precio'')::numeric = round((p_descuento->>''base'')::numeric, 2) and (l->>''iva_pct'')::numeric = (p_descuento->>''iva_pct'')::numeric
    limit 1;
    if v_repetida is not null then
      raise exception ''ese descuento ya ha salido: es %. Si quieres hacer otro igual, cambia el motivo'', v_repetida using errcode = ''22023'';
    end if;
  end if;
  v_res := public.facturacion_rectificar_interno(', '1'],
    ['repartos_linea_unir_factura()', 'declare v_fecha date;', 'declare v_fecha date; v_empleado uuid; v_mios uuid[];', '1'],
    ['repartos_linea_unir_factura()', 'select j.fecha into v_fecha from public.repartos_jornada j where j.id = new.jornada_id;',
      'select j.fecha, j.empleado_id into v_fecha, v_empleado from public.repartos_jornada j where j.id = new.jornada_id;
  -- Solo si ese cliente tiene más de una entrega ese día hace falta saber quién llevó cada una.
  if (select count(*) from public.pedidos_wa p join public.pedidos_wa_clientes c on c.id = p.cliente_id
      where c.holded_contact_id = new.contact_id and p.fecha = v_fecha - 1 and p.estado <> ''cancelado'') > 1 then
    v_mios := array(select r.pedido_id from public.pedidos_wa_repartidor_del_dia(v_fecha) r where r.empleado_id = v_empleado);
  end if;', '1'],
    ['repartos_linea_unir_factura()', 'order by abs(f.fecha - v_fecha), f.doc_number limit 1',
      'order by coalesce((select d.pedido_wa_id = any (v_mios) from public.facturacion_documentos d where d.id = substr(f.id, 4)::uuid), false) desc,
    abs(f.fecha - v_fecha), f.doc_number limit 1', '1']
  ] loop
    v := pg_get_functiondef(('public.' || r[1])::regprocedure);
    n := (length(v) - length(replace(v, r[2], ''))) / length(r[2]);
    if n <> r[4]::int then raise exception '%: «%» sale % veces', r[1], r[2], n; end if;
    execute replace(v, r[2], r[3]);
  end loop;
end $mig$;
