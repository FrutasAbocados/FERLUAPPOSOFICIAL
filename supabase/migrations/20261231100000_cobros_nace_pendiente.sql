-- Toda factura o albarán propio nace pendiente de cobro (Luis, 30-12-2026): así no se olvida meter ninguno.
-- * Desde que sale hasta el cierre se ve en Cobros como «en reparto». Se calcula, no se guarda: el equipo
--   puede seguir corrigiendo el papel con el mismo número.
-- * De madrugada, lo que nadie ha cobrado se apunta en Cobros. Si el cliente no tiene ficha, se crea.
-- * Al revisar el cierre, efectivo y tarjeta lo saldan aunque ya estuviera apuntado; si se corrige, vuelve a pendiente.
-- * Lo que no está en ningún cierre al día siguiente sale en un aviso, con su número.
-- Con la emisión propia apagada no hay documentos propios y nada de esto actúa.

create index if not exists cobros_movimientos_numero_factura_idx on public.cobros_movimientos (numero_factura) where numero_factura is not null;

create table public.cobros_sin_cierre_vistos (
  numero text primary key,
  visto_por uuid default auth.uid() references auth.users(id) on delete set null,
  visto_at timestamptz not null default now()
);
comment on table public.cobros_sin_cierre_vistos is 'Documentos sin cierre que administración da por buenos: siguen pendientes, sin aviso.';
create index cobros_sin_cierre_vistos_visto_por_idx on public.cobros_sin_cierre_vistos (visto_por);
alter table public.cobros_sin_cierre_vistos enable row level security;
revoke all on public.cobros_sin_cierre_vistos from public, anon, authenticated;

-- Si el cierre ya dejó cobrado el apunte de Cobros, cuenta el apunte y no la línea: nunca los dos.
create or replace function public.facturacion_cobrado(p_numero text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(l.importe) from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
                   where l.numero_documento = p_numero and j.revisado and l.forma_pago in ('efectivo', 'tarjeta')
                     and not exists (select 1 from public.cobros_movimientos m
                                     where m.numero_factura = p_numero and m.pagado and m.cobro_jornada_id = l.jornada_id)), 0)
       + coalesce((select sum(coalesce(m.importe_cobrado, m.importe)) from public.cobros_movimientos m where m.numero_factura = p_numero and m.pagado), 0)
$$;

-- Documentos propios que ni están en Cobros ni se han cobrado en un cierre revisado.
create function public.cobros_documentos_sin_saldar()
returns table (documento_id uuid, numero text, fecha date, contact_id text, contact_nombre text, falta numeric, pedido_id uuid)
language sql stable security definer set search_path = public as $$
  select d.id, d.numero, greatest(d.fecha_expedicion, d.fecha_operacion), f.contact_id, f.contact_name, x.falta, d.pedido_wa_id
  from public.facturacion_documentos d
  join public.manager_facturas f on f.id = 'ao-' || d.id
  cross join lateral (select d.total + public.facturacion_abonado(d.id, true) - public.facturacion_cobrado(d.numero) as falta) x
  where d.corrige_id is null and not d.mensual
    and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = d.numero)
    and abs(x.falta) >= 0.01
$$;

