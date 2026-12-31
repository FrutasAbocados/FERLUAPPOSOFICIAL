-- La ruta dice RAUL, pero manda quién tiene turno y quién suele servir al cliente.
insert into auth.users values ('00000000-0000-0000-0000-00000000000c');
update empleados set nombre='Ana', alias='Ana';
insert into empleados(id,user_id,activo,nombre) values ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-00000000000c',true,'Beto');
update pedidos_wa_clientes set repartidor='RAUL';
create temp table hoy as select (now() at time zone 'Europe/Madrid')::date d;
insert into repartos_jornada(id,fecha,empleado_id) select '00000000-0000-0000-0000-0000000000a1'::uuid,d-3,(select id from empleados where nombre='Ana') from hoy union all select '00000000-0000-0000-0000-0000000000a2',d-2,'00000000-0000-0000-0000-0000000000f2' from hoy;
insert into repartos_jornada_lineas values ('00000000-0000-0000-0000-0000000000a1','h2',false),('00000000-0000-0000-0000-0000000000a1','h2',false),('00000000-0000-0000-0000-0000000000a2','h2',false);
create function pg_temp.lleva(i int) returns text language sql as $$ select e.nombre from hoy, pedidos_wa_repartidor_del_dia(d) r join empleados e on e.id=r.empleado_id where r.pedido_id=('00000000-0000-0000-0000-00000000010'||i)::uuid $$;
do $$ begin
 assert pg_temp.lleva(1)='Ana', 'sin turnos puestos: la habitual';
 insert into turnos select id,d,'vacaciones' from empleados,hoy where nombre='Ana' union all select id,d,'tarde' from empleados,hoy where nombre='Beto';
 assert pg_temp.lleva(1)='Beto', 'Ana de vacaciones: pasa a Beto';
 assert pg_temp.lleva(3)='Beto', 'cliente sin historial: por ruta';
end $$;
set test.uid='00000000-0000-0000-0000-00000000000c';
do $$ declare j jsonb; begin
 select x into j from hoy, jsonb_array_elements(pedidos_wa_nave_listar(d)) x where x->>'id'='00000000-0000-0000-0000-000000000101';
 assert (j->>'mio')::boolean and j->>'repartidor'='Beto', j::text;
 begin perform pedidos_wa_nave_asignar('00000000-0000-0000-0000-000000000101',null); assert false,'solo admin'; exception when insufficient_privilege then null; end;
end $$;
set test.uid='00000000-0000-0000-0000-00000000000a';
select pedidos_wa_nave_asignar('00000000-0000-0000-0000-000000000101',(select id from empleados where nombre='Ana'));
do $$ begin
 assert pg_temp.lleva(1)='Ana','manda lo puesto a mano';
 assert pg_temp.lleva(2)='Ana','Ana trabaja hoy aunque Turnos diga vacaciones: vuelve su cliente habitual';
end $$;
-- Aprende: Beto pasa a ser el de ese cliente tras corregirlo una vez (3) frente a 2 entregas de Ana.
update turnos set tipo='tarde';
insert into pedidos_wa(fecha,estado,cliente_id,repartidor_empleado_id) select d-3,'confirmado','00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000f2' from hoy;
do $$ begin assert pg_temp.lleva(2)='Beto','aprende de la corrección'; end $$;
select 'OK repartidor por turno' as resultado;
