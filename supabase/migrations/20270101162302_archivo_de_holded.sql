-- Copia de los documentos originales de Holded antes de darlo de baja.
insert into storage.buckets (id, name, public) values ('holded-archivo', 'holded-archivo', false) on conflict (id) do nothing;

create table public.holded_archivo (
  id text primary key,
  doc_type text not null,
  numero text,
  contacto text,
  fecha date,
  total numeric,
  estado text not null default 'pendiente' check (estado in ('pendiente','guardado')),
  path text,
  bytes integer,
  sha256 text,
  error text,
  intentos integer not null default 0,
  adjuntos_estado text not null default 'pendiente' check (adjuntos_estado in ('pendiente','guardado','sin_adjunto')),
  adjuntos jsonb,
  adjuntos_error text,
  adjuntos_intentos integer not null default 0,
  tomado_at timestamptz,
  created_at timestamptz not null default now()
);
create index holded_archivo_pendientes on public.holded_archivo (fecha desc) where estado = 'pendiente';
alter table public.holded_archivo enable row level security;
revoke all on public.holded_archivo from anon, authenticated;
grant select on public.holded_archivo to authenticated;
grant all on public.holded_archivo to service_role;
create policy "holded_archivo: admin lee" on public.holded_archivo for select to authenticated using ((select public.is_admin_full()));

-- Reparte trabajo sin repetir documentos entre pasadas; hasta 5 intentos por documento.
create function public.holded_archivo_tomar(p_modo text, p_n integer)
returns table (id text, doc_type text, numero text, fecha date)
language sql security invoker set search_path to 'public' as $$
  update public.holded_archivo h
     set tomado_at = now(),
         intentos = h.intentos + (p_modo = 'descargar')::int,
         adjuntos_intentos = h.adjuntos_intentos + (p_modo = 'adjuntos')::int
   where h.id in (
     select x.id from public.holded_archivo x
      where (x.tomado_at is null or x.tomado_at < now() - interval '5 minutes')
        and case when p_modo = 'adjuntos'
              then x.doc_type in ('purchase','purchaserefund') and x.adjuntos_estado = 'pendiente' and x.adjuntos_intentos < 5
              else x.doc_type not in ('purchase','purchaserefund') and x.estado = 'pendiente' and x.intentos < 5 end
      order by x.fecha desc nulls last limit p_n for update skip locked)
  returning h.id, h.doc_type, h.numero, h.fecha
$$;
revoke all on function public.holded_archivo_tomar(text, integer) from public, anon, authenticated;
grant execute on function public.holded_archivo_tomar(text, integer) to service_role;