-- La ficha sale de la factura, nunca del nombre que mande una pantalla.
create function public.cobros_ficha_de_documento(p_numero text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_contacto text; v_fiscal text; v_cli uuid; v_nombre text; v_n int; v_nueva boolean := false;
begin
  select f.contact_id, nullif(btrim(f.contact_name), '') into v_contacto, v_fiscal
  from public.manager_facturas f where f.doc_number = p_numero and f.tipo = 'VENTA' and f.id like 'ao-%';
  if not found then raise exception 'documento % no encontrado', p_numero using errcode = 'P0002'; end if;
  select cliente_id into v_cli from public.cobros_cliente_enlace where contact_id = v_contacto;
  if v_cli is null then
    select nullif(btrim(c.nombre), '') into v_nombre from public.pedidos_wa_clientes c where c.holded_contact_id = v_contacto order by c.nombre limit 1;
    v_nombre := coalesce(v_nombre, v_fiscal, 'Cliente de ' || p_numero);
    -- Mismo nombre y de nadie más: es la suya. Si ya es de otro cliente, no se mezclan.
    select count(*), min(k.id::text)::uuid into v_n, v_cli from public.cobros_clientes k
    where lower(btrim(k.nombre)) in (lower(v_nombre), lower(v_fiscal))
      and not exists (select 1 from public.cobros_cliente_enlace e where e.cliente_id = k.id);
    if v_n <> 1 then
      v_nueva := true;
      insert into public.cobros_clientes (nombre)
      values (case when exists (select 1 from public.cobros_clientes k where lower(btrim(k.nombre)) = lower(v_nombre))
                   then v_nombre || ' (' || p_numero || ')' else v_nombre end)
      returning id into v_cli;
    end if;
    if v_contacto is not null then
      insert into public.cobros_cliente_enlace (contact_id, cliente_id) values (v_contacto, v_cli);
    end if;
    select nombre into v_nombre from public.cobros_clientes where id = v_cli;
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'cobros_ficha_nueva', case when v_nueva then 'Ficha nueva en Cobros: ' else 'Ficha de Cobros unida sola: ' end || v_nombre,
            'Por ' || p_numero || case when v_fiscal is not null then ', de ' || v_fiscal else '' end || '. Comprueba que es el mismo cliente.',
            jsonb_build_object('cliente_id', v_cli, 'numero', p_numero), now() + interval '7 days');
  end if;
  -- Una ficha archivada con deuda nueva tiene que volver a verse.
  update public.cobros_clientes set activo = true where id = v_cli and not activo;
  return v_cli;
end;
$$;

-- Lo que salda un cierre revisado: cada entrega en efectivo o tarjeta y, si se cobró el neto, sus correcciones.
create function public.repartos_documentos_saldados(p_jornada_id uuid)
returns table (numero text, forma_pago text, fecha date)
language sql stable security definer set search_path = public as $$
  with l as (
    select x.numero_documento, x.importe, x.forma_pago, j.fecha, d.id as documento_id, d.total
    from public.repartos_jornada_lineas x
    join public.repartos_jornada j on j.id = x.jornada_id
    join public.facturacion_documentos d on d.numero = x.numero_documento
    where x.jornada_id = p_jornada_id and j.revisado and not x.cobro_anterior and x.forma_pago in ('efectivo', 'tarjeta')
  ), c as (
    select l.numero_documento, l.importe, l.forma_pago, l.fecha, r.numero,
      row_number() over w as n, l.total + sum(r.total) over w as acumulado
    from l join public.facturacion_documentos r on r.corrige_id = l.documento_id
    where abs(l.total - l.importe) >= 0.02
    window w as (partition by l.numero_documento order by r.emitido_at, r.numero)
  )
  select l.numero_documento, l.forma_pago, l.fecha from l
  union all
  select c.numero, c.forma_pago, c.fecha from c
  where c.n <= (select min(k.n) from c k where k.numero_documento = c.numero_documento and abs(k.acumulado - k.importe) < 0.02)
$$;

