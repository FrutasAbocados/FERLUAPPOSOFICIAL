-- Dos abonos de octubre sumaban como venta. CN260057 anula F263338, que no cuenta (el mes va por albaranes) y se rehízo;
-- CN260058 anula F26600 entera, que se rehízo en F26696. Los tres salen del margen. Aplicado en producción el 30-12-2026 con el sí de Luis.
do $$
declare d text := pg_get_viewdef('public.manager_ventas_efectivas'::regclass, true);
begin
  if d ~ 'CN260057' then return; end if;
  if d !~ E'WHERE tipo = ''VENTA''::text AND ' then raise exception 'la vista ha cambiado: revisar a mano'; end if;
  execute 'create or replace view public.manager_ventas_efectivas with (security_invoker = true) as '
    || replace(d, 'WHERE tipo = ''VENTA''::text AND ', 'WHERE tipo = ''VENTA''::text AND NOT (COALESCE(doc_number, '''') IN (''CN260057'', ''CN260058'', ''F26600'') AND fecha BETWEEN ''2026-10-01'' AND ''2026-10-31'') AND ');
end $$;
