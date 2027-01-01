-- La API de Supabase (safeupdate) rechaza un UPDATE sin WHERE: la primera factura real no salía. Las tablas tienen una sola fila. 1-ene-2027.
do $$ declare x record; f text; n text; begin
  for x in select * from (values
    ('verifactu_lote', 'set proximo_at = now() + interval ''2 minutes'';', 'set proximo_at = now() + interval ''2 minutes'' where true;'),
    ('verifactu_guardar_respuesta', 'detalle = null, ultimo_ok_at = now();', 'detalle = null, ultimo_ok_at = now() where true;'),
    ('verifactu_anular', 'set ultimo_seq = k.ultimo_seq, ultimo = k.ultimo;', 'set ultimo_seq = k.ultimo_seq, ultimo = k.ultimo where true;'),
    ('verifactu_corregir', '''fecha'', r.registro->>''fecha'', ''huella'', v_huella);', '''fecha'', r.registro->>''fecha'', ''huella'', v_huella) where true;'),
    ('verifactu_registrar', 'ultimo = v_id || jsonb_build_object(''huella'', v_huella);', 'ultimo = v_id || jsonb_build_object(''huella'', v_huella) where true;')
  ) v(fn, antes, despues) loop
    select pg_get_functiondef(p.oid) into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = x.fn;
    if (length(f) - length(replace(f, x.antes, ''))) / length(x.antes) <> 1 then raise exception '% ha cambiado', x.fn; end if;
    n := replace(f, x.antes, x.despues);
    execute n;
  end loop;
end $$;
