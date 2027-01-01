-- Un periodo sin ventas no calcula costes ni márgenes: no hay nada que calcular.
do $$ declare f text := pg_get_functiondef('public.manager_resumen_dashboard(date,date)'::regprocedure); n text; begin
  n := replace(f, 'from public.manager_lineas_efectivas
    where fecha', 'from public.manager_lineas_efectivas
    where exists (select 1 from ventas x where x.fecha >= p_from) and fecha');
  if n = f then raise exception 'manager_resumen_dashboard ha cambiado'; end if;
  execute n;
end $$;
