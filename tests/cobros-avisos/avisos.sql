insert into profiles values ('00000000-0000-0000-0000-00000000000a','Admin prueba','admin_op'),('00000000-0000-0000-0000-00000000000b','Gestor prueba','gestor_cobros'),('00000000-0000-0000-0000-00000000000c','Empleado prueba','empleado');
insert into empleados values ('00000000-0000-0000-0000-0000000000e1','Reparto');
insert into repartos_jornada(id,fecha,empleado_id,deuda_cobros_at) values
 ('00000000-0000-0000-0000-000000000001','2026-12-22','00000000-0000-0000-0000-0000000000e1',now()),
 ('00000000-0000-0000-0000-000000000002','2026-12-23','00000000-0000-0000-0000-0000000000e1',now());
insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe) values
 ('00000000-0000-0000-0000-000000000001','k1','BAR UNO',100),
 ('00000000-0000-0000-0000-000000000002','k1','BAR UNO',50),
 ('00000000-0000-0000-0000-000000000001',null,'Bar Dos',80),
 ('00000000-0000-0000-0000-000000000001','k3','BAR TRES',64.67),
 ('00000000-0000-0000-0000-000000000001','k4','BAR CUATRO',30);
insert into manager_facturas(doc_number,contact_id,contact_name,fecha,total) values
 ('F1','k1','BAR UNO','2026-12-22',100),('F2','k1','BAR UNO','2026-12-23',50),('A3','k2','BAR DOS','2026-12-22',80),('F4','k3','BAR TRES','2026-12-22',64.47);
create function falla(q text, esperado text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not like '%'||esperado||'%' then raise exception 'esperaba «%», salió «%»', esperado, sqlerrm; end if; return;
  end;
  raise exception 'debía fallar con «%»: %', esperado, q;
end $$;
\set j1 '''00000000-0000-0000-0000-000000000001'''
do $$
declare j uuid := '00000000-0000-0000-0000-000000000001'; j2 uuid := '00000000-0000-0000-0000-000000000002'; m uuid; r record;
begin
  perform set_config('test.uid','00000000-0000-0000-0000-00000000000c',false);
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L)',j,'k1','pendiente'),'sin permiso');
  perform falla('select * from cobros_cierre_resueltos()','sin permiso');
  perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
  assert (select count(*) from cobros_cierre_descuadres()) = 5;
  perform falla(format('select cobros_cierre_cuadrar(%L,%L,100,null,null,%L)',j,'k1','t'),'actualiza la app');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,null)',j,'k1'),'elige un motivo');
  perform falla(format('select cobros_cierre_resolver(%L,%L,30,%L,p_nota=>%L)',j,'k4','error','t'),'explica');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L)',j,'k1','pendiente','F1'),'elige la ficha');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L,p_cliente_nuevo=>%L)',j,'k1','cobrado','F1','Uno'),'cómo se cobró');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L,p_cliente_nuevo=>%L,p_metodo_cobro=>%L)',j,'k1','cobrado','F1','Uno','Bizum'),'qué día');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L,p_cliente_nuevo=>%L,p_metodo_cobro=>%L,p_fecha_cobro=>%L)',j,'k1','cobrado','F1','Uno','Bizum','2099-01-01'),'futura');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L,p_cliente_nuevo=>%L,p_metodo_cobro=>%L,p_fecha_cobro=>%L)',j,'k1','cobrado','F1','Uno','Bizum','2026-12-01'),'anterior');
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L,p_cliente_nuevo=>%L)',j,'k1','pendiente','A3','Uno'),'otro cliente');
  assert (select count(*) from cobros_clientes) = 0 and (select count(*) from cobros_movimientos) = 0, 'un fallo no deja nada a medias';

  -- Cobrado, con ficha nueva: apunta cobro y la otra deuda del cliente pasa sola.
  m := cobros_cierre_resolver(j,'k1',100,'cobrado','F1',null,'Uno','2026-12-22','Bizum',null);
  select * into r from cobros_movimientos where id = m;
  assert r.pagado and r.importe_cobrado = 100 and r.metodo_cobro = 'Bizum' and r.fecha_cobro = '2026-12-22';
  assert (select not pagado from cobros_movimientos where numero_factura='F2'), 'F2 pendiente';
  perform falla(format('select cobros_cierre_resolver(%L,%L,100,%L,%L)',j,'k1','pendiente','F1'),'ya está resuelto');

  -- Línea sin cliente: la factura da el cliente. Lo hace el gestor.
  perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
  perform falla(format('select cobros_cierre_resolver(%L,%L,80,%L,%L,p_cliente_nuevo=>%L)',j,'nombre:bar dos','pendiente','A3','UNO'),'ya hay una ficha');
  m := cobros_cierre_resolver(j,'nombre:bar dos',80,'pendiente','A3',null,'Dos');
  assert (select not pagado and importe = 80 from cobros_movimientos where id = m);
  assert (select count(*) from cobros_cliente_enlace where contact_id='k2') = 1;

  -- Importe distinto: manda Holded.
  m := cobros_cierre_resolver(j,'k3',64.67,'pendiente','F4',null,'Tres');
  assert (select importe = 64.47 from cobros_movimientos where id = m);
  assert (select count(*) from cobros_cierre_descuadres()) = 1;
  perform cobros_cierre_resolver(j,'k4',30,'error',p_nota=>'Entrega apuntada dos veces');
  assert (select count(*) from cobros_cierre_descuadres()) = 0;

  select * into r from cobros_cierre_resueltos() where contact_nombre='BAR CUATRO';
  assert r.motivo='error' and r.resuelto_por='Gestor prueba' and r.repartidor='Reparto';

  -- Sin factura en Holded.
  insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe) values (j2,'k4','BAR CUATRO',12);
  m := cobros_cierre_resolver(j2,'k4',12,'pendiente',p_cliente_nuevo=>'Cuatro');
  assert (select numero_factura is null and concepto like '%sin documento%' and fecha_vencimiento='2026-12-31' from cobros_movimientos where id=m);

  -- Historial: alta, edición y borrado, con quién. Un guardado sin cambios no cuenta.
  update cobros_movimientos set updated_at = now() + interval '1 s' where id=m;
  update cobros_movimientos set importe = 13 where id=m;
  delete from cobros_clientes where nombre='Cuatro';
  assert (select string_agg(accion,',' order by id) from cobros_historial where tabla='cobros_movimientos' and registro_id=m::text) = 'alta,edicion,borrado';
  assert (select antes->>'importe' = '13' and actor_nombre='Gestor prueba' from cobros_historial where tabla='cobros_movimientos' and registro_id=m::text and accion='borrado');
  assert exists(select 1 from cobros_historial where tabla='cobros_cliente_enlace' and registro_id='k4' and accion='borrado');
end $$;
set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
select falla('delete from cobros_historial','permission denied');
select falla($q$insert into cobros_cierre_cuadres(jornada_id,contact_key,importe,accion) values (gen_random_uuid(),'x',1,'cuadrado')$q$,'row-level security');
reset role;
select 'avisos de cobros ok';
