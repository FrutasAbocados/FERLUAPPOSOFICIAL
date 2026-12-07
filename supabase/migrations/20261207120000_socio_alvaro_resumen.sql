-- Consulta de solo lectura para la app personal de Álvaro (socio), alojada en sus propias cuentas.
-- Devuelve solo agregados de ventas: mes en curso y últimos 12 meses. Sin clientes, líneas, merma ni retiradas.
-- Credencial propia: fila `alvaro` con alcance `socio_alvaro_resumen` en integration_access_keys (solo el SHA-256).
-- Para cortar el acceso: UPDATE public.integration_access_keys SET active = false WHERE name = 'alvaro';

CREATE OR REPLACE FUNCTION public.socio_alvaro_resumen(p_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  today_es date := (now() AT TIME ZONE 'Europe/Madrid')::date;
  month_start date := date_trunc('month', today_es::timestamp)::date;
  first_month date := (date_trunc('month', today_es::timestamp) - interval '11 months')::date;
  sales numeric;
  documents bigint;
  history jsonb;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[a-zA-Z0-9_-]{32,128}$' OR NOT EXISTS (
    SELECT 1
    FROM public.integration_access_keys
    WHERE name = 'alvaro'
      AND scope = 'socio_alvaro_resumen'
      AND active
      AND key_sha256 = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
  ) THEN
    RAISE EXCEPTION 'Acceso de consulta no disponible' USING ERRCODE = '42501';
  END IF;

  -- Mismo perímetro de ventas que el propietario, con las exclusiones configuradas en origen.
  SELECT coalesce(sum(v.total), 0), count(v.id)
    INTO sales, documents
    FROM public.owner_digest_ventas_efectivas AS v
    WHERE v.fecha BETWEEN month_start AND today_es;

  SELECT jsonb_agg(jsonb_build_object('month', to_char(m.month_start, 'YYYY-MM'), 'ventas', coalesce(s.ventas, 0))
                   ORDER BY m.month_start)
    INTO history
    FROM generate_series(first_month, month_start, interval '1 month') AS m(month_start)
    LEFT JOIN (
      SELECT date_trunc('month', v.fecha::timestamp)::date AS month_start, sum(v.total) AS ventas
      FROM public.owner_digest_ventas_efectivas AS v
      WHERE v.fecha BETWEEN first_month AND today_es
      GROUP BY 1
    ) AS s ON s.month_start = m.month_start::date;

  RETURN jsonb_build_object(
    'app', 'abocadosos',
    'today', today_es,
    'generated_at', now(),
    'month', jsonb_build_object('ventas', sales, 'documentos', documents),
    'history', history
  );
END;
$$;

REVOKE ALL ON FUNCTION public.socio_alvaro_resumen(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.socio_alvaro_resumen(text) TO anon;
COMMENT ON FUNCTION public.socio_alvaro_resumen(text) IS
  'App personal de Álvaro. Ventas agregadas (mes y 12 meses). Solo lectura y clave de integración propia.';
