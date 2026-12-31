-- NO VERI*FACTU (Orden HAC/1177/2024, arts. 6 a 9 y 14): los registros se guardan firmados y no se envían a Hacienda.
-- NACE APAGADO, como la modalidad con envío. Lo enciende solo el propietario de la base con verifactu_activar_sin_envio().
-- * Cada registro se firma dentro de la operación que crea la factura: sin firma no hay factura ni se gasta número.
-- * Registro de eventos aparte, también firmado y encadenado, con un resumen al menos cada 6 horas.
-- * Comprobación de huellas, firmas, cadena y fechas, con alarma; exportación por periodo.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'http') then create extension if not exists http with schema extensions; end if;
end $$;

alter table public.verifactu_config add column modalidad text not null default 'con_envio' check (modalidad in ('con_envio', 'sin_envio'));
alter table public.verifactu_registros add column xml text;
alter table public.verifactu_cadena add column evento_seq bigint not null default 0, add column evento jsonb, add column certificado_caduca timestamptz;

create table public.verifactu_eventos (
  seq bigint primary key check (seq > 0),
  tipo text not null check (tipo in ('01', '02', '03', '04', '05', '06', '08', '09', '10', '90')),
  registro jsonb not null,
  huella text not null unique check (huella ~ '^[0-9A-F]{64}$'),
  xml text not null,
  creado_at timestamptz not null default now()
);
create index verifactu_eventos_creado_idx on public.verifactu_eventos (creado_at);
create index verifactu_registros_creado_idx on public.verifactu_registros (creado_at);
create trigger verifactu_eventos_inalterables before update or delete on public.verifactu_eventos for each row execute function public.verifactu_inalterable();
create trigger verifactu_eventos_no_truncate before truncate on public.verifactu_eventos for each statement execute function public.verifactu_inalterable();

-- La alarma sigue puesta hasta que, tras el registro estropeado, haya otros y la comprobación los dé por buenos (art. 6.f).
create table public.verifactu_comprobaciones (
  que text primary key check (que in ('facturas', 'eventos')),
  ultima_at timestamptz, registros int,
  alarma_seq bigint, alarma_at timestamptz, alarma_detalle text
);
insert into public.verifactu_comprobaciones (que) values ('facturas'), ('eventos');

do $$
declare t text;
begin
  foreach t in array array['verifactu_eventos', 'verifactu_comprobaciones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "%s: admin read" on public.%I for select to authenticated using ((select public.is_admin()))', t, t);
  end loop;
end $$;

-- El programa sirve para las dos modalidades. La versión cambia con cada cambio en la facturación, y con ella la declaración responsable.
create function public.verifactu_sistema()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('productor', c.productor, 'productor_nif', c.productor_nif, 'nombre', 'AbocadosOS', 'id', 'AO', 'version', '1.1.0',
    'instalacion', c.instalacion, 'solo_verifactu', 'N') from public.verifactu_config c
$$;

