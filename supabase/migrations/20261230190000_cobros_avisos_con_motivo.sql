-- Cobros: los avisos de cierre se resuelven con motivo, y todo cambio queda registrado.
-- «Marcar cuadrado» quitaba el aviso con cualquier nota, sin cobro ni deuda.

alter table public.cobros_cierre_cuadres
  add column if not exists motivo text
    check (motivo in ('cobrado', 'pendiente', 'error')),
  add column if not exists contact_nombre text,
  add column if not exists fecha_cobro date,
  add column if not exists metodo_cobro public.cobros_metodo_cobro,
  add column if not exists movimiento_id uuid references public.cobros_movimientos(id) on delete set null;

-- Historial: no se escribe ni se borra desde la app.
create table if not exists public.cobros_historial (
  id bigint generated always as identity primary key,
  tabla text not null,
  registro_id text not null,
  accion text not null check (accion in ('alta', 'edicion', 'borrado')),
  antes jsonb,
  despues jsonb,
  actor_id uuid,
  actor_nombre text not null,
  registrado_at timestamptz not null default now()
);
create index if not exists cobros_historial_registro on public.cobros_historial (tabla, registro_id, registrado_at desc);
alter table public.cobros_historial enable row level security;
revoke all on public.cobros_historial from public, anon, authenticated;
grant select on public.cobros_historial to authenticated;
drop policy if exists "cobros_historial: admin lee" on public.cobros_historial;
create policy "cobros_historial: admin lee" on public.cobros_historial
  for select to authenticated using ((select public.is_admin()));

create or replace function public.cobros_registrar_historial()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_actor uuid := auth.uid();
  v_nombre text;
  v_antes jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_despues jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and v_antes - 'updated_at' = v_despues - 'updated_at' then return null; end if;
  select display_name into v_nombre from public.profiles where id = v_actor;
  insert into public.cobros_historial (tabla, registro_id, accion, antes, despues, actor_id, actor_nombre)
  values (
    tg_table_name,
    coalesce(v_despues, v_antes) ->> tg_argv[0],
    case tg_op when 'INSERT' then 'alta' when 'UPDATE' then 'edicion' else 'borrado' end,
    v_antes, v_despues, v_actor,
    coalesce(nullif(v_nombre, ''), case when v_actor is null then 'Sistema' else 'Usuario sin perfil' end));
  return null;
end $$;
revoke all on function public.cobros_registrar_historial() from public, anon, authenticated;

drop trigger if exists cobros_movimientos_historial on public.cobros_movimientos;
create trigger cobros_movimientos_historial after insert or update or delete on public.cobros_movimientos
  for each row execute function public.cobros_registrar_historial('id');
drop trigger if exists cobros_clientes_historial on public.cobros_clientes;
create trigger cobros_clientes_historial after insert or update or delete on public.cobros_clientes
  for each row execute function public.cobros_registrar_historial('id');
drop trigger if exists cobros_cierre_cuadres_historial on public.cobros_cierre_cuadres;
create trigger cobros_cierre_cuadres_historial after insert or update or delete on public.cobros_cierre_cuadres
  for each row execute function public.cobros_registrar_historial('id');
drop trigger if exists cobros_cliente_enlace_historial on public.cobros_cliente_enlace;
create trigger cobros_cliente_enlace_historial after insert or update or delete on public.cobros_cliente_enlace
  for each row execute function public.cobros_registrar_historial('contact_id');

create or replace function public.cobros_cierre_resolver(
  p_jornada_id uuid,
  p_contact_key text,
  p_importe numeric,
  p_motivo text,
  p_numero_factura text default null,
  p_cliente_id uuid default null,
  p_cliente_nuevo text default null,
  p_fecha_cobro date default null,
  p_metodo_cobro public.cobros_metodo_cobro default null,
  p_nota text default null
) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_doc text := nullif(btrim(coalesce(p_numero_factura, '')), '');
  v_nuevo text := nullif(btrim(coalesce(p_cliente_nuevo, '')), '');
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_fecha date;
  v_volcada timestamptz;
  v_doc_fecha date;
  v_doc_total numeric;
  v_pago record;
  v_linea record;
  v_contact text;
  v_cli uuid;
  v_mov uuid;
  v_enlace_nuevo boolean := false;
