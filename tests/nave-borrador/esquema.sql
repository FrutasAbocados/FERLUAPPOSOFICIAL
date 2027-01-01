-- Lo mínimo alrededor de las migraciones reales de facturación y nave.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema extensions; create extension pgcrypto schema extensions;
grant usage on schema auth, public to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create table public.profiles(id uuid primary key references auth.users(id), role text, display_name text);
create table public.empleados(id uuid primary key default gen_random_uuid(), user_id uuid, activo boolean, nombre text, alias text, orden int default 0);
create table public.turnos(empleado_id uuid, fecha date, tipo text);
create table public.repartos_jornada(id uuid primary key default gen_random_uuid(), fecha date, empleado_id uuid, revisado boolean not null default false, hora_inicio time, hora_fin time, notas text, efectivo_billetes numeric, efectivo_monedas numeric, origen text default 'admin', enviado_at timestamptz, created_by uuid, updated_at timestamptz);
create view public.empleados_equipo as select * from public.empleados;
create table public.repartos_jornada_gastos(jornada_id uuid, tipo text, concepto text, importe numeric, orden int, metodo_pago text);
create table public.notificaciones(audience text, empleado_id uuid, tipo text, titulo text, cuerpo text, payload jsonb, expires_at timestamptz);
create table public.manager_contacto_canon(id text primary key, nombre_canon text);
create table public.incidencias(id uuid primary key default gen_random_uuid(), contact_name_canon text not null, fecha date, tipo text, descripcion text, estado text not null default 'pendiente', autor_empleado_id uuid, created_at timestamptz default now(), origen_jornada_id uuid, origen_contact_key text);
create policy "incidencias: empleado crea" on public.incidencias for insert with check (true);
create function public.repartos_jornada_sync_incidencias(uuid) returns void language sql as $$ select $$;
create type public.cobros_metodo_cobro as enum ('Efectivo','Transferencia','Bizum','Otro');
create table public.cobros_clientes(id uuid primary key default gen_random_uuid(), nombre text not null unique, activo boolean not null default true);
create table public.cobros_cliente_enlace(contact_id text primary key, cliente_id uuid);
create table public.repartos_jornada_lineas(jornada_id uuid references public.repartos_jornada(id) on delete cascade, contact_id text, cobro_anterior boolean not null default false, id uuid primary key default gen_random_uuid(), importe numeric not null default 0, forma_pago text not null default 'efectivo', orden int not null default 0, contact_nombre text, incidencia_texto text);
create table public.pedidos_wa_whatsapp_filas(id uuid primary key default gen_random_uuid(), pedido_id uuid, estado text);
create table public.cobros_movimientos(id uuid primary key default gen_random_uuid(), numero_factura text, importe numeric, pagado boolean default false, importe_cobrado numeric, cliente_id uuid, fecha_factura date, fecha_cobro date, metodo_cobro public.cobros_metodo_cobro, tipo text, fecha_vencimiento date, concepto text, origen_jornada_id uuid);
create table public.cobros_cierre_cuadres(jornada_id uuid, contact_key text, importe numeric);
create function public.repartos_linea_contact_key(a text, b text) returns text language sql immutable as $$ select coalesce(nullif(a,''),'nombre:'||lower(btrim(coalesce(b,'')))) $$;
-- Copia de producción (24-12-2026).
create function public.cobros_insertar_factura_venta(p_doc_number text, p_cliente_id uuid, p_jornada_id uuid, p_concepto text) returns boolean language plpgsql security definer set search_path = public as $$
declare f record;
begin
  if exists (select 1 from public.cobros_movimientos where numero_factura = p_doc_number) then return false; end if;
  select doc_number, fecha, total into f from public.manager_facturas where tipo = 'VENTA' and doc_number = p_doc_number order by fecha desc limit 1;
  if not found then raise exception 'factura % no encontrada en Holded', p_doc_number; end if;
  insert into public.cobros_movimientos (cliente_id, tipo, numero_factura, fecha_factura, fecha_vencimiento, importe, pagado, concepto, origen_jornada_id)
  values (p_cliente_id, 'Factura', f.doc_number, f.fecha, (date_trunc('month', f.fecha) + interval '1 month - 1 day')::date, f.total, false, p_concepto, p_jornada_id);
  return true;