-- La función que guarda el certificado. Dos intentos: el primero puede encontrarla dormida.
create function public.verifactu_firmar_remoto(p_registro jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_clave text; v_estado int; v_cuerpo text; v_error text;
begin
  select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'service_role_key';
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');
  for i in 1..2 loop
    begin
      select h.status, h.content into v_estado, v_cuerpo from extensions.http((
        'POST', 'https://ucjkyjhvvdofyaizzdbk.supabase.co/functions/v1/verifactu-firma',
        array[extensions.http_header('Authorization', 'Bearer ' || v_clave)], 'application/json',
        jsonb_build_object('accion', 'firmar', 'registro', p_registro)::text)::extensions.http_request) h;
      if v_estado = 200 then return v_cuerpo::jsonb; end if;
      v_error := case when left(v_cuerpo, 1) = '{' then v_cuerpo::jsonb->>'error' else 'respuesta ' || v_estado end;
    exception when others then v_error := 'la función de firma no responde';
    end;
  end loop;
  raise exception 'No se ha podido firmar: %', coalesce(v_error, 'sin respuesta') using errcode = '58000';
end;
$$;

create function public.verifactu_firmar(p_registro jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare r jsonb := public.verifactu_firmar_remoto(p_registro);
begin
  if r->>'xml' is null or strpos(r->>'xml', p_registro->>'huella') = 0 or strpos(r->>'xml', '<ds:SignatureValue') = 0 then
    raise exception 'No se ha podido firmar: respuesta incompleta' using errcode = '58000';
  end if;
  update public.verifactu_cadena set certificado_caduca = (r->>'caduca')::timestamptz
  where unica and certificado_caduca is distinct from (r->>'caduca')::timestamptz;
  return r->>'xml';
end;
$$;

-- Registro de eventos: misma mecánica que las facturas, en su propia cadena.
create function public.verifactu_evento(p_tipo text, p_datos jsonb default null, p_otros text default null)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare k public.verifactu_cadena%rowtype; s jsonb := public.verifactu_sistema(); e jsonb := public.facturacion_emisor(); v_generado text; v_huella text; r jsonb;
begin
  select * into k from public.verifactu_cadena for update;
  if not found then raise exception 'VERI*FACTU no está activado' using errcode = '55000'; end if;
  v_generado := public.verifactu_fecha_hora(clock_timestamp());
  v_huella := upper(encode(extensions.digest(convert_to('NIF=' || (s->>'productor_nif') || '&ID=&IdSistemaInformatico=' || (s->>'id') || '&Version=' || (s->>'version')
    || '&NumeroInstalacion=' || (s->>'instalacion') || '&NIF=' || (e->>'nif') || '&TipoEvento=' || p_tipo || '&HuellaEvento=' || coalesce(k.evento->>'huella', '')
    || '&FechaHoraHusoGenEvento=' || v_generado, 'UTF8'), 'sha256'), 'hex'));
  r := jsonb_build_object('clase', 'evento', 'tipo', p_tipo, 'nif', e->>'nif', 'razon_social', e->>'nombre', 'generado', v_generado, 'huella', v_huella,
    'anterior', k.evento, 'otros', left(p_otros, 100), 'datos', p_datos, 'sistema', s);
  insert into public.verifactu_eventos (seq, tipo, registro, huella, xml) values (k.evento_seq + 1, p_tipo, r, v_huella, public.verifactu_firmar(r));
  update public.verifactu_cadena set evento_seq = k.evento_seq + 1, evento = jsonb_build_object('tipo', p_tipo, 'generado', v_generado, 'huella', v_huella) where unica;
  return k.evento_seq + 1;
end;
$$;

-- Apunta la anomalía, pone la alarma y avisa a administración solo la primera vez. La facturación no se para.
create function public.verifactu_anomalia(p_que text, p_hallazgo jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_seq bigint := (p_hallazgo->>'seq')::bigint; v_nueva boolean;
begin
  perform public.verifactu_evento(case p_que when 'facturas' then '04' else '06' end, p_hallazgo - 'seq');
  update public.verifactu_comprobaciones set alarma_seq = v_seq, alarma_at = now(), alarma_detalle = left(p_hallazgo->>'detalle', 200)
  where que = p_que and (alarma_seq is null or alarma_seq < v_seq) returning true into v_nueva;
  if v_nueva then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'verifactu_alarma', 'Un registro de facturación no es correcto',
      coalesce(p_hallazgo->'factura'->>'numero', 'Registro ' || v_seq) || ': ' || (p_hallazgo->>'detalle') || E'\nMíralo en Facturación.', '{}', now() + interval '30 days');
  end if;
end;
$$;

-- Antes de cada registro se comprueba el último (art. 7.i): que enlaza y que su hora no va por delante. Después, se firma.
create function public.verifactu_firmar_registro()
returns trigger language plpgsql security definer set search_path = public as $$
declare a public.verifactu_registros%rowtype; v_mal text; v_tipo text;
begin
  if (select modalidad from public.verifactu_config) is distinct from 'sin_envio' then return new; end if;
  if new.seq > 1 then
    select * into a from public.verifactu_registros where seq = new.seq - 1;
    if not found then v_tipo := '04'; v_mal := 'Falta el registro anterior';
    elsif a.huella is distinct from new.registro->'anterior'->>'huella' or a.registro->>'huella' <> a.huella
      or a.huella <> (case a.registro->>'clase' when 'alta' then (select h.huella from public.facturacion_verifactu_hash_alta(a.registro->>'nif', a.registro->>'numero',
          to_date(a.registro->>'fecha', 'DD-MM-YYYY'), a.registro->>'tipo', (a.registro->>'cuota_total')::numeric, (a.registro->>'importe_total')::numeric,
          coalesce(a.registro->'anterior'->>'huella', ''), a.registro->>'generado') h)
        else public.verifactu_huella_anulacion(a.registro->>'nif', a.registro->>'numero', a.registro->>'fecha', a.registro->'anterior'->>'huella', a.registro->>'generado') end)
      then v_tipo := '08'; v_mal := 'El último registro no está bien encadenado';
    elsif (a.registro->>'generado')::timestamptz > clock_timestamp() + interval '1 minute' then v_tipo := '13'; v_mal := 'La hora del último registro es posterior a la actual';
    end if;
    if v_mal is not null then
      perform public.verifactu_anomalia('facturas', jsonb_build_object('seq', new.seq - 1, 'tipo', v_tipo, 'detalle', v_mal,
        'factura', case when a.seq is not null then jsonb_build_object('nif', a.registro->>'nif', 'numero', a.registro->>'numero', 'fecha', a.registro->>'fecha') end));
    end if;
  end if;
  new.xml := public.verifactu_firmar(new.registro);
  return new;
end;
$$;
create trigger verifactu_firmar_registro before insert on public.verifactu_registros for each row execute function public.verifactu_firmar_registro();

-- Sin envío no hay cola: nada queda esperando a salir hacia Hacienda.
create function public.verifactu_sin_cola()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select modalidad from public.verifactu_config) = 'sin_envio' then return null; end if;
  return new;
end;
$$;
create trigger verifactu_sin_cola before insert on public.verifactu_envios for each row execute function public.verifactu_sin_cola();

-- En esta modalidad el QR apunta a otra dirección y el papel no puede llevar la frase «VERI*FACTU».
create or replace function public.verifactu_poner_qr()
returns trigger language plpgsql security definer set search_path = public as $$
declare c public.verifactu_config%rowtype; v_qr text;
begin
  select * into c from public.verifactu_config;
  if found and new.clase in ('factura', 'rectificativa') then
    v_qr := public.verifactu_url_qr(c.entorno, new.emisor->>'nif', new.numero, new.fecha_expedicion, new.total);
    if c.modalidad = 'sin_envio' then v_qr := replace(v_qr, '/ValidarQR?', '/ValidarQRNoVerifactu?'); end if;
    new.documento := new.documento || jsonb_build_object('verifactu', jsonb_build_object('entorno', c.entorno, 'modalidad', c.modalidad, 'qr', v_qr));
  end if;
  return new;
end;
$$;

do $parche$
declare v_def text := pg_get_functiondef('public.verifactu_registrar()'::regprocedure); v_nueva text;
begin
  v_nueva := regexp_replace(v_def, '''sistema'', jsonb_build_object\(.*?c\.instalacion\)', '''sistema'', public.verifactu_sistema()');
  if v_nueva = v_def or v_nueva like '%''version''%' then raise exception 'verifactu_registrar cambió'; end if;
  execute v_nueva;
end $parche$;

create function public.verifactu_activar_sin_envio(p_entorno text, p_productor text, p_productor_nif text, p_productor_direccion text)
returns text language plpgsql set search_path = public as $$
declare v text := public.verifactu_activar(p_entorno, p_productor, p_productor_nif, p_productor_direccion);
begin
  update public.verifactu_config set modalidad = 'sin_envio' where unica;
  perform public.verifactu_evento('01');  -- si la firma no funciona, no queda nada encendido
  return v;
end;
$$;

-- Pasar a enviar a Hacienda. A partir de aquí las facturas nuevas sí se remiten.
create function public.verifactu_pasar_a_envio()
returns void language plpgsql set search_path = public as $$
begin
  if (select modalidad from public.verifactu_config) is distinct from 'sin_envio' then raise exception 'No está en la modalidad sin envío'; end if;
  perform public.verifactu_evento('10', public.verifactu_datos_resumen());
  perform public.verifactu_evento('02');
  update public.verifactu_config set modalidad = 'con_envio' where unica;
end;
$$;

create function public.verifactu_id_huella(p public.verifactu_registros)
returns jsonb language sql immutable set search_path = public as $$
  select case when p.seq is not null then jsonb_build_object('nif', p.registro->>'nif', 'numero', p.registro->>'numero', 'fecha', p.registro->>'fecha', 'huella', p.huella) end
$$;

create function public.verifactu_sumas(p_desde bigint, p_hasta bigint)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('altas', count(*) filter (where registro->>'clase' = 'alta'), 'anulaciones', count(*) filter (where registro->>'clase' = 'anulacion'),
    'cuota', to_char(coalesce(sum((registro->>'cuota_total')::numeric), 0), 'FM999999999990.00'), 'importe', to_char(coalesce(sum((registro->>'importe_total')::numeric), 0), 'FM999999999990.00'))
  from public.verifactu_registros where seq between p_desde and p_hasta
$$;

-- Lo ocurrido desde el resumen anterior, él incluido: es un evento más.
create function public.verifactu_datos_resumen()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_ev bigint; v_tipos jsonb; a public.verifactu_registros%rowtype; z public.verifactu_registros%rowtype; v_desde bigint;
begin
  select coalesce(max(seq), 0) into v_ev from public.verifactu_eventos where tipo = '10';
  select coalesce((select (registro->'datos'->>'hasta_seq')::bigint from public.verifactu_eventos where seq = v_ev), 0) into v_desde;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', t.tipo, 'numero', least(t.n, 9999)) order by t.tipo), '[]') into v_tipos
  from (select tipo, count(*) n from public.verifactu_eventos where seq >= greatest(v_ev, 1) group by tipo) t;
  -- Sin nada que contar se dice así: cero resúmenes desde el arranque no puede pasar, porque el arranque ya es un evento.
  select * into a from public.verifactu_registros where seq > v_desde order by seq limit 1;
  select * into z from public.verifactu_registros where seq > v_desde order by seq desc limit 1;
  return jsonb_build_object('tipos', v_tipos, 'inicial', public.verifactu_id_huella(a), 'final', public.verifactu_id_huella(z), 'hasta_seq', coalesce(z.seq, v_desde))
    || public.verifactu_sumas(v_desde + 1, coalesce(z.seq, v_desde));
end;
$$;

-- El reloj pasa cada hora y resume cada 5: si una vuelta falla, aún quedan intentos antes de las 6 que pide la norma.
create function public.verifactu_resumen()
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint; v_caduca timestamptz;
begin
  if (select modalidad from public.verifactu_config) is distinct from 'sin_envio' then return null; end if;
  perform 1 from public.verifactu_cadena for update;
  if exists (select 1 from public.verifactu_eventos where tipo in ('01', '10') and creado_at > now() - interval '4 hours 50 minutes') then return null; end if;
  v := public.verifactu_evento('10', public.verifactu_datos_resumen());
  select certificado_caduca into v_caduca from public.verifactu_cadena;
  if v_caduca < now() + interval '30 days' and not exists (select 1 from public.notificaciones where tipo = 'verifactu_certificado' and expires_at > now()) then
    insert into public.notificaciones (audience, tipo, titulo, cuerpo, payload, expires_at)
    values ('admin', 'verifactu_certificado', 'Caduca el certificado de las facturas', 'El ' || to_char(v_caduca at time zone 'Europe/Madrid', 'DD-MM-YYYY')
      || E'. Sin uno nuevo no se podrá facturar.', '{}', now() + interval '7 days');
  end if;
  return v;
end;
$$;

-- Un tramo para comprobar o remitir. Los días son de Madrid, ambos incluidos.
create function public.verifactu_tramo(p_que text, p_desde date default null, p_hasta date default null, p_tras bigint default 0, p_limite int default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb; t text := case p_que when 'facturas' then 'verifactu_registros' when 'eventos' then 'verifactu_eventos' end;
begin
  if t is null then raise exception 'que no válido' using errcode = '22023'; end if;
  execute format($q$
    select jsonb_agg(jsonb_build_object('seq', r.seq, 'registro', r.registro, 'huella', r.huella, 'xml', r.xml, 'previa',
      (select jsonb_build_object('seq', a.seq, 'huella', a.huella, 'generado', a.registro->>'generado') from public.%1$I a where a.seq < r.seq order by a.seq desc limit 1)) order by r.seq)
    from (select * from public.%1$I x where x.seq > $1 and ($2 is null or x.creado_at >= $2::timestamp at time zone 'Europe/Madrid')
      and ($3 is null or x.creado_at < ($3 + 1)::timestamp at time zone 'Europe/Madrid') order by x.seq limit $4) r $q$, t)
  into v using p_tras, p_desde, p_hasta, least(greatest(p_limite, 1), 1000);
  return jsonb_build_object('entorno', (select entorno from public.verifactu_config), 'filas', coalesce(v, '[]'::jsonb));
end;
$$;

create function public.verifactu_comprobado(p_que text, p_registros int, p_primero bigint, p_ultimo bigint, p_hallazgos jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare h jsonb; v_max bigint := (select max((x->>'seq')::bigint) from jsonb_array_elements(p_hallazgos) x); v_final bigint;
begin
  if (select modalidad from public.verifactu_config) is distinct from 'sin_envio' then return; end if;
  perform 1 from public.verifactu_cadena for update;
  perform public.verifactu_evento(case p_que when 'facturas' then '03' else '05' end, jsonb_build_object('registros', p_registros));
  for h in select x from jsonb_array_elements(p_hallazgos) with ordinality t(x, i) order by i limit 20 loop
    perform public.verifactu_anomalia(p_que, h);
  end loop;
  update public.verifactu_comprobaciones set ultima_at = now(), registros = p_registros where que = p_que;
  -- La alarma solo se quita si se ha mirado todo, sin saltos, desde lo estropeado hasta el final, y lo posterior está bien.
  v_final := case p_que when 'facturas' then (select max(r.seq) from public.verifactu_registros r where r.creado_at < now() - interval '10 minutes')
                        else (select max(e.seq) from public.verifactu_eventos e where e.creado_at < now() - interval '10 minutes') end;
  update public.verifactu_comprobaciones set alarma_seq = null, alarma_at = null, alarma_detalle = null
  where que = p_que and p_primero <= alarma_seq and alarma_seq < p_ultimo and p_ultimo >= coalesce(v_final, 0)
    and p_registros = p_ultimo - p_primero + 1 and coalesce(v_max, 0) <= alarma_seq;
end;
$$;

create function public.verifactu_evento_otros(p_otros text)
returns bigint language sql security definer set search_path = public as $$ select public.verifactu_evento('90', null, p_otros) $$;

-- Exportar deja constancia firmada (art. 9.1, h e i). Devuelve los XML tal y como se guardaron.
create function public.verifactu_exportar(p_que text, p_desde date, p_hasta date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ini timestamptz := p_desde::timestamp at time zone 'Europe/Madrid'; v_fin timestamptz := (p_hasta + 1)::timestamp at time zone 'Europe/Madrid'; a jsonb; z jsonb; s1 bigint; s2 bigint; n int; v jsonb;
begin
  if public.is_admin() is not true then raise exception 'Solo administración' using errcode = '42501'; end if;
  if p_hasta < p_desde or p_hasta - p_desde > 92 then raise exception 'Elige un periodo de hasta tres meses' using errcode = '22023'; end if;
  if p_que = 'facturas' then
    select min(r.seq), max(r.seq), count(*) into s1, s2, n from public.verifactu_registros r where r.creado_at >= v_ini and r.creado_at < v_fin;
    select public.verifactu_id_huella(r) into a from public.verifactu_registros r where r.seq = s1;
    select public.verifactu_id_huella(r) into z from public.verifactu_registros r where r.seq = s2;
  elsif p_que = 'eventos' then
    select min(e.seq), max(e.seq), count(*) into s1, s2, n from public.verifactu_eventos e where e.creado_at >= v_ini and e.creado_at < v_fin;
    select jsonb_build_object('tipo', e.tipo, 'generado', e.registro->>'generado', 'huella', e.huella) into a from public.verifactu_eventos e where e.seq = s1;
    select jsonb_build_object('tipo', e.tipo, 'generado', e.registro->>'generado', 'huella', e.huella) into z from public.verifactu_eventos e where e.seq = s2;
  else raise exception 'que no válido' using errcode = '22023';
  end if;
  if n = 0 then return '[]'; end if;
  perform public.verifactu_evento(case p_que when 'facturas' then '08' else '09' end, jsonb_build_object('desde', public.verifactu_fecha_hora(v_ini),
    'hasta', public.verifactu_fecha_hora(v_fin - interval '1 second'), 'numero', n, 'inicial', a, 'final', z)
    || case when p_que = 'facturas' then public.verifactu_sumas(s1, s2) else '{}'::jsonb end);
  if p_que = 'facturas' then
    select jsonb_agg(jsonb_build_object('nombre', lpad(r.seq::text, 8, '0') || '-' || (r.registro->>'clase') || '-' || (r.registro->>'numero') || '.xml', 'xml', r.xml) order by r.seq)
    into v from public.verifactu_registros r where r.seq between s1 and s2;
  else
    select jsonb_agg(jsonb_build_object('nombre', lpad(e.seq::text, 8, '0') || '-evento-' || e.tipo || '.xml', 'xml', e.xml) order by e.seq)
    into v from public.verifactu_eventos e where e.seq between s1 and s2;
  end if;
  return v;
end;
$$;

-- Seguir la cadena hacia delante y hacia atrás (art. 7.h), diciendo si cada salto es correcto.
create function public.verifactu_cadena_ver(p_que text, p_antes_de bigint default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if public.is_admin() is not true then raise exception 'Solo administración' using errcode = '42501'; end if;
  with t as (
    select r.seq, r.registro, r.huella from public.verifactu_registros r where p_que = 'facturas'
    union all select e.seq, e.registro, e.huella from public.verifactu_eventos e where p_que = 'eventos'
  ), p as (select * from t where p_antes_de is null or seq < p_antes_de order by seq desc limit 25)
  select jsonb_agg(jsonb_build_object('seq', p.seq, 'clase', p.registro->>'clase', 'tipo', p.registro->>'tipo', 'numero', p.registro->>'numero', 'importe', p.registro->>'importe_total',
    'generado', p.registro->>'generado', 'huella', p.huella,
    'enlaza', (p.registro->'anterior'->>'huella') is not distinct from (select a.huella from t a where a.seq = p.seq - 1),
    'en_hora', (p.registro->>'generado')::timestamptz <= now() + interval '1 minute'
      and coalesce((select (a.registro->>'generado')::timestamptz <= (p.registro->>'generado')::timestamptz from t a where a.seq = p.seq - 1), true)) order by p.seq desc)
  into v from p;
  return coalesce(v, '[]'::jsonb);
end;
$$;

alter function public.verifactu_estado() rename to verifactu_estado_envio;
create function public.verifactu_estado()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb := public.verifactu_estado_envio();
begin
  if v is null then return null; end if;
  return v || jsonb_build_object('sistema', public.verifactu_sistema(), 'modalidad', (select modalidad from public.verifactu_config),
    'certificado_caduca', (select certificado_caduca from public.verifactu_cadena), 'eventos', (select evento_seq from public.verifactu_cadena),
    'comprobaciones', (select jsonb_object_agg(que, to_jsonb(c) - 'que') from public.verifactu_comprobaciones c));
end;
$$;

do $$
declare f regprocedure;
begin
  foreach f in array array['public.verifactu_sistema()', 'public.verifactu_firmar_remoto(jsonb)', 'public.verifactu_firmar(jsonb)', 'public.verifactu_evento(text, jsonb, text)',
    'public.verifactu_anomalia(text, jsonb)', 'public.verifactu_firmar_registro()', 'public.verifactu_sin_cola()', 'public.verifactu_id_huella(public.verifactu_registros)',
    'public.verifactu_sumas(bigint, bigint)', 'public.verifactu_datos_resumen()', 'public.verifactu_resumen()', 'public.verifactu_estado_envio()',
    'public.verifactu_activar_sin_envio(text, text, text, text)', 'public.verifactu_pasar_a_envio()', 'public.verifactu_tramo(text, date, date, bigint, int)',
    'public.verifactu_comprobado(text, int, bigint, bigint, jsonb)', 'public.verifactu_evento_otros(text)', 'public.verifactu_exportar(text, date, date)',
    'public.verifactu_cadena_ver(text, bigint)', 'public.verifactu_estado()']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.verifactu_tramo(text, date, date, bigint, int), public.verifactu_comprobado(text, int, bigint, bigint, jsonb), public.verifactu_evento_otros(text) to service_role;
grant execute on function public.verifactu_exportar(text, date, date), public.verifactu_cadena_ver(text, bigint), public.verifactu_estado() to authenticated;

do $cron$ begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('verifactu-resumen', '7 * * * *', 'select public.verifactu_resumen()');
    perform cron.schedule('verifactu-comprobar', '20 2 * * *', $job$
      select net.http_post(
        url := 'https://ucjkyjhvvdofyaizzdbk.supabase.co/functions/v1/verifactu-firma',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
        body := jsonb_build_object('accion', 'comprobar', 'desde', (now() at time zone 'Europe/Madrid')::date - 35), timeout_milliseconds := 120000)
      where exists (select 1 from public.verifactu_config where modalidad = 'sin_envio')
    $job$);
  end if;
end $cron$;
