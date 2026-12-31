-- Rectificativas, factura agrupada de albaranes y pedidos sin factura (Luis, 24-12-2026).
-- * Corregir una factura emite una rectificativa por la diferencia; corregir un albarán, otro albarán en negativo
--   que resta en la factura del mes.
-- * Los clientes con albarán pagan albarán a albarán en Cobros: su factura agrupada NO crea deuda nueva.
-- Con la emisión propia apagada nada de esto actúa.

alter table public.facturacion_series drop constraint facturacion_series_clase_check;
alter table public.facturacion_series add constraint facturacion_series_clase_check check (clase in ('factura', 'albaran', 'rectificativa'));
insert into public.facturacion_series (clase, prefijo) values ('rectificativa', 'R2027-');

alter table public.facturacion_documentos
  alter column pedido_wa_id drop not null, alter column borrador_id drop not null,
  add column corrige_id uuid references public.facturacion_documentos(id) on delete restrict,
  add column motivo text,
  add column mensual boolean not null default false,
  add constraint facturacion_documentos_origen check (
    (pedido_wa_id is not null and borrador_id is not null and corrige_id is null and not mensual)
    or (pedido_wa_id is null and corrige_id is not null and not mensual and length(btrim(motivo)) >= 3)
    or (pedido_wa_id is null and corrige_id is null and mensual and clase = 'factura'));
create index facturacion_documentos_corrige_idx on public.facturacion_documentos (corrige_id) where corrige_id is not null;

-- Un albarán solo puede estar en una factura.
create table public.facturacion_mensual_albaranes (
  albaran_id uuid primary key references public.facturacion_documentos(id) on delete restrict,
  factura_id uuid not null references public.facturacion_documentos(id) on delete restrict
);
create index facturacion_mensual_albaranes_factura_idx on public.facturacion_mensual_albaranes (factura_id);
alter table public.facturacion_mensual_albaranes enable row level security;
revoke all on public.facturacion_mensual_albaranes from anon, authenticated;
grant select on public.facturacion_mensual_albaranes to authenticated;
create policy "facturacion_mensual_albaranes: admin read" on public.facturacion_mensual_albaranes
  for select to authenticated using ((select public.is_admin()));
create trigger facturacion_mensual_inmutable before update or delete on public.facturacion_mensual_albaranes
  for each row execute function public.facturacion_documentos_inmutable();
create trigger facturacion_mensual_no_truncate before truncate on public.facturacion_mensual_albaranes
  for each statement execute function public.facturacion_documentos_inmutable();

