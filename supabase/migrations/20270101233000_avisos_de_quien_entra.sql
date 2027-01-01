-- Si en un mismo móvil entra otra persona, los avisos pasan a ser suyos.
-- Antes la suscripción se quedaba a nombre de quien la activó primero.
create or replace function public.push_subscription_upsert(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare
  v_id      uuid;
  v_emp_id  uuid;
begin
  if auth.uid() is null then
    raise exception 'No auth session';
  end if;

  select id into v_emp_id from public.empleados where user_id = auth.uid() limit 1;

  insert into public.push_subscriptions (user_id, empleado_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), v_emp_id, p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        empleado_id = excluded.empleado_id,
        last_used_at = now()
    -- Solo cambia de dueño quien tiene las claves de ese mismo navegador.
    where push_subscriptions.user_id = auth.uid()
       or (push_subscriptions.p256dh = excluded.p256dh and push_subscriptions.auth = excluded.auth)
  returning id into v_id;
  if v_id is null then
    raise exception 'Este aparato está apuntado con otras claves';
  end if;
  return v_id;
end; $function$;