begin
  if (public.is_admin() or public.es_gestor_cobros()) is not true then
    raise exception 'sin permiso para resolver avisos de cobros';
  end if;
  if p_motivo is null or p_motivo not in ('cobrado', 'pendiente', 'error') then
    raise exception 'elige un motivo';
  end if;

  -- Bloquea la jornada: dos personas no pueden resolver el mismo aviso a la vez.
  select fecha, deuda_cobros_at into v_fecha, v_volcada from public.repartos_jornada where id = p_jornada_id for update;
  if v_volcada is null then raise exception 'ese cierre todavía no está aprobado'; end if;
  select l.contact_id, l.contact_nombre into v_linea
    from public.repartos_jornada_lineas l
   where l.jornada_id = p_jornada_id and l.forma_pago = 'deuda' and not l.cobro_anterior
     and l.importe = p_importe and l.importe <> 0
     and public.repartos_linea_contact_key(l.contact_id, l.contact_nombre) = p_contact_key
   limit 1;
  if not found then raise exception 'esa línea ya no está en el cierre: recarga la página'; end if;
  if exists (select 1 from public.cobros_cierre_cuadres c
              where c.jornada_id = p_jornada_id and c.contact_key = p_contact_key and c.importe = p_importe) then
    raise exception 'este aviso ya está resuelto: recarga la página';
  end if;

  if p_motivo = 'error' then
    if length(coalesce(v_nota, '')) < 10 then
      raise exception 'explica cuál fue el error (mínimo 10 letras)';
    end if;
    insert into public.cobros_cierre_cuadres (jornada_id, contact_key, contact_nombre, importe, accion, motivo, nota)
    values (p_jornada_id, p_contact_key, v_linea.contact_nombre, p_importe, 'cuadrado', 'error', v_nota);
    return null;
  end if;

  if p_motivo = 'cobrado' then
    if p_metodo_cobro is null then raise exception 'indica cómo se cobró'; end if;
    if p_fecha_cobro is null then raise exception 'indica qué día se cobró'; end if;
    if p_fecha_cobro > v_hoy then raise exception 'la fecha de cobro no puede ser futura'; end if;
    if p_fecha_cobro < v_fecha then raise exception 'la fecha de cobro es anterior a la entrega'; end if;
  end if;

  v_contact := nullif(v_linea.contact_id, '');
  if v_doc is not null then
    perform pg_advisory_xact_lock(hashtext('cobros_aviso:' || v_doc));
    select f.contact_id, f.fecha, f.total into v_contact, v_doc_fecha, v_doc_total from public.manager_facturas f
     where f.tipo = 'VENTA' and f.doc_number = v_doc order by f.fecha desc limit 1;
    if not found then raise exception 'factura % no encontrada en Holded', v_doc; end if;
    if nullif(v_linea.contact_id, '') is not null and v_contact is distinct from v_linea.contact_id then
      raise exception 'la factura % es de otro cliente', v_doc;
    end if;
    if v_doc_fecha not between v_fecha - 3 and v_fecha + 3 then
      raise exception 'la factura % es del %, no de esta entrega', v_doc, to_char(v_doc_fecha, 'DD/MM/YYYY');
    end if;
    if exists (select 1 from public.cobros_cierre_cuadres c where c.numero_factura = v_doc) then
      raise exception 'la factura % ya se usó en otro aviso', v_doc;
    end if;
    if abs(v_doc_total - p_importe) >= 0.02 and v_nota is null then
      raise exception 'el importe no coincide con la factura %: explica por qué en la nota', v_doc;
    end if;
    if v_nota is null and exists (select 1 from public.cobros_movimientos m where m.numero_factura = v_doc) then
      raise exception 'la factura % ya estaba en Cobros: explica en la nota por qué es esta entrega', v_doc;
    end if;
  elsif v_nota is null and exists (
    select 1 from public.manager_facturas f
     where f.tipo = 'VENTA' and f.contact_id = v_contact and f.fecha between v_fecha - 3 and v_fecha + 3
       and not exists (select 1 from public.cobros_cierre_cuadres c where c.numero_factura = f.doc_number)
  ) then
    raise exception 'hay facturas de este cliente esos días: elige una o explica en la nota por qué no';
  end if;

  select cliente_id into v_cli from public.cobros_cliente_enlace where contact_id = v_contact;
  if v_cli is null then
    if p_cliente_id is not null then
      v_cli := p_cliente_id;
    elsif v_nuevo is not null then
      if exists (select 1 from public.cobros_clientes where lower(nombre) = lower(v_nuevo)) then
        raise exception 'ya hay una ficha «%»: elígela en la lista', v_nuevo;
      end if;
      insert into public.cobros_clientes (nombre) values (v_nuevo) returning id into v_cli;
    else
      raise exception 'elige la ficha de Cobros o crea una nueva';
    end if;
    if v_contact is not null then
      insert into public.cobros_cliente_enlace (contact_id, cliente_id) values (v_contact, v_cli);
      v_enlace_nuevo := true;
    end if;
  end if;

  if v_doc is not null then
    perform public.cobros_insertar_factura_venta(v_doc, v_cli, p_jornada_id, 'Cierre de reparto · aviso resuelto');
    select m.id into v_mov from public.cobros_movimientos m where m.numero_factura = v_doc and m.cliente_id = v_cli
     order by m.created_at desc limit 1;
    if v_mov is null then raise exception 'la factura % ya está en la ficha de otro cliente', v_doc; end if;
  else
    insert into public.cobros_movimientos
      (cliente_id, tipo, fecha_factura, fecha_vencimiento, importe, pagado, concepto, origen_jornada_id)
    values (v_cli, 'Factura', v_fecha, (date_trunc('month', v_fecha) + interval '1 month - 1 day')::date,
            p_importe, false, 'Cierre de reparto · sin documento en Holded', p_jornada_id)
    returning id into v_mov;
  end if;

  if p_motivo = 'cobrado' then
    -- Si ya constaba cobrada, se respeta lo apuntado.
    update public.cobros_movimientos
       set pagado = true, importe_cobrado = importe, fecha_cobro = p_fecha_cobro, metodo_cobro = p_metodo_cobro
     where id = v_mov and not pagado;
  end if;
  select pagado, fecha_cobro, metodo_cobro into v_pago from public.cobros_movimientos where id = v_mov;
  if p_motivo = 'pendiente' and v_pago.pagado then
    raise exception 'la factura % ya consta cobrada en Cobros: elige «Ya cobrado»', v_doc;
  end if;

  insert into public.cobros_cierre_cuadres
    (jornada_id, contact_key, contact_nombre, importe, accion, motivo, numero_factura, fecha_cobro, metodo_cobro, movimiento_id, nota)
  values (p_jornada_id, p_contact_key, v_linea.contact_nombre, p_importe,
          case when v_doc is null then 'cuadrado' else 'factura' end, p_motivo, v_doc,
          case when p_motivo = 'cobrado' then v_pago.fecha_cobro end,
          case when p_motivo = 'cobrado' then v_pago.metodo_cobro end, v_mov, v_nota);

  -- Ficha recién enlazada: el resto de su deuda con factura pasa sola, como hasta ahora.
  if v_enlace_nuevo and public.is_admin() then
    perform public.cobros_cliente_enlazar(v_contact, v_cli);
  end if;
  return v_mov;