end; $$;
create function public.repartos_jornada_volcar_deuda(p_jornada_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_fecha date; r record; v_doc text; v_cli uuid; n_nuevas int := 0; n_ya int := 0; n_desc int := 0;
begin
  select fecha into v_fecha from public.repartos_jornada where id = p_jornada_id;
  for r in
    select l.contact_id, l.contact_nombre, l.importe,
           public.repartos_linea_contact_key(l.contact_id, l.contact_nombre) as k
      from public.repartos_jornada_lineas l
     where l.jornada_id = p_jornada_id and l.forma_pago = 'deuda' and not l.cobro_anterior and l.importe <> 0 order by l.orden
  loop
    select f.doc_number into v_doc
      from public.manager_facturas f
     where f.tipo = 'VENTA' and f.contact_id = r.contact_id and f.fecha between v_fecha - 1 and v_fecha + 1
       and abs(f.total - r.importe) < 0.02
     order by exists (select 1 from public.cobros_movimientos m where m.numero_factura = f.doc_number), abs(f.fecha - v_fecha), f.doc_number limit 1;
    if v_doc is null then n_desc := n_desc + 1; continue; end if;
    select cliente_id into v_cli from public.cobros_cliente_enlace where contact_id = r.contact_id;
    if v_cli is null then n_desc := n_desc + 1; continue; end if;
    if public.cobros_insertar_factura_venta(v_doc, v_cli, p_jornada_id, 'Cierre de reparto') then n_nuevas := n_nuevas + 1; else n_ya := n_ya + 1; end if;
  end loop;
  return jsonb_build_object('nuevas', n_nuevas, 'ya_estaban', n_ya, 'descuadres', n_desc);
end; $$;
create function public.is_admin() returns boolean language sql stable security definer as $$ select coalesce((select role in ('admin_full','admin_op') from public.profiles where id = auth.uid()), false) $$;
create function public.es_gestor_cobros() returns boolean language sql stable as $$ select false $$;
create function public.is_admin_full() returns boolean language sql stable as $$ select public.is_admin() $$;
create function public.es_responsable() returns boolean language sql stable as $$ select false $$;
create function public.puede_ver_clientes() returns boolean language sql stable as $$ select public.is_admin() $$;
create table public.app_settings(key text primary key, value text, updated_at timestamptz default now());
create table public.manager_contactos(id text primary key, nombre text, nif text, direccion text, cp text, poblacion text, provincia text, pais text, email text, raw jsonb);
create table public.pedidos_wa_clientes(id uuid primary key default gen_random_uuid(), nombre text, holded_contact_id text, holded_doc_type text default 'invoice', tipo_factura text default 'FACTURA', activo boolean default true, repartidor text, horario text, salida text);
create table public.pedidos_wa(updated_at timestamptz default now(), created_at timestamptz default now(), id uuid primary key default gen_random_uuid(), fecha date, estado text, cliente_id uuid references public.pedidos_wa_clientes(id), confirmado_por uuid, created_by uuid, notas_admin text, faltas text, override_repartidor text, override_horario text, override_salida text, override_orden int, holded_invoice_id text, holded_invoice_num text, holded_invoice_doc_type text, holded_status text, holded_last_webhook_at timestamptz, holded_total numeric, texto_original text);
create table public.pedidos_wa_lineas(id uuid primary key default gen_random_uuid(), pedido_id uuid references public.pedidos_wa(id) on delete cascade, orden int, producto_normalizado text, cantidad numeric, unidad text, notas text, es_gratis boolean default false, subseccion text, precio numeric, iva numeric default 4, producto_raw text, metodo text);
create table public.manager_facturas(id text primary key, tipo text, doc_number text, contact_id text references public.manager_contactos(id), contact_name text, fecha date, fecha_vencimiento date, descripcion text, subtotal numeric, impuestos numeric, descuento numeric, total numeric, status int, payments_total numeric, payments_pending numeric, payments_refunds numeric, currency text, subtipo text, raw jsonb, updated_at timestamptz not null default now());
create table public.manager_lineas(id text, factura_id text references public.manager_facturas(id) on delete cascade, tipo text, subtipo text, fecha date, contact_id text, nombre text, nombre_raw text, descripcion text, product_id text, units numeric, price numeric, tax_rate numeric, discount numeric, subtotal numeric, sku text, primary key (factura_id, id));
create table public.pedidos_wa_abreviaturas(abreviatura text unique, producto_normalizado text, creada_por_user boolean);
create table public.pedidos_wa_productos_holded(producto_normalizado text primary key, holded_product_id text, holded_product_name text, source text);
create table public.pedidos_wa_margen_minimo(holded_product_id text, margen_pct numeric, activo boolean);
create table public.manager_compra_alias(holded_product_id text, nombre_compra_norm text, activo boolean default true);
create table public.pedidos_wa_compras(id uuid primary key, raw_extraction jsonb, proveedor_nombre text, fecha date, num_factura text, proveedor_holded_id text, total_bruto numeric, total_iva numeric, total numeric, holded_purchase_id text, holded_purchase_num text, holded_purchase_created_at timestamptz, origen text, foto_paths text[], pdf_path text, created_at timestamptz default now());
create table public.manager_clientes_alias(alias_from text primary key, alias_to text);
create table public.pedidos_wa_compras_lineas(orden int, compra_id uuid references public.pedidos_wa_compras(id) on delete cascade, descripcion text, id uuid primary key default gen_random_uuid(), codigo_proveedor text, unidad text, cantidad numeric, precio_unitario numeric, iva_pct numeric, importe numeric);
create table public.pedidos_wa_inventario(fecha date primary key, texto_original text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.pedidos_wa_inventario_lineas(id uuid primary key default gen_random_uuid(), fecha date not null references public.pedidos_wa_inventario(fecha) on delete cascade, orden int not null default 0, producto_normalizado text not null, unidad text not null, cantidad numeric not null, notas text);
create function public.pedidos_wa_faltas_sugeridas(p_fecha date) returns table(pedido_id uuid, faltas_sugeridas text) language sql stable as $$ select id, '2 kg Tomate' from public.pedidos_wa where fecha=p_fecha $$;
create table public.pedidos_wa_producto_proveedor(producto_key text primary key, proveedor text not null);
create table public.facturacion_iva_producto(nombre_norm text, iva_pct numeric);
create function public.manager_norm_nombre(t text) returns text language sql immutable as $$ select lower(trim(t)) $$;
-- Mismas condiciones que en producción, sin red.
create function public.pedidos_wa_confirmado_dispatch() returns trigger language plpgsql as $$ declare v_url text; v_service_key text; begin
    if v_url is not null and v_url <> '' and v_service_key is not null then null; end if; return new; end $$;
create function public.pedidos_wa_reconciliar_holded() returns integer language plpgsql as $$ declare v_url text := 'x'; v_service_key text := 'x'; begin
  if v_url is null or v_url = '' or v_service_key is null then return 0; end if; return 1; end $$;
create table public.manager_producto_coste(product_id text, coste_eur numeric);
create table public.manager_coste_factura_historial(tipo_clave text, clave text, fecha date, coste_eur numeric);
create table public.manager_costes_manuales(product_id text, coste_eur numeric, fecha_desde date, fecha_hasta date);
create table public.manager_costes_manuales_nombre(nombre_norm text, coste_eur numeric, fecha_hasta date);
-- Resolver simplificado: precio e IVA van en la propia línea; precio nulo = no resuelto.
create function public.pedidos_wa_resolver_completo_interno(p_pedido_id uuid) returns table(linea_id uuid, orden int, producto_normalizado text, holded_product_id text, holded_product_name text, unidad text, es_gratis boolean, trazabilidad text, precio_fuente text, cantidad numeric, iva_pct numeric, precio_resuelto numeric, precio_fecha date) language sql stable as $$
 -- El interruptor del lote (20270101010915_pesar_rapido) se añade sobre estas dos piezas del real: from (select distinct p.holded_product_id from prods p) pr · from (select distinct li.prod_lower from lineas li) l
 -- Y el nombre con el que se vendía antes (articulo_del_pedido): lower(trim(ph.holded_product_name)) as nombre_holded
 select l.id, l.orden, l.producto_normalizado, null::text, null::text, l.unidad, l.es_gratis, 'lote-1', case when l.es_gratis then 'gratis' when l.precio is null then 'no_resuelto' else 'historico_cliente' end, l.cantidad, l.iva, case when l.es_gratis then 0 else l.precio end, current_date from public.pedidos_wa_lineas l where l.pedido_id = p_pedido_id $$;
create function public.pedidos_wa_resolver_completo(p_pedido_id uuid) returns table(linea_id uuid, orden int, producto_normalizado text, holded_product_id text, holded_product_name text, unidad text, es_gratis boolean, trazabilidad text, precio_fuente text, cantidad numeric, iva_pct numeric, precio_resuelto numeric, precio_fecha date) language sql stable as $$ select * from public.pedidos_wa_resolver_completo_interno(p_pedido_id) $$;

-- Lo que necesita el buscador de lotes real (20260920…, 20260922…).
create table public.facturacion_revision_sombra_eventos(borrador_id uuid, accion text, secuencia bigint);
create function public.facturacion_bloquear_linea_cerrada_sombra() returns trigger language plpgsql as $$ begin return new; end $$;
create table public.gastos_categorias(id uuid primary key, nombre text);
create table public.gastos_variables(id uuid primary key default gen_random_uuid(), fecha date, categoria_id uuid, descripcion text, metodo_pago text, iva_pct numeric, total numeric, created_at timestamptz default now());
