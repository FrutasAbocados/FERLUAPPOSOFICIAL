-- La migración 20270101013943 recreó la vista sin security_invoker: se vuelve a poner, para que mande el permiso de cada usuario.
alter view public.manager_ventas_efectivas set (security_invoker = true);
