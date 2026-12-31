-- VERI*FACTU (RD 1007/2023, Orden HAC/1177/2024): registro de cada factura y rectificativa propia.
-- NACE APAGADO: sin fila en verifactu_config todo sigue igual. Lo enciende solo el propietario de la base con verifactu_activar().
-- * El registro nace en la misma operación que la factura: o existen los dos o ninguno.
-- * Los albaranes no son facturas y no llevan registro; lo lleva la factura que los agrupa.
-- * Una factura registrada ya no se cambia con su mismo número: la corrección sale como rectificativa.

create table public.verifactu_config (
  unica boolean primary key default true check (unica),
  entorno text not null check (entorno in ('pruebas', 'produccion')),
  instalacion text not null check (length(instalacion) between 3 and 100),
  productor text not null check (length(productor) between 3 and 120),
  productor_nif text not null check (productor_nif ~ '^[A-Z0-9]{9}$'),
  productor_direccion text not null check (length(productor_direccion) between 5 and 200),
  activado_at timestamptz not null default now()
);

create table public.verifactu_registros (
  seq bigint primary key check (seq > 0),
  documento_id uuid not null references public.facturacion_documentos(id) on delete restrict,
  entorno text not null check (entorno in ('pruebas', 'produccion')),
  registro jsonb not null,
  huella text not null unique check (huella ~ '^[0-9A-F]{64}$'),
  creado_at timestamptz not null default now()
);
create unique index verifactu_registros_documento_idx on public.verifactu_registros (documento_id);

-- La fila se bloquea en cada factura: una sola cadena, sin huecos.
create table public.verifactu_cadena (
  unica boolean primary key default true references public.verifactu_config(unica) on delete restrict,
  ultimo_seq bigint not null default 0,
  ultimo jsonb
);

-- Aparte del registro, que no se toca nunca: su estado en Hacienda sí cambia.
create table public.verifactu_envios (
  seq bigint primary key references public.verifactu_registros(seq) on delete restrict,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aceptado', 'con_errores', 'rechazado', 'corregido')),
  csv text, codigo text, detalle text, contestado_at timestamptz
);
create index verifactu_envios_pendientes_idx on public.verifactu_envios (seq) where estado in ('pendiente', 'rechazado');

create function public.verifactu_inalterable()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Los registros de facturación son inalterables' using errcode = '55000';
end;
$$;
revoke all on function public.verifactu_inalterable() from public, anon, authenticated;
create trigger verifactu_registros_inalterables before update or delete on public.verifactu_registros
  for each row execute function public.verifactu_inalterable();
create trigger verifactu_registros_no_truncate before truncate on public.verifactu_registros
  for each statement execute function public.verifactu_inalterable();

do $$
declare t text;
begin
  foreach t in array array['verifactu_config', 'verifactu_registros', 'verifactu_cadena', 'verifactu_envios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "%s: admin read" on public.%I for select to authenticated using ((select public.is_admin()))', t, t);
  end loop;
end $$;

-- AAAA-MM-DDThh:mm:ss+hh:mm en hora de Madrid, con el cambio de verano.
create function public.verifactu_fecha_hora(p_at timestamptz)
returns text language sql stable set search_path = public as $$
  select to_char(p_at at time zone 'Europe/Madrid', 'YYYY-MM-DD"T"HH24:MI:SS') || '+'
    || to_char((p_at at time zone 'Europe/Madrid') - (p_at at time zone 'UTC'), 'HH24:MI')
$$;
revoke all on function public.verifactu_fecha_hora(timestamptz) from public, anon, authenticated;

-- Dirección del QR (AEAT, v0.5.0). Los números propios solo llevan letras, cifras y guion: no hay nada que escapar.
create function public.verifactu_url_qr(p_entorno text, p_nif text, p_numero text, p_fecha date, p_total numeric)
returns text language plpgsql immutable set search_path = public as $$
begin
  if p_numero !~ '^[A-Za-z0-9-]{1,60}$' then raise exception 'número no válido para el QR: %', p_numero using errcode = '22023'; end if;
  return case p_entorno when 'produccion' then 'https://www2.agenciatributaria.gob.es' else 'https://prewww2.aeat.es' end
    || '/wlpl/TIKE-CONT/ValidarQR?nif=' || p_nif || '&numserie=' || p_numero
    || '&fecha=' || to_char(p_fecha, 'DD-MM-YYYY') || '&importe=' || to_char(p_total, 'FM999999999990.00');
end;
$$;
revoke all on function public.verifactu_url_qr(text, text, text, date, numeric) from public, anon, authenticated;

-- El QR queda dentro del documento congelado: lo impreso y lo reimpreso es siempre lo mismo.
create function public.verifactu_poner_qr()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_entorno text;
begin
  select c.entorno into v_entorno from public.verifactu_config c;
  if v_entorno is not null and new.clase in ('factura', 'rectificativa') then
    new.documento := new.documento || jsonb_build_object('verifactu', jsonb_build_object('entorno', v_entorno,
      'qr', public.verifactu_url_qr(v_entorno, new.emisor->>'nif', new.numero, new.fecha_expedicion, new.total)));
  end if;
  return new;
end;
$$;
revoke all on function public.verifactu_poner_qr() from public, anon, authenticated;
create trigger verifactu_poner_qr before insert on public.facturacion_documentos
  for each row execute function public.verifactu_poner_qr();

create function public.verifactu_registrar()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c public.verifactu_config%rowtype;
  k public.verifactu_cadena%rowtype;
  o public.facturacion_documentos%rowtype;
  v_nif text := upper(regexp_replace(coalesce(new.cliente->>'nif', ''), '[^A-Za-z0-9]', '', 'g'));
  v_tipo text := case new.clase when 'factura' then 'F1' else 'R1' end;
  v_base numeric; v_cuota numeric; v_generado text; v_huella text; v_id jsonb;