-- Igual que antes, y además entiende rectificativas (restan) y facturas agrupadas (no cuentan como venta otra vez).
create or replace function public.facturacion_documento_a_manager(p_documento_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.facturacion_documentos%rowtype;
  v_contacto text;
  v_subtipo text;
begin
  select * into strict d from public.facturacion_documentos where id = p_documento_id;
  v_subtipo := case d.clase when 'factura' then 'invoice' when 'rectificativa' then 'creditnote' else 'waybill' end;
  if d.pedido_wa_id is not null then
    select mc.id into v_contacto
    from public.pedidos_wa p
    join public.pedidos_wa_clientes c on c.id = p.cliente_id
    join public.manager_contactos mc on mc.id = c.holded_contact_id
    where p.id = d.pedido_wa_id;
  else
    select f.contact_id into v_contacto from public.manager_facturas f
    where f.id = 'ao-' || coalesce(d.corrige_id, (select a.albaran_id from public.facturacion_mensual_albaranes a where a.factura_id = d.id limit 1));
  end if;

  insert into public.manager_facturas (id, tipo, subtipo, doc_number, contact_id, contact_name, fecha, fecha_vencimiento,
    descripcion, subtotal, impuestos, descuento, total, status, payments_total, payments_pending, payments_refunds, currency, raw)
  values ('ao-' || d.id, 'VENTA', v_subtipo, d.numero, v_contacto, d.cliente->>'nombre', d.fecha_expedicion,
    case when d.clase <> 'albaran' then d.fecha_expedicion end, 'AbocadosOS', d.base, d.cuota, 0, d.total, 0,
    case when d.clase <> 'albaran' then 0 end, case when d.clase <> 'albaran' then d.total end,
    case when d.clase <> 'albaran' then 0 end, 'eur',
    jsonb_strip_nulls(jsonb_build_object('origen', 'abocadosos', 'documento_id', d.id, 'corrige_id', d.corrige_id,
      'from', case when d.mensual then jsonb_build_object('docType', 'waybill') end)));

  insert into public.manager_lineas (id, factura_id, tipo, subtipo, fecha, contact_id, nombre, nombre_raw, descripcion,
    product_id, units, price, tax_rate, discount, subtotal)
  select l->>'id', 'ao-' || d.id, 'VENTA', v_subtipo, d.fecha_expedicion, v_contacto, l->>'producto', l->>'producto',
    l->>'lote', l->>'holded_product_id', (l->>'cantidad')::numeric, (l->>'precio')::numeric,
    (l->>'iva_pct')::numeric, 0, (l->>'base')::numeric
  from jsonb_array_elements(d.documento->'lineas') l
  where (l->>'cantidad')::numeric <> 0;
end;
$$;

-- Numera, congela y manda a Manager un documento que no sale de un pedido.
create or replace function public.facturacion_emitir_derivado(
  p_clase text, p_fecha_operacion date, p_cliente jsonb, p_lineas jsonb, p_corrige uuid, p_motivo text, p_extra jsonb, p_albaranes uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_numero text; v_doc jsonb; v_iva jsonb; v_base numeric; v_cuota numeric; v_id uuid;
begin
  select coalesce(jsonb_agg(jsonb_build_object('iva_pct', t.pct, 'base', t.b, 'cuota', t.c) order by t.pct), '[]'), coalesce(sum(t.b), 0), coalesce(sum(t.c), 0)
    into v_iva, v_base, v_cuota
  from (select (l->>'iva_pct')::numeric as pct, sum((l->>'base')::numeric) as b,
          sum(coalesce((l->>'cuota')::numeric, round((l->>'base')::numeric * (l->>'iva_pct')::numeric / 100, 2))) as c
        from jsonb_array_elements(p_lineas) l group by 1) t
  where t.b <> 0 or t.c <> 0;

  update public.facturacion_series s set siguiente = s.siguiente + 1 where s.clase = p_clase
  returning s.prefijo || lpad((s.siguiente - 1)::text, 5, '0') into strict v_numero;
  v_doc := jsonb_build_object('numero', v_numero, 'clase', p_clase, 'cliente', p_cliente, 'fecha_documento', v_hoy,
    'fecha_operacion', p_fecha_operacion, 'lineas', p_lineas, 'iva', v_iva, 'base', v_base, 'cuota', v_cuota, 'total', v_base + v_cuota,
    'motivo', p_motivo, 'emisor', public.facturacion_emisor()) || p_extra;
  insert into public.facturacion_documentos (clase, numero, fecha_expedicion, fecha_operacion, emisor, cliente, documento,
    base, cuota, total, emitido_por, corrige_id, motivo, mensual)
  values (p_clase, v_numero, v_hoy, p_fecha_operacion, public.facturacion_emisor(),
    p_cliente, v_doc, v_base, v_cuota, v_base + v_cuota, auth.uid(), p_corrige, p_motivo, p_albaranes is not null)
  returning id into v_id;
  if p_albaranes is not null then
    insert into public.facturacion_mensual_albaranes (albaran_id, factura_id) select x, v_id from unnest(p_albaranes) x;
  end if;
  perform public.facturacion_documento_a_manager(v_id);
  return v_doc || jsonb_build_object('id', v_id);
end;
$$;

-- Cómo está hoy cada línea después de todas sus correcciones.
create or replace function public.facturacion_lineas_vigentes(p_documento_id uuid)
returns table (id text, orden bigint, linea jsonb, cantidad numeric, precio numeric)
language sql stable security definer set search_path = public as $$
  select l.v->>'id', l.n, l.v, coalesce(c.cantidad, (l.v->>'cantidad')::numeric), coalesce(c.precio, (l.v->>'precio')::numeric)
  from public.facturacion_documentos d
  cross join lateral jsonb_array_elements(d.documento->'lineas') with ordinality l(v, n)
  left join lateral (
    select (x->>'cantidad')::numeric as cantidad, (x->>'precio')::numeric as precio
    from public.facturacion_documentos r cross join lateral jsonb_array_elements(r.documento->'correcciones') x
    where r.corrige_id = d.id and x->>'id' = l.v->>'id' order by r.numero desc limit 1
  ) c on true
  where d.id = p_documento_id and (l.v->>'cantidad')::numeric > 0
$$;

create or replace function public.facturacion_documento_detalle(p_documento_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  select jsonb_build_object('documento', d.documento,
    'factura_agrupada', (select f.numero from public.facturacion_mensual_albaranes a join public.facturacion_documentos f on f.id = a.factura_id where a.albaran_id = d.id),
    'albaranes', (select jsonb_agg(x.numero order by x.numero) from public.facturacion_mensual_albaranes a join public.facturacion_documentos x on x.id = a.albaran_id where a.factura_id = d.id),
    'correcciones', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.numero, 'total', r.total, 'motivo', r.motivo) order by r.numero)
      from public.facturacion_documentos r where r.corrige_id = d.id), '[]'),
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'producto', v.linea->>'producto', 'unidad', v.linea->>'unidad',
        'cantidad', v.cantidad, 'precio', v.precio, 'iva_pct', (v.linea->>'iva_pct')::numeric, 'albaran', v.linea->>'albaran') order by v.orden)
      from public.facturacion_lineas_vigentes(d.id) v), '[]'))
    into v from public.facturacion_documentos d where d.id = p_documento_id;
  if v is null then raise exception 'documento no encontrado' using errcode = 'P0002'; end if;
  return v;
