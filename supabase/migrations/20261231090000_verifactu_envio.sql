-- VERI*FACTU, segunda parte: cola de envío, rechazados y estado para administración. Sin activar no hace nada.
create table public.verifactu_emisor (
  unica boolean primary key default true references public.verifactu_config(unica) on delete restrict,
  proximo_at timestamptz not null default now(),
  fallos int not null default 0,
  fallando_desde timestamptz,
  detalle text,
  ultimo_ok_at timestamptz
);
alter table public.verifactu_emisor enable row level security;
revoke all on public.verifactu_emisor from public, anon, authenticated;

create function public.verifactu_crear_emisor()
returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.verifactu_emisor default values; return null; end;
$$;
revoke all on function public.verifactu_crear_emisor() from public, anon, authenticated;
create trigger verifactu_crear_emisor after insert on public.verifactu_config for each row execute function public.verifactu_crear_emisor();

-- Una factura tiene un solo registro de alta; si Hacienda lo rechaza, su corrección es otro registro del mismo documento.
drop index public.verifactu_registros_documento_idx;
create unique index verifactu_registros_documento_idx on public.verifactu_registros (documento_id) where not (registro ? 'subsanacion');
create index verifactu_registros_documento_todos_idx on public.verifactu_registros (documento_id);

-- Reserva dos minutos: si la función muere a mitad, se repite y Hacienda contesta «duplicado».
create function public.verifactu_lote()
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.verifactu_emisor%rowtype; v jsonb; v_entorno text;
begin
  select * into e from public.verifactu_emisor where proximo_at <= now() for update skip locked;
  if not found then return null; end if;
  select c.entorno into v_entorno from public.verifactu_config c;
  select jsonb_agg(jsonb_build_object('seq', x.seq, 'registro', x.registro) order by x.seq) into v
  from (select r.seq, r.registro from public.verifactu_envios n join public.verifactu_registros r on r.seq = n.seq
    where n.estado = 'pendiente' order by r.seq limit 1000) x;
  if v is null then return null; end if;
  update public.verifactu_emisor set proximo_at = now() + interval '2 minutes';
  return jsonb_build_object('entorno', v_entorno, 'incidencia', e.fallando_desde is not null, 'filas', v);
end;
$$;

create function public.verifactu_guardar_respuesta(p_filas jsonb, p_csv text, p_espera int)
returns int language plpgsql security definer set search_path = public as $$
declare v int;
begin
  update public.verifactu_envios n set estado = f.estado, csv = p_csv, codigo = f.codigo, detalle = f.detalle, contestado_at = now()
  from jsonb_to_recordset(p_filas) as f(seq bigint, estado text, codigo text, detalle text)
  where n.seq = f.seq and n.estado = 'pendiente' and f.estado in ('aceptado', 'con_errores', 'rechazado');
  get diagnostics v = row_count;
  update public.verifactu_emisor set proximo_at = now() + make_interval(secs => least(greatest(p_espera, 1), 3600)), fallos = 0, fallando_desde = null, detalle = null, ultimo_ok_at = now();
  return v;
end;
$$;