begin
  if new.clase not in ('factura', 'rectificativa') then return null; end if;
  select * into c from public.verifactu_config;
  if not found then return null; end if;

  if v_nif !~ '^([0-9]{8}[A-Z]|[KLMXYZ][0-9]{7}[A-Z]|[A-HJNP-SUVW][0-9]{7}[0-9A-J])$' then
    raise exception 'No se puede facturar a %: su NIF falta o no es válido', new.cliente->>'nombre' using errcode = '22023';
  end if;
  select coalesce(sum((i->>'base')::numeric), 0), coalesce(sum((i->>'cuota')::numeric), 0) into v_base, v_cuota
  from jsonb_array_elements(new.documento->'iva') i;
  if v_base <> new.base or v_cuota <> new.cuota or v_base + v_cuota <> new.total then
    raise exception 'El desglose de IVA de % no cuadra con su total', new.numero using errcode = '22023';
  end if;
  if new.clase = 'rectificativa' then
    select * into strict o from public.facturacion_documentos where id = new.corrige_id;
  end if;

  select * into strict k from public.verifactu_cadena for update;
  -- La hora se toma con la cadena bloqueada: el orden de las horas es el de los registros.
  v_generado := public.verifactu_fecha_hora(clock_timestamp());
  select h.huella into strict v_huella from public.facturacion_verifactu_hash_alta(new.emisor->>'nif', new.numero,
    new.fecha_expedicion, v_tipo, new.cuota, new.total, coalesce(k.ultimo->>'huella', ''), v_generado) h;
  v_id := jsonb_build_object('nif', new.emisor->>'nif', 'numero', new.numero, 'fecha', to_char(new.fecha_expedicion, 'DD-MM-YYYY'));

  insert into public.verifactu_registros (seq, documento_id, entorno, huella, registro)
  values (k.ultimo_seq + 1, new.id, c.entorno, v_huella, v_id || jsonb_build_object(
    'clase', 'alta', 'tipo', v_tipo, 'razon_social', new.emisor->>'nombre',
    'fecha_operacion', case when new.fecha_operacion <> new.fecha_expedicion then to_char(new.fecha_operacion, 'DD-MM-YYYY') end,
    'descripcion', case new.clase when 'factura' then 'Venta de frutas, verduras y alimentación' else 'Rectificación por diferencias de la factura ' || o.numero end,
    'destinatario', jsonb_build_object('nombre', new.cliente->>'nombre', 'nif', v_nif),
    'rectifica', case when o.id is not null then jsonb_build_object('nif', o.emisor->>'nif', 'numero', o.numero, 'fecha', to_char(o.fecha_expedicion, 'DD-MM-YYYY')) end,
    'iva', new.documento->'iva',
    'cuota_total', to_char(new.cuota, 'FM999999999990.00'), 'importe_total', to_char(new.total, 'FM999999999990.00'),
    'anterior', k.ultimo, 'generado', v_generado, 'huella', v_huella,
    'sistema', jsonb_build_object('productor', c.productor, 'productor_nif', c.productor_nif, 'nombre', 'AbocadosOS', 'id', 'AO',
      'version', '1.0.0', 'instalacion', c.instalacion)));
  insert into public.verifactu_envios (seq) values (k.ultimo_seq + 1);
  update public.verifactu_cadena set ultimo_seq = k.ultimo_seq + 1, ultimo = v_id || jsonb_build_object('huella', v_huella);
  return null;
end;
$$;
revoke all on function public.verifactu_registrar() from public, anon, authenticated;
create trigger verifactu_registrar after insert on public.facturacion_documentos
  for each row execute function public.verifactu_registrar();

do $parches$
declare v_def text; v_nueva text; f regprocedure;
begin
  -- Lo que se devuelve para imprimir es lo que ha quedado guardado, con su QR.
  foreach f in array array['public.facturacion_emitir_nave(uuid, jsonb)', 'public.facturacion_emitir_derivado(text, date, jsonb, jsonb, uuid, text, jsonb, uuid[])']::regprocedure[] loop
    v_def := pg_get_functiondef(f);
    v_nueva := replace(v_def, 'returning id into v_id;', 'returning id, documento into v_id, v_doc;');
    if v_nueva = v_def then raise exception '% cambió', f; end if;
    execute v_nueva;
  end loop;
  v_def := pg_get_functiondef('public.facturacion_documento_editable(uuid)'::regprocedure);
  v_nueva := replace(v_def, 'and d.pedido_wa_id is not null', 'and not exists (select 1 from public.verifactu_registros v where v.documento_id = d.id) and d.pedido_wa_id is not null');
  if v_nueva = v_def then raise exception 'facturacion_documento_editable cambió'; end if;
  execute v_nueva;
end $parches$;

-- Sin apagado: con VERI*FACTU, lo emitido se remite. Tampoco pasa de pruebas a producción en la misma base.
create function public.verifactu_activar(p_entorno text, p_productor text, p_productor_nif text, p_productor_direccion text)
returns text language plpgsql set search_path = public as $$
declare v_instalacion text := 'AO-' || to_char(now() at time zone 'UTC', 'YYMMDDHH24MISS');
begin
  if exists (select 1 from public.verifactu_config) then raise exception 'VERI*FACTU ya está activado'; end if;
  insert into public.verifactu_config (entorno, instalacion, productor, productor_nif, productor_direccion)
  values (p_entorno, v_instalacion, p_productor, p_productor_nif, p_productor_direccion);
  insert into public.verifactu_cadena default values;
  return v_instalacion;
end;
$$;
revoke all on function public.verifactu_activar(text, text, text, text) from public, anon, authenticated, service_role;