end;
$$;

-- p_lineas: cómo debería haber sido cada línea [{id, cantidad, precio}]. p_descuento: {concepto, base, iva_pct}.
create or replace function public.facturacion_rectificar(p_documento_id uuid, p_lineas jsonb, p_motivo text, p_descuento jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d public.facturacion_documentos%rowtype;
  v_lineas jsonb; v_correcciones jsonb; v_factura text; v_res jsonb; v_desc numeric; v_queda numeric;
begin
  if public.is_admin() is not true then raise exception 'solo administración puede corregir documentos' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then raise exception 'la facturación propia está apagada' using errcode = '55000'; end if;
  -- El bloqueo evita dos correcciones a la vez sobre el mismo documento.
  select * into d from public.facturacion_documentos where id = p_documento_id for update;
  if d.id is null then raise exception 'documento no encontrado' using errcode = 'P0002'; end if;
  if d.corrige_id is not null then raise exception 'corrige el documento original, no la corrección' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'escribe el motivo' using errcode = '22023'; end if;
  if d.clase = 'albaran' then
    select f.numero into v_factura from public.facturacion_mensual_albaranes a join public.facturacion_documentos f on f.id = a.factura_id where a.albaran_id = d.id;
    if v_factura is not null then raise exception 'este albarán ya está en la factura %: corrige la factura', v_factura using errcode = '55000'; end if;
  end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text, cantidad numeric, precio numeric)
             where x.cantidad is null or x.precio is null or x.cantidad < 0 or x.precio < 0 or scale(x.cantidad) > 3 or scale(x.precio) > 6
                or not exists (select 1 from public.facturacion_lineas_vigentes(d.id) v where v.id = x.id))
     or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text)) then
    raise exception 'cantidad o precio no válido' using errcode = '22023';
  end if;

  with cambio as (
    select v.orden, v.linea, v.cantidad as c0, v.precio as p0, x.cantidad as c1, x.precio as p1, x.id,
      round(v.cantidad * v.precio, 2) as b0, round(x.cantidad * x.precio, 2) as b1, (v.linea->>'iva_pct')::numeric as iva
    from jsonb_to_recordset(coalesce(p_lineas, '[]')) as x(id text, cantidad numeric, precio numeric)
    join public.facturacion_lineas_vigentes(d.id) v on v.id = x.id
    where x.cantidad <> v.cantidad or x.precio <> v.precio
  ), sale as (
    -- Solo cambia la cantidad: una línea con la diferencia. Cambia el precio: se quita la antigua y se pone la buena.
    select orden, 1 as n, linea, c1 - c0 as cantidad, p0 as precio, b1 - b0 as base,
      round(b1 * iva / 100, 2) - round(b0 * iva / 100, 2) as cuota from cambio where p1 = p0
    union all select orden, 1, linea, -c0, p0, -b0, -round(b0 * iva / 100, 2) from cambio where p1 <> p0 and c0 > 0
    union all select orden, 2, linea, c1, p1, b1, round(b1 * iva / 100, 2) from cambio where p1 <> p0 and c1 > 0
  )
  select (select jsonb_agg(jsonb_build_object('id', c.id, 'cantidad', c.c1, 'precio', c.p1)) from cambio c),
    (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', 'l' || lpad(s.k::text, 5, '0'), 'producto', s.linea->>'producto', 'unidad', s.linea->>'unidad',
        'holded_product_id', s.linea->>'holded_product_id', 'lote', s.linea->>'lote', 'albaran', s.linea->>'albaran', 'albaran_fecha', s.linea->>'albaran_fecha',
        'cantidad', s.cantidad, 'precio', s.precio, 'iva_pct', (s.linea->>'iva_pct')::numeric, 'base', s.base, 'cuota', s.cuota)) order by s.k)
      from (select y.*, row_number() over (order by y.orden, y.n) as k from sale y) s)
    into v_correcciones, v_lineas;

  if p_descuento is not null then
    v_desc := round((p_descuento->>'base')::numeric, 2);
    -- No se puede descontar más de lo que queda facturado con ese IVA.
    select coalesce(sum((i->>'base')::numeric), 0) into v_queda
    from public.facturacion_documentos x cross join lateral jsonb_array_elements(x.documento->'iva') i
    where (x.id = d.id or x.corrige_id = d.id) and (i->>'iva_pct')::numeric = (p_descuento->>'iva_pct')::numeric;
    v_queda := v_queda + coalesce((select sum((l->>'base')::numeric) from jsonb_array_elements(v_lineas) l where (l->>'iva_pct')::numeric = (p_descuento->>'iva_pct')::numeric), 0);
    if v_desc is null or v_desc <= 0 or v_desc > v_queda or btrim(coalesce(p_descuento->>'concepto', '')) = '' then
      raise exception 'descuento no válido: con ese IVA quedan % € sin IVA', v_queda using errcode = '22023';
    end if;
    v_lineas := coalesce(v_lineas, '[]') || jsonb_build_array(jsonb_build_object('id', 'l99999', 'producto', btrim(p_descuento->>'concepto'), 'unidad', 'ud',
      'cantidad', -1, 'precio', v_desc, 'iva_pct', (p_descuento->>'iva_pct')::numeric, 'base', -v_desc,
      'cuota', -round(v_desc * (p_descuento->>'iva_pct')::numeric / 100, 2)));
  end if;
  if v_lineas is null then raise exception 'no has cambiado nada' using errcode = '22023'; end if;

  v_res := public.facturacion_emitir_derivado(case d.clase when 'albaran' then 'albaran' else 'rectificativa' end, d.fecha_operacion, d.cliente, v_lineas,
    d.id, btrim(p_motivo), jsonb_build_object('corrige', jsonb_build_object('numero', d.numero, 'fecha', d.fecha_expedicion), 'correcciones', coalesce(v_correcciones, '[]')));
  perform public.facturacion_propia_recalcular_cobro(d.numero);
  perform public.facturacion_propia_recalcular_cobro(v_res->>'numero');
  return v_res;
