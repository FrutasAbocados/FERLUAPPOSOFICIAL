-- VERI*FACTU, tercera parte: reloj del envío, avisos a administración, anulación y datos de la pantalla. Sin activar no hace nada.

-- Administración se entera sin abrir Facturación: al rechazarse una factura y cuando Hacienda lleva media hora sin contestar.
create or replace function public.verifactu_guardar_respuesta(p_filas jsonb, p_csv text, p_espera int)
returns int language plpgsql security definer set search_path = public as $$
declare v int; v_malas text;
begin
  with hechas as (
    update public.verifactu_envios n set estado = f.estado, csv = p_csv, codigo = f.codigo, detalle = f.detalle, contestado_at = now()
    from jsonb_to_recordset(p_filas) as f(seq bigint, estado text, codigo text, detalle text)
    where n.seq = f.seq and n.estado = 'pendiente' and f.estado in ('aceptado', 'con_errores', 'rechazado')
    returning n.seq, n.estado, n.detalle)
  select count(*), string_agg((r.registro->>'numero') || ': ' || coalesce(h.detalle, 'sin explicación'), E'\n' order by h.seq) filter (where h.estado = 'rechazado')
  into v, v_malas from hechas h join public.verifactu_registros r on r.seq = h.seq;
  update public.verifactu_emisor set proximo_at = now() + make_interval(secs => least(greatest(p_espera, 1), 3600)), fallos = 0, fallando_desde = null, detalle = null, ultimo_ok_at = now();
  if v_malas is not null then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'verifactu_rechazo', 'Hacienda ha rechazado facturas', v_malas || E'\nSe corrige en Facturación.', '{}', now() + interval '7 days');
  end if;
  return v;
end;
$$;

create or replace function public.verifactu_fallo(p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v int;
begin
  update public.verifactu_emisor set fallos = fallos + 1, fallando_desde = coalesce(fallando_desde, now()), detalle = left(p_motivo, 200),
    proximo_at = now() + least(3600, 60 * power(2, least(fallos, 6))) * interval '1 second' where unica returning fallos into v;
  if v = 5 then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'verifactu_fallo', 'Las facturas no llegan a Hacienda', left(p_motivo, 200) || E'\nSe puede seguir facturando: se reintenta solo.', '{}', now() + interval '7 days');
  end if;
end;
$$;

-- Huella de una anulación (Orden HAC/1177/2024; documento de huella de la AEAT).
create function public.verifactu_huella_anulacion(p_nif text, p_numero text, p_fecha text, p_anterior text, p_generado text)
returns text language sql immutable set search_path = pg_catalog, extensions as $$
  select upper(encode(extensions.digest(convert_to('IDEmisorFacturaAnulada=' || p_nif || '&NumSerieFacturaAnulada=' || p_numero || '&FechaExpedicionFacturaAnulada=' || p_fecha
    || '&Huella=' || p_anterior || '&FechaHoraHusoGenRegistro=' || p_generado, 'UTF8'), 'sha256'), 'hex'))
$$;

drop index public.verifactu_registros_documento_idx;
create unique index verifactu_registros_documento_idx on public.verifactu_registros (documento_id) where registro->>'clase' = 'alta' and not (registro ? 'subsanacion');
create unique index verifactu_registros_anulacion_idx on public.verifactu_registros (documento_id) where registro->>'clase' = 'anulacion';

