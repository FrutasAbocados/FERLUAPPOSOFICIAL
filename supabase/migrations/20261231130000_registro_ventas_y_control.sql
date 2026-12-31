-- Registro de ventas: toda la vida de un documento propio (pedido, pesado, papel, cambios, cobro, registro fiscal)
-- y, por cada producto, de qué compra salió. Y un control que dice qué falta, sin tener que buscarlo.
-- Solo lectura, salvo el repaso nocturno de trazas, que solo añade.

create or replace function public.facturacion_quien(p_usuario uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(e.alias), ''), e.nombre) from public.empleados e where e.user_id = p_usuario limit 1),
                  case when exists (select 1 from public.profiles p where p.id = p_usuario and p.role::text in ('admin_full', 'admin_op')) then 'Administración' end)
$$;
revoke all on function public.facturacion_quien(uuid) from public, anon, authenticated;

create or replace function public.facturacion_documento_historia(p_documento_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d public.facturacion_documentos%rowtype;
  v_raiz public.facturacion_documentos%rowtype;
  v_origen uuid[];
  v_eventos jsonb;
  v_lineas jsonb;
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  select * into d from public.facturacion_documentos where id = p_documento_id;
  if not found then raise exception 'documento no encontrado' using errcode = 'P0002'; end if;
  -- Una rectificativa cuenta la historia de lo que corrige; una factura del mes, la de sus albaranes.
  select * into v_raiz from public.facturacion_documentos where id = coalesce(d.corrige_id, d.id);
  select array_agg(a.albaran_id) into v_origen from public.facturacion_mensual_albaranes a where a.factura_id = v_raiz.id;
  v_origen := coalesce(v_origen, array[v_raiz.id]);

  select coalesce(jsonb_agg(jsonb_build_object('cuando', e.cuando, 'que', e.que, 'texto', e.texto, 'quien', public.facturacion_quien(e.quien), 'importe', e.importe)
      order by e.cuando, e.orden), '[]') into v_eventos
  from (
    select p.created_at as cuando, 1 as orden, 'pedido' as que, 'Pedido recibido' as texto, p.created_by as quien, null::numeric as importe
      from public.facturacion_documentos o join public.pedidos_wa p on p.id = o.pedido_wa_id where o.id = any(v_origen) and not v_raiz.mensual
    union all
    select n.guardado_at, 2, 'pesado', case when n.veces > 1 then 'Último pesado (' || n.veces || ' veces guardado)' else 'Pesado' end, n.guardado_por, n.total
      from public.facturacion_documentos o join public.pedidos_wa_nave n on n.pedido_id = o.pedido_wa_id where o.id = any(v_origen) and not v_raiz.mensual
    union all
    select o.emitido_at, 3, 'albaran', 'Albarán ' || o.numero, o.emitido_por, o.total
      from public.facturacion_documentos o where o.id = any(v_origen) and v_raiz.mensual
    union all
    select v_raiz.emitido_at, 4, 'emitido', case v_raiz.clase when 'albaran' then 'Albarán ' else 'Factura ' end || v_raiz.numero, v_raiz.emitido_por,
      coalesce((select v.total from public.facturacion_documentos_versiones v where v.documento_id = v_raiz.id order by v.id limit 1), v_raiz.total)
    union all
    -- La versión guarda cómo era ANTES: el importe nuevo es el de la siguiente, o el actual.
    select x.cambiado_at, 5, 'cambio', 'Cambiado en Pedidos antes de cobrar: era ' || replace(x.total::text, '.', ',') || ' €', x.cambiado_por, x.nuevo
      from (select v.*, coalesce(lead(v.total) over (order by v.id), v_raiz.total) as nuevo
            from public.facturacion_documentos_versiones v where v.documento_id = v_raiz.id) x
    union all
    select f.emitido_at, 6, 'agrupado', 'Incluido en la factura ' || f.numero, f.emitido_por, f.total
      from public.facturacion_mensual_albaranes a join public.facturacion_documentos f on f.id = a.factura_id where a.albaran_id = v_raiz.id
    union all
    select r.emitido_at, 7, 'correccion', 'Corregido por ' || r.numero || ': ' || r.motivo, r.emitido_por, r.total
      from public.facturacion_documentos r where r.corrige_id = v_raiz.id
    union all
    select coalesce(m.fecha_cobro, j.fecha)::timestamp at time zone 'Europe/Madrid' + interval '23 hours', 8, 'cobro',
      'Cobrado' || coalesce(' · ' || m.metodo_cobro::text, ''), null::uuid, coalesce(m.importe_cobrado, m.importe)
      from public.cobros_movimientos m left join public.repartos_jornada j on j.id = m.cobro_jornada_id
      where m.numero_factura = v_raiz.numero and m.pagado
    union all
    select j.fecha::timestamp at time zone 'Europe/Madrid' + interval '23 hours', 8, 'cobro', 'Cobrado en el reparto · ' || l.forma_pago::text, e.user_id, l.importe
      from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id left join public.empleados e on e.id = j.empleado_id
      where l.numero_documento = v_raiz.numero and j.revisado and l.forma_pago::text in ('efectivo', 'tarjeta')
        and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = v_raiz.numero and m.pagado and m.cobro_jornada_id = l.jornada_id)
    union all
    select g.creado_at, 9, 'registro', 'Registro fiscal nº ' || g.seq || ' · ' || left(g.huella, 12) || '…', null::uuid, null::numeric
      from public.verifactu_registros g join public.facturacion_documentos x on x.id = g.documento_id where v_raiz.id in (x.id, x.corrige_id)
  ) e where e.cuando is not null;

  select coalesce(jsonb_agg(jsonb_build_object('producto', l.linea->>'producto', 'unidad', l.linea->>'unidad', 'cantidad', l.cantidad,
      'albaran', case when v_raiz.mensual then o.numero end, 'compras', coalesce(t.compras, '[]')) order by o.numero, l.orden), '[]') into v_lineas
  from public.facturacion_documentos o
  cross join lateral public.facturacion_lineas_vigentes(o.id) l
  left join lateral (
    select jsonb_agg(jsonb_build_object('proveedor', z.proveedor_nombre, 'factura', z.num_factura, 'fecha', z.fecha_compra, 'lote', z.lote,
        'origen', z.origen, 'producto', z.descripcion_compra, 'cantidad', z.cantidad_imputada, 'unidad', z.unidad, 
        'archivo', c.pdf_path is not null or coalesce(cardinality(c.foto_paths), 0) > 0) order by z.fecha_compra desc) as compras
    from public.facturacion_borrador_lineas b
    join public.facturacion_linea_trazas_vigentes z on z.borrador_linea_id = b.id
    left join public.pedidos_wa_compras c on c.id = z.compra_id
    where b.borrador_id = o.borrador_id and b.pedido_wa_linea_id::text = l.id
  ) t on true
  where o.id = any(v_origen) and l.cantidad > 0;

  return jsonb_build_object('numero', v_raiz.numero, 'eventos', v_eventos, 'lineas', v_lineas,
    'cobrado', public.facturacion_cobrado(v_raiz.numero),
    'a_cobrar', v_raiz.total + public.facturacion_abonado(v_raiz.id, true));