end;
$$;

-- Albaranes sin facturar hasta un día, por cliente y mes (una factura agrupada no puede mezclar meses).
create or replace function public.facturacion_mensual_pendientes(p_hasta date)
returns table (contact_id text, cliente text, mes date, ficha_lista boolean, total numeric, albaranes jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  return query
  select f.contact_id, max(coalesce(d.cliente->>'comercial', d.cliente->>'nombre')), date_trunc('month', d.fecha_expedicion)::date,
    coalesce((select c.estado_validacion = 'validado' from public.facturacion_clientes c where c.holded_contact_id = f.contact_id), false),
    sum(d.total), jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'fecha', d.fecha_expedicion, 'total', d.total) order by d.fecha_expedicion, d.numero)
  from public.facturacion_documentos d
  join public.manager_facturas f on f.id = 'ao-' || d.id
  where d.clase = 'albaran' and d.fecha_expedicion <= p_hasta
    and not exists (select 1 from public.facturacion_mensual_albaranes a where a.albaran_id = d.id)
  group by f.contact_id, date_trunc('month', d.fecha_expedicion)
  order by 3, 2;
end;
$$;

create or replace function public.facturacion_mensual_emitir(p_albaranes uuid[], p_total numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; c public.facturacion_clientes%rowtype; v_lineas jsonb; v_res jsonb;
begin
  if public.is_admin() is not true then raise exception 'solo administración puede facturar' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then raise exception 'la facturación propia está apagada' using errcode = '55000'; end if;
  perform 1 from public.facturacion_documentos d where d.id = any(p_albaranes) order by d.id for update;
  select count(*) as n, count(distinct f.contact_id) + count(*) filter (where f.contact_id is null) as clientes, min(f.contact_id) as contacto,
    count(distinct date_trunc('month', d.fecha_expedicion)) as meses, sum(d.total) as total, max(d.fecha_operacion) as operacion,
    bool_or(d.clase <> 'albaran') as otra, max(d.cliente->>'comercial') as comercial,
    bool_or(exists (select 1 from public.facturacion_mensual_albaranes a where a.albaran_id = d.id)) as ya
    into v
  from public.facturacion_documentos d join public.manager_facturas f on f.id = 'ao-' || d.id where d.id = any(p_albaranes);
  if v.n = 0 or v.n <> cardinality(p_albaranes) or v.otra or v.clientes <> 1 or v.meses <> 1 then
    raise exception 'los albaranes tienen que ser de un solo cliente y un solo mes' using errcode = '22023';
  end if;
  if v.ya then raise exception 'algún albarán ya está facturado: actualiza la lista' using errcode = '55000'; end if;
  if v.total <> p_total then raise exception 'el total ha cambiado: actualiza la lista' using errcode = '40001'; end if;
  if v.total <= 0 then raise exception 'no hay nada que cobrar' using errcode = '22023'; end if;
  select * into c from public.facturacion_clientes x where x.holded_contact_id = v.contacto;
  if c.id is null or c.estado_validacion is distinct from 'validado' then raise exception 'la ficha fiscal del cliente no está completa' using errcode = '55000'; end if;

  select jsonb_agg((t.l - 'cantidad_pedida') || jsonb_build_object('id', 'l' || lpad(t.k::text, 5, '0'), 'albaran', t.numero, 'albaran_fecha', t.fecha_expedicion) order by t.k)
    into v_lineas
  from (select l.v as l, d.numero, d.fecha_expedicion, row_number() over (order by d.fecha_expedicion, d.numero, l.n) as k
        from public.facturacion_documentos d cross join lateral jsonb_array_elements(d.documento->'lineas') with ordinality l(v, n)
        where d.id = any(p_albaranes) and (l.v->>'cantidad')::numeric <> 0) t;
  v_res := public.facturacion_emitir_derivado('factura', v.operacion,
    jsonb_build_object('nombre', c.nombre_fiscal, 'comercial', coalesce(v.comercial, c.nombre_comercial, c.nombre_fiscal), 'nif', c.numero_identificacion,
      'direccion', c.direccion, 'cp', c.codigo_postal, 'poblacion', c.poblacion, 'provincia', c.provincia),
    v_lineas, null, null, '{"mensual": true}', p_albaranes);
  if (v_res->>'total')::numeric <> p_total then raise exception 'la factura no cuadra con los albaranes' using errcode = '40001'; end if;
  perform public.facturacion_propia_recalcular_cobro(v_res->>'numero');
  return v_res;
end;
$$;

-- ── Cobros ──────────────────────────────────────────────────────────────
create or replace function public.facturacion_cobrado(p_numero text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(l.importe) from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
                   where l.numero_documento = p_numero and j.revisado and l.forma_pago in ('efectivo', 'tarjeta')), 0)
       + coalesce((select sum(coalesce(m.importe_cobrado, m.importe)) from public.cobros_movimientos m where m.numero_factura = p_numero and m.pagado), 0)
