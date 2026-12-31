-- El cierre del repartidor sale prehecho con sus pedidos del día; solo elige la forma de pago (Luis, 24-12-2026).
-- Cada línea queda unida a su factura propia: al revisar el cierre, efectivo y tarjeta la dejan cobrada y la
-- deuda pasa a Cobros como hasta ahora. Cuando se cobra allí, la factura también queda cobrada.
-- Con la emisión propia apagada no hay facturas propias y nada de esto actúa.

alter table public.repartos_jornada_lineas add column numero_documento text;
comment on column public.repartos_jornada_lineas.numero_documento is 'Factura propia de la entrega. La pone la base al guardar.';
create index repartos_jornada_lineas_numero_documento_idx on public.repartos_jornada_lineas (numero_documento) where numero_documento is not null;

create or replace function public.pedidos_wa_cierre_prehecho(p_fecha date)
returns table (contact_id text, contact_nombre text, importe numeric, numero_documento text, habitual text, pesado boolean)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare v_empleado uuid;
begin
  if not public.facturacion_emision_propia_activa() then return; end if;
  select e.id into v_empleado from public.empleados e where e.user_id = auth.uid() and e.activo limit 1;
  if v_empleado is null then return; end if;
  return query
  select mc.id, coalesce(mc.nombre, c.nombre), coalesce(d.total, n.total), d.numero,
    (select l.forma_pago from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
      where l.contact_id = mc.id and not l.cobro_anterior and j.fecha < p_fecha order by j.fecha desc, l.orden limit 1),
    n.guardado_at is not null
  from public.pedidos_wa_repartidor_del_dia(p_fecha) r
  join public.pedidos_wa p on p.id = r.pedido_id
  join public.pedidos_wa_clientes c on c.id = p.cliente_id
  left join public.manager_contactos mc on mc.id = c.holded_contact_id
  left join public.pedidos_wa_nave n on n.pedido_id = p.id
  left join public.facturacion_documentos d on d.pedido_wa_id = p.id
  where r.empleado_id = v_empleado and (n.guardado_at is null or coalesce(d.total, n.total) > 0)
  order by coalesce(p.override_salida, c.salida, 'PRIMERA'), coalesce(p.override_orden, 2147483647),
           lpad(coalesce(p.override_horario, c.horario), 5, '0') nulls last, c.nombre;
end;
$$;
revoke all on function public.pedidos_wa_cierre_prehecho(date) from public, anon;
grant execute on function public.pedidos_wa_cierre_prehecho(date) to authenticated;

-- La base une cada entrega con su factura (mismo cliente, mismo importe, ±1 día), la guarde quien la guarde.
-- Lo que mande la pantalla no cuenta: así nadie puede dar por cobrada la factura de otro.
create or replace function public.repartos_linea_unir_factura()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_fecha date;
begin
  new.numero_documento := null;
  if new.contact_id is null or new.cobro_anterior then return new; end if;
  select j.fecha into v_fecha from public.repartos_jornada j where j.id = new.jornada_id;
  select f.doc_number into new.numero_documento
  from public.manager_facturas f
  where f.tipo = 'VENTA' and f.id like 'ao-%' and f.contact_id = new.contact_id
    and f.fecha between v_fecha - 1 and v_fecha + 1 and abs(f.total - new.importe) < 0.02
    and not exists (select 1 from public.repartos_jornada_lineas l where l.numero_documento = f.doc_number and l.id <> new.id)
  order by abs(f.fecha - v_fecha), f.doc_number limit 1;
  return new;
end;
$$;
create trigger repartos_linea_unir_factura
  before insert or update on public.repartos_jornada_lineas
  for each row execute function public.repartos_linea_unir_factura();

-- Lo cobrado se recalcula entero cada vez desde cierres revisados y Cobros: no se puede sumar dos veces.
create or replace function public.facturacion_propia_recalcular_cobro(p_numero text)
returns void language sql security definer set search_path = public
as $$
  update public.manager_facturas f
  set payments_total = c.cobrado, payments_pending = f.total - c.cobrado,
      status = case when f.total - c.cobrado < 0.01 then 1 when c.cobrado > 0 then 2 else 0 end, updated_at = now()
  from (
    select least(x.total, greatest(
      coalesce((select sum(l.importe) from public.repartos_jornada_lineas l join public.repartos_jornada j on j.id = l.jornada_id
                where l.numero_documento = p_numero and j.revisado and l.forma_pago in ('efectivo', 'tarjeta')), 0)
      + coalesce((select sum(coalesce(m.importe_cobrado, m.importe)) from public.cobros_movimientos m
                  where m.numero_factura = p_numero and m.pagado), 0), 0)) as cobrado
    from public.manager_facturas x where x.doc_number = p_numero and x.id like 'ao-%'
  ) c
  where f.doc_number = p_numero and f.id like 'ao-%' and f.subtipo = 'invoice';
$$;

create or replace function public.facturacion_propia_cobro_trigger()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v text;
begin
  if tg_table_name = 'repartos_jornada' then
    for v in select l.numero_documento from public.repartos_jornada_lineas l where l.jornada_id = new.id and l.numero_documento is not null loop
      perform public.facturacion_propia_recalcular_cobro(v);
    end loop;
  elsif tg_table_name = 'cobros_movimientos' then
    if tg_op <> 'INSERT' and old.numero_factura is not null then perform public.facturacion_propia_recalcular_cobro(old.numero_factura); end if;
    if tg_op <> 'DELETE' and new.numero_factura is not null then perform public.facturacion_propia_recalcular_cobro(new.numero_factura); end if;
  else
    if tg_op <> 'INSERT' and old.numero_documento is not null then perform public.facturacion_propia_recalcular_cobro(old.numero_documento); end if;
    if tg_op <> 'DELETE' and new.numero_documento is not null then perform public.facturacion_propia_recalcular_cobro(new.numero_documento); end if;
  end if;
  return null;
end;
$$;
create trigger facturacion_propia_cobro after update of revisado on public.repartos_jornada
  for each row execute function public.facturacion_propia_cobro_trigger();
create trigger facturacion_propia_cobro after insert or update or delete on public.repartos_jornada_lineas
  for each row execute function public.facturacion_propia_cobro_trigger();
create trigger facturacion_propia_cobro after insert or update or delete on public.cobros_movimientos
  for each row execute function public.facturacion_propia_cobro_trigger();
revoke all on function public.repartos_linea_unir_factura(), public.facturacion_propia_recalcular_cobro(text), public.facturacion_propia_cobro_trigger() from public, anon, authenticated;