-- Deja Cobros como diga el cierre, siempre desde cero. No toca lo cobrado a mano.
create or replace function public.repartos_jornada_aplicar_cobros(p_jornada_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  update public.cobros_movimientos m
  set pagado = false, fecha_cobro = null, importe_cobrado = null, metodo_cobro = null, cobro_jornada_id = null
  where m.cobro_jornada_id = p_jornada_id and not exists (
    select 1 from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
    where l.jornada_id = p_jornada_id and j.revisado and l.cobro_anterior and l.forma_pago <> 'deuda' and m.numero_factura = any(l.facturas_cobradas))
    and not exists (select 1 from public.repartos_documentos_saldados(p_jornada_id) s where s.numero = m.numero_factura);
  for r in
    select l.facturas_cobradas, l.contact_id, l.importe, l.forma_pago, j.fecha
    from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
    where l.jornada_id = p_jornada_id and j.revisado and l.cobro_anterior and l.forma_pago <> 'deuda' and l.facturas_cobradas is not null
  loop
    -- Si administración cambia el importe y ya no cuadra, las facturas siguen pendientes.
    update public.cobros_movimientos m
    set pagado = s.cuadra, fecha_cobro = case when s.cuadra then r.fecha end, importe_cobrado = case when s.cuadra then m.importe end,
        metodo_cobro = case when s.cuadra then case r.forma_pago when 'efectivo' then 'Efectivo' else 'Otro' end end::public.cobros_metodo_cobro,
        cobro_jornada_id = case when s.cuadra then p_jornada_id end
    from public.cobros_cliente_enlace e,
      (select abs(coalesce(sum(x.importe), 0) - r.importe) <= 2 as cuadra from public.cobros_movimientos x
        join public.cobros_cliente_enlace y on y.cliente_id = x.cliente_id and y.contact_id = r.contact_id
        where x.numero_factura = any(r.facturas_cobradas)) s
    where e.contact_id = r.contact_id and m.cliente_id = e.cliente_id and m.numero_factura = any(r.facturas_cobradas)
      and (m.cobro_jornada_id = p_jornada_id or (not m.pagado and s.cuadra));
  end loop;
  -- Las entregas de ese día que ya se habían apuntado como pendientes.
  update public.cobros_movimientos m
  set pagado = true, fecha_cobro = s.fecha, importe_cobrado = m.importe,
      metodo_cobro = (case s.forma_pago when 'efectivo' then 'Efectivo' else 'Otro' end)::public.cobros_metodo_cobro,
      cobro_jornada_id = p_jornada_id
  from public.repartos_documentos_saldados(p_jornada_id) s
  where m.numero_factura = s.numero and (not m.pagado or m.cobro_jornada_id = p_jornada_id);
end;
$$;

create or replace function public.repartos_aplicar_cobros_trigger()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'repartos_jornada' then
    if tg_op = 'DELETE' then
      update public.cobros_movimientos set pagado = false, fecha_cobro = null, importe_cobrado = null, metodo_cobro = null, cobro_jornada_id = null
      where cobro_jornada_id = old.id;
      return old;
    end if;
    perform public.repartos_jornada_aplicar_cobros(new.id);
  elsif tg_op = 'DELETE' then
    if old.facturas_cobradas is not null or old.numero_documento is not null then perform public.repartos_jornada_aplicar_cobros(old.jornada_id); end if;
  elsif new.facturas_cobradas is not null or new.numero_documento is not null
     or (tg_op = 'UPDATE' and (old.facturas_cobradas is not null or old.numero_documento is not null)) then
    perform public.repartos_jornada_aplicar_cobros(new.jornada_id);
  end if;
  return null;
end;
$$;

do $parches$
declare v_def text; v_nueva text;
begin
  -- La deuda de un documento propio pasa a Cobros aunque el cliente no tenga ficha.
  v_def := pg_get_functiondef('public.repartos_jornada_volcar_deuda(uuid)'::regprocedure);
  v_nueva := regexp_replace(v_def, '(select cliente_id into v_cli from public\.cobros_cliente_enlace where contact_id = r\.contact_id;)',
    E'\\1\n    if v_doc = r.numero_documento then v_cli := public.cobros_ficha_de_documento(v_doc); end if;');
  if v_nueva = v_def then raise exception 'repartos_jornada_volcar_deuda cambió'; end if;
  execute v_nueva;

  -- La que un compañero lleva cobrada en un cierre sin revisar no se ofrece como pendiente.
  v_def := pg_get_functiondef('public.repartos_facturas_pendientes(text,text[])'::regprocedure);
  v_nueva := replace(v_def, 'where m.numero_factura = any(l.facturas_cobradas) and not j.revisado',
    'where (m.numero_factura = any(l.facturas_cobradas) or (l.numero_documento = m.numero_factura and l.forma_pago <> ''deuda'')) and not j.revisado');
  v_nueva := replace(v_nueva, 'and j.empleado_id not in (select x.id', 'and (l.numero_documento is not null or j.empleado_id not in (select x.id');
  v_nueva := replace(v_nueva, 'where x.user_id = auth.uid()))))', 'where x.user_id = auth.uid())))))');
  if v_nueva not like '%l.numero_documento = m.numero_factura%' or v_nueva not like '%l.numero_documento is not null or%' then
    raise exception 'repartos_facturas_pendientes cambió';
  end if;
  execute v_nueva;

  -- Una factura se cobra una sola vez: o como entrega del día o como «cobro de otro día», nunca las dos.
  -- El candado hace esperar a dos cierres que se guarden a la vez; por eso la función deja de ser «stable».
  v_def := pg_get_functiondef('public.repartos_facturas_cobradas_validar(uuid)'::regprocedure);
  v_nueva := replace(replace(v_def, ' STABLE SECURITY DEFINER', ' SECURITY DEFINER'), E'\nbegin\n', E'\nbegin\n  perform pg_advisory_xact_lock(hashtext(''cierre_documentos''));\n');
  v_nueva := replace(v_nueva, 'where o.id <> r.id and x = any(o.facturas_cobradas)) limit 1;',
    'where o.id <> r.id and (x = any(o.facturas_cobradas) or (o.numero_documento = x and o.forma_pago <> ''deuda''))) limit 1;');
  if v_nueva like '% STABLE %' or v_nueva not like '%cierre_documentos%' or v_nueva not like '%o.numero_documento = x%' then
    raise exception 'repartos_facturas_cobradas_validar cambió';
  end if;
  execute v_nueva;

  v_def := pg_get_functiondef('public.repartos_linea_unir_factura()'::regprocedure);
  v_nueva := replace(v_def, 'and not exists (select 1 from public.repartos_jornada_lineas l where l.numero_documento = f.doc_number and l.id <> new.id)',
    'and not exists (select 1 from public.repartos_jornada_lineas l where l.id <> new.id and (l.numero_documento = f.doc_number or f.doc_number = any(l.facturas_cobradas)))');
  v_nueva := replace(v_nueva, '  select j.fecha into v_fecha', E'  perform pg_advisory_xact_lock(hashtext(''cierre_documentos''));\n  select j.fecha into v_fecha');
  if v_nueva not like '%any(l.facturas_cobradas)%' or v_nueva not like '%cierre_documentos%' then raise exception 'repartos_linea_unir_factura cambió'; end if;
  execute v_nueva;
end;
$parches$;

-- Cada madrugada: lo entregado y sin saldar queda apuntado en Cobros.
create function public.cobros_apuntar_pendientes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  r record; v_otro text; v_falta numeric; v_cli uuid; n int := 0; v_fallos text[] := '{}'; v_sin int; v_lista text;
begin
  if not public.facturacion_emision_propia_activa() then return jsonb_build_object('apuntadas', 0); end if;
  perform pg_advisory_xact_lock(hashtext('cobros_apuntar_pendientes'));
  for r in select * from public.cobros_documentos_sin_saldar() s where s.fecha < v_hoy order by s.fecha, s.numero loop
    -- Una que falle no deja sin apuntar a las demás.
    begin
      v_cli := public.cobros_ficha_de_documento(r.numero);
      if public.facturacion_cobrado(r.numero) = 0 then
        if public.cobros_insertar_factura_venta(r.numero, v_cli, null, 'Entrega sin cobrar') then n := n + 1; end if;
      else
        -- Ya cobrada y corregida después: solo pasa la diferencia.
        for v_otro in select x.numero from public.facturacion_documentos x
          where x.corrige_id = r.documento_id and sign(x.total) = sign(r.falta)
            and not exists (select 1 from public.cobros_movimientos m where m.numero_factura = x.numero) order by x.numero desc
        loop
          select d.total + public.facturacion_abonado(d.id, true) - public.facturacion_cobrado(d.numero) into v_falta
          from public.facturacion_documentos d where d.id = r.documento_id;
          exit when abs(v_falta) < 0.01 or sign(v_falta) <> sign(r.falta);
          if public.cobros_insertar_factura_venta(v_otro, v_cli, null, 'Corrección de ' || r.numero) then n := n + 1; end if;
        end loop;
      end if;
    exception when others then
      v_fallos := v_fallos || (r.numero || ': ' || sqlerrm);
    end;
  end loop;
  select count(*), string_agg(x.numero, ', ' order by x.numero) into v_sin, v_lista
  from public.cobros_sin_cierre() x where x.fecha = v_hoy - 1;
  if v_sin > 0 or cardinality(v_fallos) > 0 then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'cobros_sin_cierre',
      case when cardinality(v_fallos) > 0 then 'Cobros: hay documentos que no se han podido apuntar'
           when v_sin = 1 then 'Ayer quedó 1 documento sin cierre' else 'Ayer quedaron ' || v_sin || ' documentos sin cierre' end,
      concat_ws(E'\n', v_lista, array_to_string(v_fallos, E'\n')),
      jsonb_build_object('sin_cierre', v_sin, 'fallos', to_jsonb(v_fallos)), now() + interval '7 days');
  end if;
  return jsonb_build_object('apuntadas', n, 'sin_cierre', v_sin, 'fallos', to_jsonb(v_fallos));
