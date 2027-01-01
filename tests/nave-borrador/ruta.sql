-- La hoja de ruta sola: orden aprendido de las rutas reales, hora aproximada y lo que administración mueve, que manda.
begin;
set local test.uid='00000000-0000-0000-0000-00000000000a';
create temp table dia as select date '2031-05-20' d;
insert into auth.users values ('00000000-0000-0000-0000-00000000e0a1'),('00000000-0000-0000-0000-00000000e0a2');
update empleados set orden=0;
insert into empleados(id,user_id,activo,nombre,orden) values
 ('00000000-0000-0000-0000-00000000e0a1','00000000-0000-0000-0000-00000000e0a1',true,'Uno',1),
 ('00000000-0000-0000-0000-00000000e0a2','00000000-0000-0000-0000-00000000e0a2',true,'Dos',2);
-- La hora de la ficha dice justo lo contrario que las rutas: no se le hace caso.
insert into pedidos_wa_clientes(id,nombre,holded_contact_id,horario,salida) select ('00000000-0000-0000-0000-00000000c0'||x)::uuid, 'Cliente '||x, 'k'||x, (30-x)||':00', 'SEGUNDA' from generate_series(11,17) x;
insert into repartos_jornada(id,fecha,empleado_id) select ('00000000-0000-0000-0000-0000000fa0'||(10+g))::uuid, d-g, '00000000-0000-0000-0000-00000000e0a1' from dia, generate_series(1,3) g;
insert into repartos_jornada_lineas(jornada_id,contact_id,orden) select ('00000000-0000-0000-0000-0000000fa0'||(10+g))::uuid, 'k'||x, x from generate_series(1,3) g, generate_series(11,15) x;
insert into pedidos_wa(id,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-00000000d0'||x)::uuid, d-1, 'confirmado', ('00000000-0000-0000-0000-00000000c0'||x)::uuid from dia, unnest(array[11,13,14]) x;
create function pg_temp.ruta(quien text default 'Uno') returns text language sql as $$
 select string_agg(right(r.pedido_id::text,2)||'@'||r.hora||case when r.hora_aprox then '~' else '' end, ' ' order by r.orden)
 from dia, pedidos_wa_ruta_del_dia(d) r left join empleados e on e.id=r.empleado_id where e.nombre=quien $$;
create function pg_temp.id(i int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000d0'||i)::uuid $$;
do $$ declare v_d date := (select d from dia); j jsonb; begin
 assert pg_temp.ruta()='11@9:00~ 13@9:35~ 14@10:10~', pg_temp.ruta();
 j := pedidos_wa_nave_listar(v_d);
 assert j->0->>'id'=pg_temp.id(11)::text and j->0->>'horario'='9:00' and (j->0->>'horario_aprox')::boolean and j->0->>'salida'='PRIMERA' and not (j->0->>'orden_manual')::boolean, j->>0;
 -- Entra uno más tarde y ocupa su sitio, no el último.
 insert into pedidos_wa(id,fecha,estado,cliente_id) values (pg_temp.id(12),v_d-1,'confirmado','00000000-0000-0000-0000-00000000c012');
 assert pg_temp.ruta()='11@9:00~ 12@9:35~ 13@10:10~ 14@10:45~', pg_temp.ruta();
 -- Una hora escrita coloca la parada y arrastra las siguientes.
 update pedidos_wa set override_horario='12:00' where id=pg_temp.id(12);
 assert pg_temp.ruta()='11@9:00~ 13@9:35~ 14@10:10~ 12@12:00', pg_temp.ruta();
 update pedidos_wa set override_horario='6:40' where id=pg_temp.id(12);
 assert pg_temp.ruta() like '12@6:40 11@9:00~ 13@%', pg_temp.ruta();
 update pedidos_wa set override_horario='sobre las 12' where id=pg_temp.id(12);
 assert pg_temp.ruta() like '11@% 12@% 13@%', 'una hora mal escrita no rompe la ruta';
 update pedidos_wa set override_horario=null where id=pg_temp.id(12);
 -- Administración ordena: manda, y lo nuevo entra donde toca.
 perform pedidos_wa_ruta_ordenar(v_d,'00000000-0000-0000-0000-00000000e0a1',array[pg_temp.id(14),pg_temp.id(11),pg_temp.id(12)]);
 assert pg_temp.ruta() like '14@% 11@% 12@% 13@%', pg_temp.ruta();
 insert into pedidos_wa(id,fecha,estado,cliente_id) values (pg_temp.id(15),v_d-1,'confirmado','00000000-0000-0000-0000-00000000c015');
 assert pg_temp.ruta() like '14@% 11@% 12@% 13@% 15@%', pg_temp.ruta();
 -- La hora de lo movido solo se conserva si cuadra.
 update pedidos_wa set override_horario='9:00' where id=pg_temp.id(14);
 update pedidos_wa set override_horario='11:30' where id=pg_temp.id(12);
 perform pedidos_wa_ruta_ordenar(v_d,'00000000-0000-0000-0000-00000000e0a1',array[pg_temp.id(12),pg_temp.id(14),pg_temp.id(11)],pg_temp.id(12));
 assert (select override_horario from pedidos_wa where id=pg_temp.id(12)) is null and (select override_horario from pedidos_wa where id=pg_temp.id(14))='9:00';
 -- Pasa a otra persona: pierde el puesto.
 perform pedidos_wa_nave_asignar(pg_temp.id(12),'00000000-0000-0000-0000-00000000e0a2');
 assert (select override_orden is null from pedidos_wa where id=pg_temp.id(12)) and pg_temp.ruta('Dos')='12@9:00~', pg_temp.ruta('Dos');
 begin perform pedidos_wa_ruta_ordenar(v_d,'00000000-0000-0000-0000-00000000e0a1',array[pg_temp.id(14),pg_temp.id(14)]); assert false,'repetido'; exception when serialization_failure then null; end;
 begin perform pedidos_wa_ruta_ordenar(v_d+1,'00000000-0000-0000-0000-00000000e0a1',array[pg_temp.id(14)]); assert false,'otro día'; exception when serialization_failure then null; end;
 -- Cliente nuevo, sin historia: sale, no se pierde.
 insert into pedidos_wa(id,fecha,estado,cliente_id,repartidor_empleado_id) values (pg_temp.id(17),v_d-1,'confirmado','00000000-0000-0000-0000-00000000c017','00000000-0000-0000-0000-00000000e0a1');
 assert pg_temp.ruta() like '%17@%', pg_temp.ruta();
 assert (select count(*) from pedidos_wa_ruta_del_dia(v_d))=(select count(*) from pedidos_wa where fecha=v_d-1), 'ninguno se queda fuera';
end $$;
-- Aprende: ordenada al revés un día, al siguiente ya sale al revés aunque los cierres digan otra cosa.
do $$ declare v_d date := '2032-05-20'; begin
 insert into repartos_jornada(id,fecha,empleado_id) values ('00000000-0000-0000-0000-0000000fb001',v_d-2,'00000000-0000-0000-0000-00000000e0a1');
 insert into repartos_jornada_lineas(jornada_id,contact_id,orden) select '00000000-0000-0000-0000-0000000fb001','k'||x,x from generate_series(11,14) x;
 insert into pedidos_wa(fecha,estado,cliente_id,repartidor_empleado_id,override_orden) select v_d-2,'confirmado',('00000000-0000-0000-0000-00000000c0'||x)::uuid,'00000000-0000-0000-0000-00000000e0a1',20-x from generate_series(11,14) x;
 insert into pedidos_wa(id,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-00000000d1'||x)::uuid,v_d-1,'confirmado',('00000000-0000-0000-0000-00000000c0'||x)::uuid from generate_series(11,14) x;
 update dia set d=v_d;
 assert pg_temp.ruta() like '14@% 13@% 12@% 11@%', pg_temp.ruta();
end $$;
set local test.uid='00000000-0000-0000-0000-00000000e0a1';
do $$ declare v_d date := (select d from dia); begin
 begin perform pedidos_wa_ruta_ordenar(v_d,'00000000-0000-0000-0000-00000000e0a1',array[pg_temp.id(14)]); assert false,'solo admin'; exception when insufficient_privilege then null; end;
 assert (select bool_and((x->>'mio')::boolean) from jsonb_array_elements(pedidos_wa_nave_listar(v_d)) x), 'el repartidor ve la suya';
 -- Tampoco escribiendo en la tabla.
 insert into app_settings(key,value) values ('facturacion_emision_propia_enabled','true') on conflict (key) do update set value='true';
 begin update pedidos_wa set override_orden=9 where id='00000000-0000-0000-0000-00000000d114'; assert false,'orden'; exception when insufficient_privilege then null; end;
 begin update pedidos_wa set override_horario='7:00' where id='00000000-0000-0000-0000-00000000d114'; assert false,'hora'; exception when insufficient_privilege then null; end;
 update pedidos_wa set faltas='lima' where id='00000000-0000-0000-0000-00000000d114';
 assert not has_function_privilege('authenticated','pedidos_wa_ruta_del_dia(date)','execute');
end $$;
rollback;
select 'OK ruta automática' as resultado;
