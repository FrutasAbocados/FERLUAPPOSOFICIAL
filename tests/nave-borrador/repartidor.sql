-- La ruta de la ficha dice RAUL, pero manda quién trabaja ese día, por orden, y quién suele ir con quién.
insert into auth.users values ('00000000-0000-0000-0000-00000000000c');
update empleados set nombre='Ana', alias='Ana', orden=1;
insert into empleados(id,user_id,activo,nombre,orden) values ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-00000000000c',true,'Beto',2);
update pedidos_wa_clientes set repartidor='RAUL';
create temp table hoy as select (now() at time zone 'Europe/Madrid')::date d;
insert into repartos_jornada(id,fecha,empleado_id) select '00000000-0000-0000-0000-0000000000a1'::uuid,d-3,(select id from empleados where nombre='Ana') from hoy union all select '00000000-0000-0000-0000-0000000000a2',d-2,'00000000-0000-0000-0000-0000000000f2' from hoy;
insert into repartos_jornada_lineas values ('00000000-0000-0000-0000-0000000000a1','h2',false),('00000000-0000-0000-0000-0000000000a1','h2',false),('00000000-0000-0000-0000-0000000000a2','h2',false);
create function pg_temp.lleva(i int) returns text language sql as $$ select e.nombre from hoy, pedidos_wa_repartidor_del_dia(d) r join empleados e on e.id=r.empleado_id where r.pedido_id=('00000000-0000-0000-0000-00000000010'||i)::uuid $$;
do $$ begin
 assert pg_temp.lleva(1)='Ana', 'sin turnos puestos: la habitual';
 insert into turnos select id,d,'vacaciones' from empleados,hoy where nombre='Ana' union all select id,d,'tarde' from empleados,hoy where nombre='Beto';
 assert pg_temp.lleva(1)='Beto', 'Ana de vacaciones: pasa a Beto';
 assert pg_temp.lleva(3)='Beto', 'cliente sin historial: quien trabaja';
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
 assert pg_temp.lleva(2)='Beto','a mano solo va ese: Ana sigue de vacaciones';