$$;

-- Lo abonado de un documento. Lo que ya está apuntado en Cobros se liquida allí.
create or replace function public.facturacion_abonado(p_documento_id uuid, p_fuera_de_cobros boolean)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(r.total), 0) from public.facturacion_documentos r where r.corrige_id = p_documento_id
    and not (p_fuera_de_cobros and exists (select 1 from public.cobros_movimientos m where m.numero_factura = r.numero))
$$;

create or replace function public.facturacion_propia_recalcular_cobro(p_numero text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.facturacion_documentos%rowtype; v_cobrado numeric; v_abonado numeric := 0; v_pendiente numeric; v_cliente uuid; v_otro text;
begin
  select * into d from public.facturacion_documentos where numero = p_numero;
  if d.id is null then return; end if;

  -- El abono pasa a Cobros, en negativo, si la deuda está allí o si el cliente ya había pagado de más.
  if d.corrige_id is null then
    v_abonado := public.facturacion_abonado(d.id, true);
    if v_abonado <> 0 and (d.mensual or exists (select 1 from public.cobros_movimientos m where m.numero_factura = p_numero)
                           or d.total + v_abonado - public.facturacion_cobrado(p_numero) < -0.01) then
      select e.cliente_id into v_cliente from public.manager_facturas f join public.cobros_cliente_enlace e on e.contact_id = f.contact_id where f.id = 'ao-' || d.id;
      if v_cliente is not null then
        for v_otro in select r.numero from public.facturacion_documentos r where r.corrige_id = d.id
          and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = r.numero) order by r.numero desc loop
          -- Del más nuevo al más viejo, y solo hasta cubrir lo pagado de más: lo ya descontado al cobrar no se devuelve otra vez.
          exit when not d.mensual and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = p_numero)
            and d.total + public.facturacion_abonado(d.id, true) - public.facturacion_cobrado(p_numero) >= -0.01;
          perform public.cobros_insertar_factura_venta(v_otro, v_cliente, null, 'Corrección de ' || p_numero);
        end loop;
        v_abonado := public.facturacion_abonado(d.id, true);
      end if;
    end if;
  end if;

  if d.clase = 'albaran' then
    -- El albarán no es factura; lo que se cobra de él paga la factura agrupada que lo lleva.
    select f.numero into v_otro from public.facturacion_mensual_albaranes a join public.facturacion_documentos f on f.id = a.factura_id where a.albaran_id = d.id;
    if v_otro is not null then perform public.facturacion_propia_recalcular_cobro(v_otro); end if;
    return;
  end if;

  if d.mensual then
    select coalesce(sum(public.facturacion_cobrado(x.numero)), 0) into v_cobrado
    from public.facturacion_mensual_albaranes a join public.facturacion_documentos x on x.id = a.albaran_id where a.factura_id = d.id;
  elsif d.corrige_id is not null and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = p_numero) then
    v_cobrado := d.total; -- Descontada directamente de su factura.
  else
    v_cobrado := public.facturacion_cobrado(p_numero);
  end if;
  v_pendiente := d.total + v_abonado - v_cobrado;
  if d.corrige_id is null and v_abonado = 0 and v_pendiente < 0 then v_pendiente := 0; v_cobrado := d.total; end if;
  update public.manager_facturas f
  set payments_total = v_cobrado, payments_pending = v_pendiente,
      status = case when abs(v_pendiente) < 0.01 then 1 when v_cobrado <> 0 then 2 else 0 end, updated_at = now()
  where f.id = 'ao-' || d.id;
  if d.corrige_id is not null then
    select x.numero into v_otro from public.facturacion_documentos x where x.id = d.corrige_id;
    perform public.facturacion_propia_recalcular_cobro(v_otro);
  end if;
