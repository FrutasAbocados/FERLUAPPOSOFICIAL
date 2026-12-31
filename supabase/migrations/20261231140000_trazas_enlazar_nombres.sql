-- El mismo producto se vende con un nombre y se compra con otro («Bimi» / «BROCOLI (BIMI)»). Administración lo enlaza
-- una vez desde Control y el buscador de lotes lo usa siempre. Nunca se enlaza solo: un lote equivocado es peor que ninguno.

create table public.facturacion_traza_nombres (
  nombre_venta_norm text not null check (nombre_venta_norm <> ''),
  nombre_compra_norm text not null check (nombre_compra_norm <> ''),
  creado_por uuid default auth.uid() references auth.users(id) on delete set null,
  creado_at timestamptz not null default now(),
  primary key (nombre_venta_norm, nombre_compra_norm)
);
create index facturacion_traza_nombres_creado_por_idx on public.facturacion_traza_nombres (creado_por);
alter table public.facturacion_traza_nombres enable row level security;
revoke all on public.facturacion_traza_nombres from public, anon, authenticated;
grant select on public.facturacion_traza_nombres to authenticated;
create policy "facturacion_traza_nombres: admin read" on public.facturacion_traza_nombres
  for select to authenticated using ((select public.is_admin()));

-- Se cambia la función viva: si el texto no está, se para en vez de dejarla a medias.
do $mig$
declare
  v_def text := pg_get_functiondef('public.facturacion_trazar_borrador_interno(uuid,integer)'::regprocedure);
  v_a text := 'select public.manager_norm_nombre(v_linea.descripcion), ''media''::text';
  v_b text := 'select public.manager_norm_nombre(v_linea.descripcion)' || E'\n      )';
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) or length(v_def) - length(replace(v_def, v_b, '')) <> length(v_b) then
    raise exception 'el buscador de lotes no es el esperado';
  end if;
  v_def := replace(v_def, v_a, v_a || '
        union
        select tn.nombre_compra_norm, ''alta''::text from public.facturacion_traza_nombres tn
        where tn.nombre_venta_norm = public.manager_norm_nombre(v_linea.descripcion)');
  v_def := replace(v_def, v_b, 'select public.manager_norm_nombre(v_linea.descripcion)
        union
        select tn.nombre_compra_norm from public.facturacion_traza_nombres tn
        where tn.nombre_venta_norm = public.manager_norm_nombre(v_linea.descripcion)
      )');
  execute v_def;
end $mig$;

-- Compras recientes que comparten alguna palabra, la más parecida primero. Las raíces igualan singular y plural.
create or replace function public.facturacion_nombres_parecidos(p_producto text)
returns table (compra text, ultima date, proveedor text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  return query
  with venta as (
    select distinct regexp_replace(w, '[aeo]?s?$', '') as raiz
    from regexp_split_to_table(translate(lower(p_producto), 'áéíóúü', 'aeiouu'), '[^a-zñ]+') w where length(w) >= 3 and w not in ('sin', 'con', 'del', 'las', 'los', 'por', 'para', 'caja', 'bolsa')
  ), compras as (
    select l.descripcion as d, max(c.fecha) as f, (array_agg(c.proveedor_nombre order by c.fecha desc))[1] as p
    from public.pedidos_wa_compras_lineas l join public.pedidos_wa_compras c on c.id = l.compra_id
    where c.fecha >= (now() at time zone 'Europe/Madrid')::date - 60 and btrim(coalesce(l.descripcion, '')) <> ''
    group by l.descripcion
  ), palabras as (
    select k.d, k.f, k.p, regexp_replace(w, '[aeo]?s?$', '') as raiz
    from compras k cross join lateral regexp_split_to_table(translate(lower(k.d), 'áéíóúü', 'aeiouu'), '[^a-zñ]+') w where length(w) >= 3 and w not in ('sin', 'con', 'del', 'las', 'los', 'por', 'para', 'caja', 'bolsa')
  )
  select x.d, x.f, x.p
  from palabras x left join venta v on v.raiz = x.raiz
  group by x.d, x.f, x.p
  having count(distinct v.raiz) > 0
  order by count(distinct v.raiz) desc, count(distinct x.raiz), x.f desc, x.d
  limit 8;
end;
$$;
revoke all on function public.facturacion_nombres_parecidos(text) from public, anon;
grant execute on function public.facturacion_nombres_parecidos(text) to authenticated;

-- Guarda el enlace y busca ya el lote de lo vendido en los últimos 60 días. Devuelve cuántas ventas lo han encontrado.
create or replace function public.facturacion_enlazar_nombre(p_producto text, p_compra text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_venta text := public.manager_norm_nombre(p_producto);
  v_compra text := public.manager_norm_nombre(p_compra);
  v_b uuid; v_lineas uuid[]; v_n integer;
begin
  if public.is_admin() is not true then raise exception 'sin permiso' using errcode = '42501'; end if;
  if coalesce(v_venta, '') = '' or not exists (select 1 from public.pedidos_wa_compras_lineas l where public.manager_norm_nombre(l.descripcion) = v_compra) then
    raise exception 'elige un producto que se haya comprado' using errcode = '22023';
  end if;
  insert into public.facturacion_traza_nombres (nombre_venta_norm, nombre_compra_norm) values (v_venta, v_compra) on conflict do nothing;

  select array_agg(l.id) into v_lineas
  from public.facturacion_borrador_lineas l join public.facturacion_borradores b on b.id = l.borrador_id
  where b.fecha_operacion >= (now() at time zone 'Europe/Madrid')::date - 60 and l.cantidad > 0 and public.manager_norm_nombre(l.descripcion) = v_venta
    and not exists (select 1 from public.facturacion_linea_trazas_vigentes z where z.borrador_linea_id = l.id);
  for v_b in select distinct l.borrador_id from public.facturacion_borrador_lineas l where l.id = any(v_lineas) loop
    begin
      perform 1 from public.facturacion_trazar_borrador_interno(v_b, 15);
    exception when others then
      raise warning 'traza de % no repasada: %', v_b, sqlerrm;
    end;
  end loop;
  select count(distinct z.borrador_linea_id) into v_n from public.facturacion_linea_trazas_vigentes z where z.borrador_linea_id = any(v_lineas);
  return v_n;
end;
$$;
revoke all on function public.facturacion_enlazar_nombre(text, text) from public, anon;
grant execute on function public.facturacion_enlazar_nombre(text, text) to authenticated;