-- Solo para una factura que nunca debió existir (duplicada, a quien no compró). Un peso, un precio o una devolución van con rectificativa.
-- Antes hay que dejarla a cero con su rectificativa: así ventas, Cobros y Gestoría ya cuadran, y en Hacienda se anulan las dos.
-- SIN PERMISO PARA NADIE desde la app: falta que la gestoría confirme cuándo usarla.
create function public.verifactu_anular(p_documento_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare k public.verifactu_cadena%rowtype; r record; v_id jsonb; v_generado text; v_huella text; n int := 0;
begin
  select * into strict k from public.verifactu_cadena for update;
  if not exists (select 1 from public.facturacion_documentos where id = p_documento_id and clase = 'factura' and not mensual) then
    raise exception 'Solo se anula una factura de un pedido' using errcode = '22023';
  end if;
  if (select sum(total) from public.facturacion_documentos where p_documento_id in (id, corrige_id)) <> 0 then
    raise exception 'Primero deja la factura a cero con una rectificativa' using errcode = '55000';
  end if;
  for r in
    select d.id, d.numero, v.registro, v.entorno, e.estado from public.facturacion_documentos d
    left join lateral (select x.* from public.verifactu_registros x where x.documento_id = d.id order by x.seq desc limit 1) v on true
    left join public.verifactu_envios e on e.seq = v.seq
    where p_documento_id in (d.id, d.corrige_id) order by v.seq desc
  loop
    if r.registro is null then raise exception '% no está registrada en VERI*FACTU', r.numero using errcode = '55000'; end if;
    if r.registro->>'clase' = 'anulacion' then raise exception '% ya está anulada', r.numero using errcode = '55000'; end if;
    if r.estado not in ('aceptado', 'con_errores') then raise exception 'Hacienda todavía no ha aceptado %', r.numero using errcode = '55000'; end if;
    v_generado := public.verifactu_fecha_hora(clock_timestamp());
    v_id := jsonb_build_object('nif', r.registro->>'nif', 'numero', r.registro->>'numero', 'fecha', r.registro->>'fecha');
    v_huella := public.verifactu_huella_anulacion(v_id->>'nif', v_id->>'numero', v_id->>'fecha', k.ultimo->>'huella', v_generado);
    insert into public.verifactu_registros (seq, documento_id, entorno, huella, registro)
    values (k.ultimo_seq + 1, r.id, r.entorno, v_huella, v_id || jsonb_build_object('clase', 'anulacion', 'razon_social', r.registro->>'razon_social',
      'anterior', k.ultimo, 'generado', v_generado, 'huella', v_huella, 'sistema', r.registro->'sistema'));
    insert into public.verifactu_envios (seq) values (k.ultimo_seq + 1);
    k.ultimo_seq := k.ultimo_seq + 1; k.ultimo := v_id || jsonb_build_object('huella', v_huella); n := n + 1;
  end loop;
  update public.verifactu_cadena set ultimo_seq = k.ultimo_seq, ultimo = k.ultimo;
  return n;
end;
$$;
revoke all on function public.verifactu_anular(uuid), public.verifactu_huella_anulacion(text, text, text, text, text) from public, anon, authenticated, service_role;

do $parche$
declare v_def text := pg_get_functiondef('public.verifactu_corregir(bigint, text, text)'::regprocedure); v_nueva text;
begin
  v_nueva := replace(v_def, 'v_generado := public.verifactu_fecha_hora',
    'if r.registro->>''clase'' <> ''alta'' then raise exception ''Una anulación rechazada no se corrige desde aquí'' using errcode = ''55000''; end if;' || E'\n  v_generado := public.verifactu_fecha_hora');
  if v_nueva = v_def then raise exception 'verifactu_corregir cambió'; end if;
  execute v_nueva;
end $parche$;

create or replace function public.verifactu_estado()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if public.is_admin() is not true then raise exception 'Solo administración' using errcode = '42501'; end if;
  select jsonb_build_object('entorno', c.entorno, 'instalacion', c.instalacion, 'productor', c.productor, 'productor_nif', c.productor_nif,
    'productor_direccion', c.productor_direccion, 'activado_at', c.activado_at, 'fallando_desde', e.fallando_desde, 'detalle', e.detalle, 'ultimo_ok_at', e.ultimo_ok_at,
    'sistema', (select r.registro->'sistema' from public.verifactu_registros r order by r.seq desc limit 1),
    'total', (select count(*) from public.verifactu_registros),
    'pendientes', (select count(*) from public.verifactu_envios where estado = 'pendiente'),
    'con_errores', coalesce((select jsonb_agg(jsonb_build_object('seq', x.seq, 'numero', x.numero, 'codigo', x.codigo, 'detalle', x.detalle) order by x.seq desc)
      from (select n.seq, r.registro->>'numero' as numero, n.codigo, n.detalle from public.verifactu_envios n join public.verifactu_registros r on r.seq = n.seq
        where n.estado = 'con_errores' order by n.seq desc limit 20) x), '[]'::jsonb),
    'rechazados', coalesce((select jsonb_agg(jsonb_build_object('seq', n.seq, 'clase', r.registro->>'clase', 'numero', r.registro->>'numero', 'codigo', n.codigo, 'detalle', n.detalle,
      'nombre', r.registro->'destinatario'->>'nombre', 'nif', r.registro->'destinatario'->>'nif') order by n.seq)
      from public.verifactu_envios n join public.verifactu_registros r on r.seq = n.seq where n.estado = 'rechazado'), '[]'::jsonb))
  into v from public.verifactu_config c join public.verifactu_emisor e on e.unica;
  return v;
end;
$$;

-- Cada minuto, y solo si hay algo que enviar y ya toca. Sin activar no hay filas y no llama a nadie.
do $cron$ begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('verifactu-envio', '* * * * *', $job$
      select net.http_post(
        url := 'https://ucjkyjhvvdofyaizzdbk.supabase.co/functions/v1/verifactu-envio',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
        body := '{}'::jsonb, timeout_milliseconds := 90000)
      where exists (select 1 from public.verifactu_envios where estado = 'pendiente')
        and exists (select 1 from public.verifactu_emisor where proximo_at <= now())
    $job$);
  end if;
end $cron$;