end;
$$;
revoke all on function public.facturacion_documento_historia(uuid) from public, anon;
grant execute on function public.facturacion_documento_historia(uuid) to authenticated;

-- Cada fila es algo que falta. Sin filas, todo está completo.
create or replace function public.facturacion_control(p_desde date, p_hasta date)
returns table (tipo text, referencia text, fecha date, detalle text, importe numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_hoy date := (now() at time zone 'Europe/Madrid')::date;
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'periodo no válido' using errcode = '22023';
  end if;

  -- La numeración se mira entera, no por periodo: un salto es un salto.
  return query select 'numeracion', s.prefijo || lpad(g.n::text, 5, '0'), null::date, 'Falta este número en la serie', null::numeric
    from public.facturacion_series s cross join lateral generate_series(1, s.siguiente - 1) g(n)
    where not exists (select 1 from public.facturacion_documentos d where d.numero = s.prefijo || lpad(g.n::text, 5, '0'));

  if public.facturacion_emision_propia_activa() then
    return query select 'sin_documento', x.cliente, x.fecha, coalesce(x.bloqueo, 'Pesado y sin factura ni albarán'), x.total
      from public.facturacion_sin_documento(p_desde, p_hasta) x where x.motivo is null;
    return query select 'sin_cobro', x.numero, x.fecha, x.contact_nombre || ': ni cobrado ni apuntado en Cobros', x.falta
      from public.cobros_documentos_sin_saldar() x where x.fecha between p_desde and p_hasta and x.fecha < v_hoy;
  end if;

  return query select 'albaran_sin_facturar', d.numero, d.fecha_expedicion, coalesce(d.cliente->>'comercial', d.cliente->>'nombre') || ': es de un mes ya cerrado', d.total
    from public.facturacion_documentos d
    where d.clase = 'albaran' and d.fecha_expedicion between p_desde and p_hasta and d.fecha_expedicion < date_trunc('month', v_hoy)::date
      and not exists (select 1 from public.facturacion_mensual_albaranes a where a.albaran_id = d.id);

  return query select 'sin_compra', coalesce(b.descripcion, l.v->>'producto'), max(d.fecha_expedicion),
      count(*) || case when count(*) = 1 then ' venta' else ' ventas' end || ' sin saber de qué compra salió', sum((l.v->>'base')::numeric)
    from public.facturacion_documentos d cross join lateral jsonb_array_elements(d.documento->'lineas') l(v)
    left join public.facturacion_borrador_lineas b on b.borrador_id = d.borrador_id and b.pedido_wa_linea_id::text = l.v->>'id'
    where d.pedido_wa_id is not null and d.fecha_expedicion between p_desde and p_hasta and (l.v->>'cantidad')::numeric > 0
      and not exists (select 1 from public.facturacion_linea_trazas_vigentes z where z.borrador_linea_id = b.id)
    group by coalesce(b.descripcion, l.v->>'producto');

  return query select 'compra_sin_archivo', c.num_factura, c.fecha, c.proveedor_nombre || ': no tiene ni foto ni PDF', c.total
    from public.pedidos_wa_compras c
    where c.fecha between p_desde and p_hasta and c.pdf_path is null and coalesce(cardinality(c.foto_paths), 0) = 0;

  return query select 'compra_no_cuadra', c.num_factura, c.fecha, c.proveedor_nombre || ': sus líneas no suman la base', c.total_bruto - s.suma
    from public.pedidos_wa_compras c cross join lateral (select sum(l.importe) as suma from public.pedidos_wa_compras_lineas l where l.compra_id = c.id) s
    where c.fecha between p_desde and p_hasta and abs(c.total_bruto - s.suma) > 0.05;

  return query select 'compra_repetida', c.num_factura, max(c.fecha), c.proveedor_nombre || ': metida ' || count(*) || ' veces', sum(c.total)
    from public.pedidos_wa_compras c where c.fecha between p_desde and p_hasta and coalesce(c.num_factura, '') <> ''
    group by c.proveedor_nombre, c.num_factura having count(*) > 1;
end;
$$;
revoke all on function public.facturacion_control(date, date) from public, anon;
grant execute on function public.facturacion_control(date, date) to authenticated;

-- La traza se busca al crear la línea. Si la compra entra más tarde, o se enlaza el nombre después, este repaso la encuentra.
create or replace function public.facturacion_retrazar_recientes()
returns integer language plpgsql security definer set search_path = public as $$
declare v_b uuid; v_n integer := 0;
begin
  for v_b in
    select distinct l.borrador_id from public.facturacion_borrador_lineas l join public.facturacion_borradores b on b.id = l.borrador_id
    where b.fecha_operacion >= (now() at time zone 'Europe/Madrid')::date - 15 and l.cantidad > 0
      and not exists (select 1 from public.facturacion_linea_trazas_vigentes z where z.borrador_linea_id = l.id)
  loop
    begin
      select v_n + coalesce(sum(t.trazas_creadas), 0) into v_n from public.facturacion_trazar_borrador_interno(v_b, 15) t;
    exception when others then
      raise warning 'traza de % no repasada: %', v_b, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.facturacion_retrazar_recientes() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('facturacion-retrazar', '50 3 * * *', 'select public.facturacion_retrazar_recientes()');
  end if;
end $$;
