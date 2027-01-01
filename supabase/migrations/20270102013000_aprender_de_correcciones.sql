-- Lo que se corrige en un pedido se queda aprendido (Luis, 2-1-2027): la próxima vez «tom raf» ya sale como tomate raf.
-- Aprende de cualquiera que pueda corregir; administración lo ve y lo borra en «Productos».
alter table public.pedidos_wa_abreviaturas
  add column if not exists aprendida_antes text,
  add column if not exists aprendida_quien text,
  add column if not exists aprendida_at timestamptz;

-- Cuántas palabras de lo escrito explica un producto: «tom» vale por «tomate».
create or replace function public.pedidos_wa_palabras_explicadas(p_texto text, p_producto text)
returns integer language sql immutable set search_path to 'public' as $$
  select count(*)::int from regexp_split_to_table(coalesce(public.pedidos_wa_clave_producto(p_texto), ''), ' ') t
  where length(t) >= 3 and exists (
    select 1 from regexp_split_to_table(coalesce(public.pedidos_wa_clave_producto(p_producto), ''), ' ') p
    where length(p) >= 3 and (starts_with(p, t) or starts_with(t, p)))
$$;
revoke all on function public.pedidos_wa_palabras_explicadas(text, text) from public, anon, authenticated;

create or replace function public.pedidos_wa_aprender()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_antes text; v_ahora text := btrim(new.producto_normalizado); v_texto text; v_ficha text;
  v_total int; v_con_antes int; v_con_ahora int; v_antes_existe boolean;
begin
  if tg_op = 'UPDATE' then v_antes := old.producto_normalizado;
  else
    -- Al pesar, cambiar de producto hace la línea de nuevo en el mismo sitio: la de antes aún está.
    select l.producto_normalizado into v_antes from public.pedidos_wa_lineas l
    where l.pedido_id = new.pedido_id and l.id <> new.id and l.orden = new.orden and l.producto_raw = new.producto_raw limit 1;
  end if;
  if v_antes is null or lower(btrim(v_antes)) = lower(v_ahora) then return null; end if;
  v_texto := btrim(regexp_replace(regexp_replace(lower(coalesce(new.producto_raw, '')), '\mgratis\M', '', 'g'), '\s+', ' ', 'g'));
  -- Con números o barras es una línea mal partida, no el nombre de un producto.
  if length(v_texto) not between 3 and 60 or v_texto ~ '[0-9/;]' then return null; end if;

  -- Solo se aprende hacia un producto de verdad: con ficha o ya vendido.
  if not exists (select 1 from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(v_ahora))
    and not exists (select 1 from public.manager_lineas m where m.tipo = 'VENTA' and m.fecha >= current_date - 180 and lower(btrim(m.nombre)) = lower(v_ahora)) then
    return null;
  end if;
  select h.holded_product_name into v_ficha from public.pedidos_wa_productos_holded h where h.producto_normalizado = lower(btrim(v_antes));
  v_antes_existe := v_ficha is not null or exists (select 1 from public.manager_lineas m
    where m.tipo = 'VENTA' and m.fecha >= current_date - 180 and lower(btrim(m.nombre)) = lower(btrim(v_antes)));

  if v_antes_existe then
    select count(*) into v_total from regexp_split_to_table(coalesce(public.pedidos_wa_clave_producto(v_texto), ''), ' ') t where length(t) >= 3;
    v_con_antes := public.pedidos_wa_palabras_explicadas(v_texto, v_antes || ' ' || coalesce(v_ficha, ''));
    v_con_ahora := public.pedidos_wa_palabras_explicadas(v_texto, v_ahora);
    -- «kiwi» estaba bien entendido: si se cambia por uva es porque no quedaba o por error, y no enseña nada.
    if v_con_antes >= v_total or v_con_ahora < v_con_antes then return null; end if;
    -- Empate: hay que haberlo corregido igual en otro pedido.
    if v_con_ahora = v_con_antes and not exists (select 1 from public.pedidos_wa_lineas l
      where l.pedido_id <> new.pedido_id and lower(btrim(l.producto_raw)) = lower(btrim(new.producto_raw)) and lower(btrim(l.producto_normalizado)) = lower(v_ahora)) then
      return null;
    end if;
  end if;

  insert into public.pedidos_wa_abreviaturas (abreviatura, producto_normalizado, creada_por_user, aprendida_antes, aprendida_quien, aprendida_at)
  values (v_texto, v_ahora, true, v_antes,
    (select coalesce(nullif(btrim(e.alias), ''), e.nombre) from public.empleados e where e.user_id = auth.uid() limit 1), now())
  on conflict (abreviatura) do update set producto_normalizado = excluded.producto_normalizado, creada_por_user = true,
    aprendida_antes = excluded.aprendida_antes, aprendida_quien = excluded.aprendida_quien, aprendida_at = excluded.aprendida_at
    -- Las palabras de base solo las cambia administración; el equipo enseña nuevas y corrige las aprendidas.
    where pedidos_wa_abreviaturas.aprendida_at is not null or public.is_admin() is true;
  return null;
exception when others then
  -- Aprender nunca puede impedir que se guarde el pedido.
  raise warning 'pedidos_wa_aprender: %', sqlerrm;
  return null;
end $$;
revoke all on function public.pedidos_wa_aprender() from public, anon, authenticated;

drop trigger if exists pedidos_wa_lineas_90_aprender_cambio on public.pedidos_wa_lineas;
create trigger pedidos_wa_lineas_90_aprender_cambio after update of producto_normalizado on public.pedidos_wa_lineas
  for each row when (old.producto_normalizado is distinct from new.producto_normalizado) execute function public.pedidos_wa_aprender();
drop trigger if exists pedidos_wa_lineas_90_aprender_nave on public.pedidos_wa_lineas;
create trigger pedidos_wa_lineas_90_aprender_nave after insert on public.pedidos_wa_lineas
  for each row when (new.metodo = 'manual' and not new.anadida_equipo) execute function public.pedidos_wa_aprender();

-- Estas ya salían bien: se dejan dichas para que no salten como duda. Mismo producto y mismo precio que hoy.
insert into public.pedidos_wa_abreviaturas (abreviatura, producto_normalizado, creada_por_user) values
  ('pim amarillo', 'Pimiento', false), ('mezclum mimaflor', 'Mezclum', false), ('cherry rama', 'Tomate cherry', false), ('tom daniela', 'Tomate', false)
on conflict (abreviatura) do nothing;