end;
$$;

-- Entregados otro día, sin cobrar y sin estar en ningún cierre.
create function public.cobros_sin_cierre()
returns table (documento_id uuid, numero text, fecha date, contact_id text, contact_nombre text, importe numeric, pedido_id uuid, en_cobros boolean)
language sql stable security definer set search_path = public as $$
  select x.* from (
    select s.documento_id, s.numero, s.fecha, s.contact_id, s.contact_nombre, s.falta, s.pedido_id, false as en_cobros
    from public.cobros_documentos_sin_saldar() s
    union all
    select d.id, d.numero, greatest(d.fecha_expedicion, d.fecha_operacion), f.contact_id, f.contact_name, m.importe, d.pedido_wa_id, true
    from public.cobros_movimientos m
    join public.facturacion_documentos d on d.numero = m.numero_factura and d.corrige_id is null and not d.mensual
    join public.manager_facturas f on f.id = 'ao-' || d.id
    where not m.pagado and not exists (select 1 from public.cobros_sin_cierre_vistos v where v.numero = d.numero)
  ) x
  where x.fecha < (now() at time zone 'Europe/Madrid')::date
    and not exists (select 1 from public.repartos_jornada_lineas l where l.numero_documento = x.numero)
$$;

create function public.cobros_en_reparto()
returns table (numero text, fecha date, contact_nombre text, importe numeric, repartidor text, estado text, en_cobros boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if (public.is_admin() or public.es_gestor_cobros()) is not true then
    raise exception 'sin permiso para ver Cobros' using errcode = '42501';
  end if;
  if not public.facturacion_emision_propia_activa() then return; end if;
  return query
  with docs as (
    select s.numero, s.fecha, s.contact_id, s.contact_nombre, s.importe, s.pedido_id, s.en_cobros, true as tarde from public.cobros_sin_cierre() s
    union all
    select s.numero, s.fecha, s.contact_id, s.contact_nombre, s.falta, s.pedido_id, false, false from public.cobros_documentos_sin_saldar() s
    where not exists (select 1 from public.cobros_sin_cierre() c where c.numero = s.numero)
  ), reparto as (
    select r.pedido_id, r.empleado_id
    from (select distinct p.fecha from docs join public.pedidos_wa p on p.id = docs.pedido_id) f
    cross join lateral public.pedidos_wa_repartidor_del_dia(f.fecha + 1) r
  )
  select d.numero, d.fecha, d.contact_nombre, d.importe,
    coalesce(cie.nombre, (select coalesce(e.alias, e.nombre)::text from reparto r join public.empleados e on e.id = r.empleado_id where r.pedido_id = d.pedido_id limit 1)),
    case when cie.id is not null then 'cierre'
         when exists (select 1 from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
                      where l.contact_id = d.contact_id and l.numero_documento is null and not l.cobro_anterior and j.fecha = d.fecha) then 'otro_importe'
         when d.tarde then 'sin_cierre' else 'reparto' end,
    d.en_cobros
  from docs d
  left join lateral (
    select l.id, coalesce(e.alias, e.nombre)::text as nombre from public.repartos_jornada_lineas l
    join public.repartos_jornada j on j.id = l.jornada_id left join public.empleados e on e.id = j.empleado_id
    where l.numero_documento = d.numero limit 1) cie on true
  order by d.fecha, d.contact_nombre, d.numero;
end;
$$;

-- «Es deuda»: sigue pendiente en Cobros y deja de avisar.
create function public.cobros_sin_cierre_visto(p_numero text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (public.is_admin() or public.es_gestor_cobros()) is not true then
    raise exception 'sin permiso para resolver avisos de cobros' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cobros_movimientos m where m.numero_factura = p_numero) then
    raise exception '% todavía no está apuntada en Cobros', p_numero using errcode = '22023';
  end if;
  insert into public.cobros_sin_cierre_vistos (numero) values (p_numero) on conflict (numero) do nothing;
end;
$$;

revoke all on function public.cobros_documentos_sin_saldar(), public.cobros_ficha_de_documento(text), public.repartos_documentos_saldados(uuid),
  public.cobros_apuntar_pendientes(), public.cobros_sin_cierre(), public.facturacion_cobrado(text), public.repartos_jornada_aplicar_cobros(uuid),
  public.repartos_aplicar_cobros_trigger(), public.cobros_en_reparto(), public.cobros_sin_cierre_visto(text) from public, anon, authenticated;
grant execute on function public.cobros_en_reparto(), public.cobros_sin_cierre_visto(text) to authenticated;

-- 03:30 UTC: después de la copia de Cobros (02:15) y antes de que nadie abra la app.
do $cron$ begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('cobros-apuntar-pendientes', '30 3 * * *', 'select public.cobros_apuntar_pendientes()');
  end if;
end $cron$;
