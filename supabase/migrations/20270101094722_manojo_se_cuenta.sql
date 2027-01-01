-- Lo que se pide por manojos se cuenta, aunque la ficha diga «KG» (cebolla fresca). Luis, 1-ene-2027.
do $$ declare f text; n text; begin
  f := pg_get_functiondef('public.pedidos_wa_nave_medida(text,text)'::regprocedure);
  n := replace(f, 'then ''doc''', 'then ''doc''
    when p_unidad = ''manojo'' then ''ud''');
  if n = f then raise exception 'pedidos_wa_nave_medida ha cambiado'; end if;
  execute n;
end $$;
