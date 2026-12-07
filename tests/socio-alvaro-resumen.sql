\set ON_ERROR_STOP on
-- Ejecutar solo contra una base vacía y desechable.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.integration_access_keys (
  name text PRIMARY KEY, scope text NOT NULL, active boolean NOT NULL, key_sha256 text NOT NULL
);
CREATE TABLE public.owner_digest_ventas_efectivas (id int, fecha date, total numeric, contact_name text);

INSERT INTO public.integration_access_keys VALUES
  ('alvaro', 'socio_alvaro_resumen', true, encode(sha256(convert_to('clave-exclusiva-alvaro-para-pruebas-0001', 'UTF8')), 'hex')),
  ('luisos', 'owner_digest', true, encode(sha256(convert_to('clave-de-otro-consumidor-para-pruebas-01', 'UTF8')), 'hex'));

INSERT INTO public.owner_digest_ventas_efectivas
SELECT id, d, total, 'Cliente de prueba' FROM (
  SELECT 1, (now() AT TIME ZONE 'Europe/Madrid')::date, 260.51 UNION ALL
  SELECT 2, (now() AT TIME ZONE 'Europe/Madrid')::date, 39.49 UNION ALL
  SELECT 3, date_trunc('month', now() AT TIME ZONE 'Europe/Madrid')::date - 1, 900 UNION ALL
  SELECT 4, (date_trunc('month', now() AT TIME ZONE 'Europe/Madrid') - interval '11 months')::date, 50 UNION ALL
  SELECT 5, (date_trunc('month', now() AT TIME ZONE 'Europe/Madrid') - interval '12 months')::date, 7777 UNION ALL
  SELECT 6, (now() AT TIME ZONE 'Europe/Madrid')::date + 1, 5000
) AS x(id, d, total);

\ir ../supabase/migrations/20261207120000_socio_alvaro_resumen.sql

DO $$
DECLARE r jsonb;
BEGIN
  SET LOCAL ROLE anon;
  r := public.socio_alvaro_resumen('clave-exclusiva-alvaro-para-pruebas-0001');
  RESET ROLE;
  IF (r->'month'->>'ventas')::numeric <> 300 OR (r->'month'->>'documentos')::int <> 2 THEN
    RAISE EXCEPTION 'mes incorrecto: %', r->'month'; END IF;
  IF jsonb_array_length(r->'history') <> 12 THEN RAISE EXCEPTION '12 meses esperados: %', r->'history'; END IF;
  IF (r->'history'->0->>'ventas')::numeric <> 50 THEN RAISE EXCEPTION 'primer mes: %', r->'history'->0; END IF;
  IF (r->'history'->10->>'ventas')::numeric <> 900 THEN RAISE EXCEPTION 'mes anterior: %', r->'history'->10; END IF;
  IF (r->'history'->11->>'ventas')::numeric <> 300 THEN RAISE EXCEPTION 'mes actual (sin futuro): %', r->'history'->11; END IF;
  IF r::text ~ 'Cliente' THEN RAISE EXCEPTION 'no debe devolver clientes'; END IF;
  RAISE NOTICE 'OK clave buena: %', r;
END $$;

DO $$
DECLARE k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['clave-de-otro-consumidor-para-pruebas-01', 'mala', '', 'clave-exclusiva-alvaro-para-pruebas-0002'] LOOP
    BEGIN
      SET LOCAL ROLE anon;
      PERFORM public.socio_alvaro_resumen(k);
      RAISE EXCEPTION 'aceptó una clave ajena: %', k;
    EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
    END;
  END LOOP;
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.socio_alvaro_resumen(NULL);
    RAISE EXCEPTION 'aceptó NULL';
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
  END;
  RAISE NOTICE 'OK claves ajenas, malas y nulas rechazadas';
END $$;

UPDATE public.integration_access_keys SET active = false WHERE name = 'alvaro';
DO $$
BEGIN
  BEGIN
    PERFORM public.socio_alvaro_resumen('clave-exclusiva-alvaro-para-pruebas-0001');
    RAISE EXCEPTION 'aceptó clave revocada';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'OK clave revocada rechazada';
END $$;

DO $$
BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.socio_alvaro_resumen('clave-exclusiva-alvaro-para-pruebas-0001');
    RAISE EXCEPTION 'authenticated no debería poder ejecutarla';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  RAISE NOTICE 'OK authenticated sin permiso';
END $$;