end $$;
revoke all on function public.cobros_cierre_resolver(uuid, text, numeric, text, text, uuid, text, date, public.cobros_metodo_cobro, text) from public, anon;
grant execute on function public.cobros_cierre_resolver(uuid, text, numeric, text, text, uuid, text, date, public.cobros_metodo_cobro, text) to authenticated;

-- La puerta antigua se cierra: una app sin actualizar no puede seguir quitando avisos sin motivo.
create or replace function public.cobros_cierre_cuadrar(
  p_jornada_id uuid, p_contact_key text, p_importe numeric,
  p_numero_factura text default null, p_cliente_id uuid default null, p_nota text default null
) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  raise exception 'actualiza la app: ahora hay que elegir un motivo';
end $$;

-- Tampoco escribiendo directamente en la tabla.
drop policy if exists "cobros_cierre_cuadres: admin rw" on public.cobros_cierre_cuadres;
drop policy if exists "cobros_cierre_cuadres: admin lee" on public.cobros_cierre_cuadres;
create policy "cobros_cierre_cuadres: admin lee" on public.cobros_cierre_cuadres
  for select to authenticated using ((select public.is_admin()) or (select public.es_gestor_cobros()));

create or replace function public.cobros_cierre_resueltos(p_limite int default 50)
returns table (id uuid, fecha date, repartidor text, contact_nombre text, importe numeric, motivo text,
               numero_factura text, fecha_cobro date, metodo_cobro text, nota text, resuelto_at timestamptz, resuelto_por text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if (public.is_admin() or public.es_gestor_cobros()) is not true then
    raise exception 'sin permiso para ver los avisos de cobros';
  end if;
  return query
  select c.id, j.fecha, e.nombre::text,
         coalesce(c.contact_nombre, l.contact_nombre, c.contact_key), c.importe, c.motivo,
         c.numero_factura, c.fecha_cobro, c.metodo_cobro::text, c.nota, c.created_at,
         coalesce(nullif(p.display_name, ''), 'Sistema')
    from public.cobros_cierre_cuadres c
    join public.repartos_jornada j on j.id = c.jornada_id
    left join public.empleados e on e.id = j.empleado_id
    left join public.profiles p on p.id = c.created_by
    left join lateral (
      select x.contact_nombre from public.repartos_jornada_lineas x
       where x.jornada_id = c.jornada_id and x.importe = c.importe
         and public.repartos_linea_contact_key(x.contact_id, x.contact_nombre) = c.contact_key
       limit 1) l on true
   order by c.created_at desc
   limit least(greatest(coalesce(p_limite, 50), 1), 200);
end $$;
revoke all on function public.cobros_cierre_resueltos(int) from public, anon;
grant execute on function public.cobros_cierre_resueltos(int) to authenticated;

-- Los cuatro que Luis pasó a pendiente el 30-12-2026.
update public.cobros_cierre_cuadres set motivo = 'pendiente'
 where motivo is null and nota like 'Pasada a Cobros como pendiente el 30-12-2026 (Luis).%';
