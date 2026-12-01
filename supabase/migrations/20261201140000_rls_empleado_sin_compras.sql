-- Empleados activos (puede_ver_clientes) solo leen documentos de VENTA.
-- Antes leían también todas las COMPRA (costes de proveedor y márgenes).
-- Sus pantallas (cierre de reparto y pedidos de tarde) solo consultan tipo = 'VENTA'.
-- Admin, operaciones, responsable y gestor_cobros no cambian.
alter policy manager_facturas_cons_sel on public.manager_facturas using (
  (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin_full'::public.app_role))
  or (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin_op'::public.app_role))
  or (select public.es_operaciones())
  or (select public.es_responsable())
  or (select public.es_gestor_cobros())
  or ((select public.puede_ver_clientes()) and tipo = 'VENTA')
);

alter policy manager_lineas_cons_sel on public.manager_lineas using (
  (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin_full'::public.app_role))
  or (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin_op'::public.app_role))
  or (select public.es_operaciones())
  or (select public.es_responsable())
  or (select public.es_gestor_cobros())
  or ((select public.puede_ver_clientes()) and tipo = 'VENTA')
);