-- La norma pide reintentar al menos cada hora.
create function public.verifactu_fallo(p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.verifactu_emisor set fallos = fallos + 1, fallando_desde = coalesce(fallando_desde, now()), detalle = left(p_motivo, 200),
    proximo_at = now() + least(3600, 60 * power(2, least(fallos, 6))) * interval '1 second' where unica
$$;
revoke all on function public.verifactu_lote(), public.verifactu_guardar_respuesta(jsonb, text, int), public.verifactu_fallo(text) from public, anon, authenticated;
grant execute on function public.verifactu_lote(), public.verifactu_guardar_respuesta(jsonb, text, int), public.verifactu_fallo(text) to service_role;

-- Repite un registro rechazado con los datos del cliente ya buenos. El rechazado se conserva.
create function public.verifactu_corregir(p_seq bigint, p_nombre text, p_nif text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  r public.verifactu_registros%rowtype; k public.verifactu_cadena%rowtype; v_estado text;
  v_nif text := upper(regexp_replace(coalesce(p_nif, ''), '[^A-Za-z0-9]', '', 'g')); v_generado text; v_huella text;
begin
  if public.is_admin() is not true then raise exception 'Solo administración' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_nombre, ''))) < 2 or v_nif !~ '^([0-9]{8}[A-Z]|[KLMXYZ][0-9]{7}[A-Z]|[A-HJNP-SUVW][0-9]{7}[0-9A-J])$' then
    raise exception 'Pon el nombre fiscal y un NIF válido' using errcode = '22023';
  end if;
  select * into strict k from public.verifactu_cadena for update;
  select n.estado into v_estado from public.verifactu_envios n where n.seq = p_seq for update;
  if v_estado is distinct from 'rechazado' then raise exception 'Este registro no está rechazado' using errcode = '55000'; end if;
  select * into strict r from public.verifactu_registros where seq = p_seq;
  v_generado := public.verifactu_fecha_hora(clock_timestamp());
  select h.huella into strict v_huella from public.facturacion_verifactu_hash_alta(r.registro->>'nif', r.registro->>'numero',
    to_date(r.registro->>'fecha', 'DD-MM-YYYY'), r.registro->>'tipo', (r.registro->>'cuota_total')::numeric, (r.registro->>'importe_total')::numeric,
    k.ultimo->>'huella', v_generado) h;
  insert into public.verifactu_registros (seq, documento_id, entorno, huella, registro)
  values (k.ultimo_seq + 1, r.documento_id, r.entorno, v_huella, r.registro || jsonb_build_object('subsanacion', true, 'rechazo_previo', 'X',
    'destinatario', jsonb_build_object('nombre', btrim(p_nombre), 'nif', v_nif), 'anterior', k.ultimo, 'generado', v_generado, 'huella', v_huella));
  insert into public.verifactu_envios (seq) values (k.ultimo_seq + 1);
  update public.verifactu_envios set estado = 'corregido' where seq = p_seq;
  update public.verifactu_cadena set ultimo_seq = k.ultimo_seq + 1,
    ultimo = jsonb_build_object('nif', r.registro->>'nif', 'numero', r.registro->>'numero', 'fecha', r.registro->>'fecha', 'huella', v_huella);
  return k.ultimo_seq + 1;
end;
$$;

create function public.verifactu_estado()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if public.is_admin() is not true then raise exception 'Solo administración' using errcode = '42501'; end if;
  select jsonb_build_object('entorno', c.entorno, 'instalacion', c.instalacion, 'productor', c.productor, 'productor_nif', c.productor_nif,
    'productor_direccion', c.productor_direccion, 'activado_at', c.activado_at, 'fallando_desde', e.fallando_desde, 'detalle', e.detalle, 'ultimo_ok_at', e.ultimo_ok_at,
    'total', (select count(*) from public.verifactu_registros),
    'pendientes', (select count(*) from public.verifactu_envios where estado = 'pendiente'),
    'con_errores', (select count(*) from public.verifactu_envios where estado = 'con_errores'),
    'rechazados', coalesce((select jsonb_agg(jsonb_build_object('seq', n.seq, 'numero', r.registro->>'numero', 'codigo', n.codigo, 'detalle', n.detalle,
      'nombre', r.registro->'destinatario'->>'nombre', 'nif', r.registro->'destinatario'->>'nif') order by n.seq)
      from public.verifactu_envios n join public.verifactu_registros r on r.seq = n.seq where n.estado = 'rechazado'), '[]'::jsonb))
  into v from public.verifactu_config c join public.verifactu_emisor e on e.unica;
  return v;
end;
$$;
revoke all on function public.verifactu_corregir(bigint, text, text), public.verifactu_estado() from public, anon;
grant execute on function public.verifactu_corregir(bigint, text, text), public.verifactu_estado() to authenticated;
