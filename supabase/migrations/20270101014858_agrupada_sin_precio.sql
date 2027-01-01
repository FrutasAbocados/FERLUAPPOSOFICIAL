-- La factura agrupada repite precios de hace semanas: no cuenta como último precio al pesar.
do $mig$
declare v text := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno'::regproc); k text := 'coalesce(ml.units, 1) > 0';
begin
  if (length(v) - length(replace(v, k, ''))) / length(k) <> 4 then raise exception 'precios: no encaja'; end if;
  execute replace(v, k, k || '
           and not exists (select 1 from public.facturacion_mensual_albaranes ma where ''ao-'' || ma.factura_id = ml.factura_id)');
end $mig$;
