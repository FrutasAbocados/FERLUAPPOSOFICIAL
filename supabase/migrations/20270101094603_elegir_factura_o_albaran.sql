-- Venta a mano: se ve qué papel saldrá, y administración puede cambiarlo solo para esa venta.
create function public.pedidos_wa_papel_habitual(p_cliente_id uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when c.tipo_factura in ('DRIVE', 'NINGUNA') then null
    when c.holded_doc_type = 'waybill' or fc.modalidad_habitual = 'albaran' then 'albaran' else 'factura' end
  from public.pedidos_wa_clientes c
  left join public.facturacion_cliente_operativo o on o.pedido_wa_cliente_id = c.id
  left join public.facturacion_clientes fc on fc.id = o.facturacion_cliente_id
  where c.id = p_cliente_id
$$;
revoke all on function public.pedidos_wa_papel_habitual(uuid) from public, anon, authenticated;

create function public.pedidos_wa_cambiar_papel(p_pedido_id uuid, p_clase text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_borrador uuid;
begin
  if public.is_admin() is not true then
    raise exception 'solo administración elige entre factura y albarán' using errcode = '42501';
  end if;
  if p_clase is null or p_clase not in ('factura', 'albaran') then raise exception 'elige factura o albarán' using errcode = '22023'; end if;
  perform 1 from public.pedidos_wa p where p.id = p_pedido_id for update;
  if not found then raise exception 'pedido no encontrado' using errcode = 'P0002'; end if;
  if exists (select 1 from public.facturacion_documentos d where d.pedido_wa_id = p_pedido_id) then
    raise exception 'ya tiene su documento: no se puede cambiar' using errcode = '55000';
  end if;
  v_borrador := public.facturacion_crear_borrador_desde_pedido_internal(p_pedido_id);
  if v_borrador is null then raise exception 'este cliente va sin factura ni albarán' using errcode = '55000'; end if;
  update public.facturacion_borradores b set tipo_documento_previsto = p_clase,
    fecha_vencimiento_prevista = case when p_clase = 'factura' then b.fecha_operacion end
  where b.id = v_borrador;
end $$;
revoke all on function public.pedidos_wa_cambiar_papel(uuid, text) from public, anon;
grant execute on function public.pedidos_wa_cambiar_papel(uuid, text) to authenticated;

do $$ declare f text; n text; begin
  f := pg_get_functiondef('public.pedidos_wa_nave_catalogo()'::regprocedure);
  n := replace(f, '''nombre'', c.nombre) order by', '''nombre'', c.nombre, ''papel'', public.pedidos_wa_papel_habitual(c.id)) order by');
  if n = f then raise exception 'pedidos_wa_nave_catalogo ha cambiado'; end if;
  execute n;
  f := pg_get_functiondef('public.pedidos_wa_nave_listar(date)'::regprocedure);
  n := replace(f, '''tipo_holded'', coalesce(p.holded_invoice_doc_type, c.holded_doc_type),', '''tipo_holded'', coalesce(p.holded_invoice_doc_type, c.holded_doc_type),
      ''papel'', case when c.tipo_factura in (''DRIVE'', ''NINGUNA'') then null else coalesce((select b.tipo_documento_previsto from public.facturacion_borradores b where b.pedido_wa_id = p.id), public.pedidos_wa_papel_habitual(c.id)) end,');
  if n = f then raise exception 'pedidos_wa_nave_listar ha cambiado'; end if;
  execute n;
end $$;