end;
$$;

-- El cierre sale con el importe ya corregido, y la entrega se une a su documento por cualquiera de los dos importes.
do $parches$
declare v_def text; v_nueva text;
begin
  v_def := pg_get_functiondef('public.pedidos_wa_cierre_prehecho(date)'::regprocedure);
  v_nueva := replace(replace(v_def, 'coalesce(d.total, n.total)', 'coalesce(d.total + public.facturacion_abonado(d.id, false), n.total)'),
    'where r.empleado_id = v_empleado and', 'where r.empleado_id = v_empleado and not exists (select 1 from public.pedidos_wa_sin_factura s where s.pedido_id = p.id) and');
  if v_nueva not like '%facturacion_abonado%' or v_nueva not like '%pedidos_wa_sin_factura%' then raise exception 'pedidos_wa_cierre_prehecho cambió'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.repartos_linea_unir_factura()'::regprocedure);
  v_nueva := replace(v_def, 'abs(f.total - new.importe) < 0.02',
    '(abs(f.total - new.importe) < 0.02 or abs(f.total + public.facturacion_abonado(substr(f.id, 4)::uuid, false) - new.importe) < 0.02) and f.subtipo <> ''creditnote''');
  if v_nueva = v_def then raise exception 'repartos_linea_unir_factura cambió'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.repartos_jornada_volcar_deuda(uuid)'::regprocedure);
  v_nueva := replace(replace(v_def, 'select l.contact_id, l.contact_nombre, l.importe,', 'select l.contact_id, l.contact_nombre, l.importe, l.numero_documento,'),
    'and abs(f.total - r.importe) < 0.02', 'and (abs(f.total - r.importe) < 0.02 or f.doc_number = r.numero_documento)');
  if v_nueva not like '%l.numero_documento%' or v_nueva not like '%r.numero_documento%' then raise exception 'repartos_jornada_volcar_deuda cambió'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.facturacion_emitir_nave(uuid, jsonb)'::regprocedure);
  v_nueva := replace(v_def, 'c.tipo_factura in (''DRIVE'', ''NINGUNA''))',
    'c.tipo_factura in (''DRIVE'', ''NINGUNA'')) or exists (select 1 from public.pedidos_wa_sin_factura s where s.pedido_id = p_pedido_id)');
  if v_nueva = v_def then raise exception 'facturacion_emitir_nave cambió'; end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.pedidos_wa_nave_listar(date)'::regprocedure);
  v_nueva := replace(v_def, '''documento'', d.numero,',
    '''documento'', d.numero, ''sin_factura'', (select s.motivo from public.pedidos_wa_sin_factura s where s.pedido_id = p.id),');
  if v_nueva = v_def then raise exception 'pedidos_wa_nave_listar cambió'; end if;
  execute v_nueva;
end;
$parches$;

-- ── Pedidos sin factura («NADA» en la hoja) ─────────────────────────────
-- Se preparan y quedan apuntados con su motivo. Son para lo que no se cobra: lo que se cobra lleva documento.
create table public.pedidos_wa_sin_factura (
  pedido_id uuid primary key references public.pedidos_wa(id) on delete cascade,
  motivo text not null check (motivo in ('regalo', 'consumo_propio', 'reposicion', 'otra_factura')),
  marcado_por uuid references auth.users(id) on delete set null,
  marcado_at timestamptz not null default now()
);
create index pedidos_wa_sin_factura_marcado_por_idx on public.pedidos_wa_sin_factura (marcado_por);
alter table public.pedidos_wa_sin_factura enable row level security;
revoke all on public.pedidos_wa_sin_factura from anon, authenticated;
grant select on public.pedidos_wa_sin_factura to authenticated;
create policy "pedidos_wa_sin_factura: admin read" on public.pedidos_wa_sin_factura
  for select to authenticated using ((select public.is_admin()));

-- Con motivo: queda sin factura. Sin motivo: vuelve a llevar documento y, si ya está pesado, se emite.
create or replace function public.pedidos_wa_marcar_sin_factura(p_pedido_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lineas jsonb; v_alb jsonb;
begin
  if public.is_admin() is not true then raise exception 'solo administración puede decidirlo' using errcode = '42501'; end if;
  if not public.facturacion_emision_propia_activa() then raise exception 'la facturación propia está apagada' using errcode = '55000'; end if;
  perform 1 from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id) then
    raise exception 'este pedido ya tiene documento: corrígelo desde Facturación' using errcode = '55000';
  end if;
  if p_motivo is not null then
    insert into public.pedidos_wa_sin_factura (pedido_id, motivo, marcado_por) values (p_pedido_id, p_motivo, auth.uid())
    on conflict (pedido_id) do update set motivo = excluded.motivo, marcado_por = excluded.marcado_por, marcado_at = now();
    return '{}';
  end if;
  delete from public.pedidos_wa_sin_factura where pedido_id = p_pedido_id;
  select n.lineas into v_lineas from public.pedidos_wa_nave n where n.pedido_id = p_pedido_id;
  if v_lineas is null then return '{}'; end if;
  v_alb := public.pedidos_wa_albaran_valorado_interno(p_pedido_id, v_lineas);
  perform public.facturacion_aplicar_nave(p_pedido_id, v_alb);
  return public.facturacion_emitir_nave(p_pedido_id, v_alb);
end;
$$;

-- Todo lo preparado que no tiene documento, para que nada se quede sin facturar sin que se vea.
create or replace function public.facturacion_sin_documento(p_desde date, p_hasta date)
returns table (pedido_id uuid, fecha date, cliente text, total numeric, motivo text, bloqueo text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  return query
  select p.id, p.fecha + 1, c.nombre, n.total, s.motivo, b.motivo_bloqueo
  from public.pedidos_wa p
  join public.pedidos_wa_clientes c on c.id = p.cliente_id
  join public.pedidos_wa_nave n on n.pedido_id = p.id
  left join public.pedidos_wa_sin_factura s on s.pedido_id = p.id
  left join public.facturacion_borradores b on b.pedido_wa_id = p.id
  where p.fecha + 1 between p_desde and p_hasta and p.estado <> 'cancelado' and p.holded_invoice_id is null and c.tipo_factura <> 'DRIVE'
    and not exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = p.id)
  order by s.motivo is not null, p.fecha desc, c.nombre;
end;
$$;

revoke all on function public.facturacion_emitir_derivado(text, date, jsonb, jsonb, uuid, text, jsonb, uuid[]), public.facturacion_lineas_vigentes(uuid),
  public.facturacion_cobrado(text), public.facturacion_abonado(uuid, boolean), public.facturacion_propia_recalcular_cobro(text) from public, anon, authenticated;
revoke all on function public.facturacion_documento_detalle(uuid), public.facturacion_rectificar(uuid, jsonb, text, jsonb), public.facturacion_mensual_pendientes(date),
  public.facturacion_mensual_emitir(uuid[], numeric), public.pedidos_wa_marcar_sin_factura(uuid, text), public.facturacion_sin_documento(date, date) from public, anon;
grant execute on function public.facturacion_documento_detalle(uuid), public.facturacion_rectificar(uuid, jsonb, text, jsonb), public.facturacion_mensual_pendientes(date),
  public.facturacion_mensual_emitir(uuid[], numeric), public.pedidos_wa_marcar_sin_factura(uuid, text), public.facturacion_sin_documento(date, date) to authenticated;