end $$;
-- Un día entero, 40 días después para que no cuente lo de arriba salvo donde se dice. Clientes 1-8 van juntos con Ana y 9-16 con Beto.
begin;
insert into empleados(id,activo,nombre,orden) values ('00000000-0000-0000-0000-0000000000f3',true,'Caro',3),('00000000-0000-0000-0000-0000000000f4',true,'Socio',5);
create temp table f as select d+60 d, (d+60-1+time '23:00') at time zone 'Europe/Madrid' as noche from hoy;
insert into pedidos_wa_clientes(id,nombre,holded_contact_id) select ('00000000-0000-0000-0000-0000000d'||lpad(i::text,4,'0'))::uuid,'N'||i,'n'||i from generate_series(1,30) i;
create function pg_temp.emp(n text) returns uuid language sql as $$ select id from empleados where nombre=n $$;
insert into repartos_jornada(id,fecha,empleado_id) select ('00000000-0000-0000-000'||q||'-0000000e'||lpad(k::text,4,'0'))::uuid,d-k,pg_temp.emp(case q when 1 then 'Ana' else 'Beto' end) from f,generate_series(1,5) k,generate_series(1,2) q;
insert into repartos_jornada_lineas select ('00000000-0000-0000-000'||q||'-0000000e'||lpad(k::text,4,'0'))::uuid,'n'||(c+(q-1)*8),false from generate_series(1,5) k,generate_series(1,2) q,generate_series(1,8) c;
create function pg_temp.pon(i int, t timestamptz) returns void language sql as $$ insert into pedidos_wa(id,created_at,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-0000000c'||lpad(i::text,4,'0'))::uuid,t,d-1,'confirmado',('00000000-0000-0000-0000-0000000d'||lpad(i::text,4,'0'))::uuid from f $$;
create function pg_temp.va(n text) returns text language sql as $$ select coalesce(string_agg(ltrim(right(r.pedido_id::text,4),'0'),' ' order by right(r.pedido_id::text,4)),'') from f, pedidos_wa_repartidor_del_dia(d) r where r.empleado_id is not distinct from pg_temp.emp(n) $$;
do $$ declare v_ana text; v_beto text; begin
 perform pg_temp.pon(i, noche) from f, unnest(array[1,2,3,9,10]) i;
 assert pg_temp.va('Ana')='1 2 3 9 10', 'pocos pedidos: los lleva la primera '||pg_temp.va('Ana');
 perform pg_temp.pon(i, noche) from f, unnest(array[4,5,6,7,8,11,12,13]) i;
 assert pg_temp.va('Ana')='1 2 3 4 5 6 7 8' and pg_temp.va('Beto')='9 10 11 12 13', 'llena la primera con los suyos: '||pg_temp.va('Ana')||' / '||pg_temp.va('Beto');
 perform pg_temp.pon(i, noche) from f, unnest(array[14,15,16,17,18]) i;
 assert pg_temp.va('Beto')='9 10 11 12 13 14 15 16' and pg_temp.va('Caro')='17 18', 'lo que sobra, a la tercera: '||pg_temp.va('Caro');
 assert pg_temp.va('Socio')='', 'las excepciones, solo a mano';
 -- Falta una: la siguiente se queda la primera ruta que mejor conoce y el resto se reparte.
 insert into turnos select pg_temp.emp('Ana'),d,'libre' from f union all select pg_temp.emp(x),d,'tarde' from f,unnest(array['Beto','Caro']) x;
 assert pg_temp.va('Ana')='' and pg_temp.va('Beto') like '%9 10 11 12 13 14 15 16%' and cardinality(string_to_array(pg_temp.va('Caro'),' '))=9, pg_temp.va('Beto')||' / '||pg_temp.va('Caro');
 delete from turnos t using f where t.fecha=f.d;
 -- A mano: se respeta y los demás se llenan alrededor.
 update pedidos_wa set repartidor_empleado_id=pg_temp.emp('Socio') where right(id::text,8)='000c0001';
 update pedidos_wa set repartidor_empleado_id=pg_temp.emp('Ana') where right(id::text,8)='000c0009';
 assert pg_temp.va('Socio')='1' and pg_temp.va('Ana')='2 3 4 5 6 7 8 9', pg_temp.va('Ana');
 update pedidos_wa set repartidor_empleado_id=null from f where pedidos_wa.fecha=f.d-1;
 -- De última hora: no mueve lo ya repartido.
 update pedidos_wa set estado='cancelado' where right(id::text,8)='000c0008'; v_ana:=pg_temp.va('Ana'); v_beto:=pg_temp.va('Beto');
 update pedidos_wa set estado='confirmado', created_at=(f.d+time '07:00') at time zone 'Europe/Madrid' from f where right(id::text,8)='000c0008';
 assert pg_temp.va('Ana')=v_ana and pg_temp.va('Beto')=v_beto and pg_temp.va('Caro') like '%8%', 'última hora: '||pg_temp.va('Ana')||' / '||pg_temp.va('Beto')||' / '||pg_temp.va('Caro');
 -- Cierra la segunda: lo suyo no se mueve aunque se anule un pedido de la primera, ni recibe lo nuevo.
 insert into repartos_jornada(fecha,empleado_id,enviado_at) select d,pg_temp.emp('Beto'),now() from f;
 v_beto:=pg_temp.va('Beto');
 update pedidos_wa set estado='cancelado', updated_at=(f.d+time '03:00') at time zone 'Europe/Madrid' from f where right(id::text,8) in ('000c0001','000c0002');
 perform pg_temp.pon(19, (d+time '09:00') at time zone 'Europe/Madrid') from f;
 assert pg_temp.va('Beto')=v_beto and v_beto<>'' , 'cerrado, no se mueve: '||v_beto||' / '||pg_temp.va('Beto');
 assert not exists (select 1 from f, pedidos_wa_repartidor_del_dia(d) r where r.empleado_id is null), 'lo demás sigue con alguien';
 -- Anulado con el reparto en marcha: los demás se quedan donde estaban.
 v_ana:=pg_temp.va('Ana');
 update pedidos_wa set estado='cancelado', updated_at=(f.d+time '09:00') at time zone 'Europe/Madrid' from f where right(id::text,8)='000c0003';
 assert pg_temp.va('Ana')=btrim(replace(' '||v_ana||' ',' 3 ',' ')), 'anulado: '||v_ana||' / '||pg_temp.va('Ana');
 -- Dos cierres suyos ese día: borrar uno no suelta lo del otro.
 insert into repartos_jornada(id,fecha,empleado_id,enviado_at) select '00000000-0000-0000-0000-0000000000d2',d,pg_temp.emp('Beto'),now() from f;
 delete from repartos_jornada where id='00000000-0000-0000-0000-0000000000d2';
 assert pg_temp.va('Beto')=v_beto and exists (select 1 from pedidos_wa_reparto_fijado), 'queda el otro cierre';
 -- Si se reabre el cierre, se vuelve a calcular.
 update repartos_jornada set enviado_at=null from f where fecha=f.d and empleado_id=pg_temp.emp('Beto');
 assert (select count(*)=0 from pedidos_wa_reparto_fijado), 'reabierto';
 -- Nadie trabaja: sin asignar.
 insert into turnos select pg_temp.emp(x),d,'libre' from f,unnest(array['Ana','Beto','Caro']) x;
 assert (select count(*)>10 and count(r.empleado_id)=0 from f, pedidos_wa_repartidor_del_dia(d) r), 'nadie: sin asignar';
end $$;
rollback;
update turnos set tipo='tarde';
select 'OK repartidor según el día' as resultado;
