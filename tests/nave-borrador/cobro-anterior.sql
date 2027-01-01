-- El repartidor cobra facturas de otro día: guardado real del móvil, revisión, corrección y borrado.
reset test.uid;
create temp table hoy2 as select (now() at time zone 'Europe/Madrid')::date d;
insert into cobros_cliente_enlace values ('h2','00000000-0000-0000-0000-0000000000f1'),('h3','00000000-0000-0000-0000-0000000000f3');
insert into cobros_movimientos(numero_factura,importe,cliente_id,fecha_factura) select n,i,('00000000-0000-0000-0000-0000000000'||c)::uuid,d-5 from hoy2,(values ('V1',100.49,'f1'),('V2',50,'f1'),('V3',70,'f1'),('F2027-00002',(select total from manager_facturas where doc_number='F2027-00002'),'f1'),('X1',30,'f3')) v(n,i,c);
update cobros_movimientos set pagado=true, metodo_cobro='Transferencia', importe_cobrado=70 where numero_factura='V3';
select set_config('test.uid',(select user_id::text from empleados where nombre='Ana'),false);
create function pg_temp.guardar(imp numeric, fp text, fs text) returns uuid language sql as $$
 select repartos_jornada_empleado_guardar(d,null,null,null,null,null,jsonb_build_array(jsonb_build_object('contact_id','h2','contact_nombre','Cliente','importe',imp,'forma_pago',fp,'cobro_anterior',true,'facturas_cobradas',to_jsonb(string_to_array(fs,',')))),'[]') from hoy2 $$;
create function pg_temp.pagadas() returns text language sql as $$ select coalesce(string_agg(numero_factura||':'||metodo_cobro,',' order by numero_factura),'') from cobros_movimientos where pagado $$;
create function pg_temp.falla(imp numeric, fp text, fs text) returns text language plpgsql as $$ begin perform pg_temp.guardar(imp,fp,fs); return null; exception when invalid_parameter_value then return sqlerrm; end $$;
do $$ declare j uuid; begin
 assert (select string_agg(numero,',' order by numero) from repartos_facturas_pendientes('h2'))='F2027-00002,V1,V2', 'solo las pendientes de ese cliente';
 assert pg_temp.falla(90,'efectivo','V1') like '%suman 100.49%';
 assert pg_temp.falla(70,'efectivo','V3') like '%ya está cobrada%';
 assert pg_temp.falla(30,'efectivo','X1') like '%no es suya%';
 assert pg_temp.falla(100,'deuda','V1') like '%efectivo o tarjeta%';
 assert not exists (select 1 from repartos_jornada_lineas where facturas_cobradas is not null), 'si falla no guarda nada';
 j := pg_temp.guardar(150,'efectivo','V1,V2');
 assert pg_temp.pagadas()='V3:Transferencia', 'sin revisar no se cobra';
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 update repartos_jornada set revisado=true where id=j;
 assert pg_temp.pagadas()='V1:Efectivo,V2:Efectivo,V3:Transferencia', pg_temp.pagadas();
 assert (select importe_cobrado=100.49 and fecha_cobro=(select d from hoy2) from cobros_movimientos where numero_factura='V1'), 'redondeo: queda entera';
 -- Administración corrige como la app: borra las líneas y las vuelve a poner.
 delete from repartos_jornada_lineas where jornada_id=j; assert pg_temp.pagadas()='V3:Transferencia';
 insert into repartos_jornada_lineas(jornada_id,contact_id,contact_nombre,importe,forma_pago,cobro_anterior,facturas_cobradas)
  select j,'h2','Cliente',50+importe,'tarjeta',true,array['V2','F2027-00002'] from cobros_movimientos where numero_factura='F2027-00002';
 assert pg_temp.pagadas()='F2027-00002:Otro,V2:Otro,V3:Transferencia', pg_temp.pagadas();
 assert (select status=1 and payments_pending=0 from manager_facturas where doc_number='F2027-00002'), 'la propia queda cobrada también en Manager';
 update repartos_jornada_lineas set importe=10 where jornada_id=j; assert pg_temp.pagadas()='V3:Transferencia', 'si no cuadra, siguen pendientes';
 update repartos_jornada_lineas set importe=(select 50+importe from cobros_movimientos where numero_factura='F2027-00002') where jornada_id=j; assert pg_temp.pagadas() like '%V2:Otro%';
 delete from repartos_jornada where id=j; assert pg_temp.pagadas()='V3:Transferencia', 'al borrar el cierre vuelven; lo cobrado a mano no se toca';
 -- Cobro a medias: se ofrece lo que falta, se cobra eso y al deshacerlo no se pierde lo pagado.
 update cobros_movimientos set importe_cobrado=40.49 where numero_factura='V1';
 perform set_config('test.uid',(select user_id::text from empleados where nombre='Ana'),false);
 assert (select importe from repartos_facturas_pendientes('h2') where numero='V1')=60, 'solo lo que falta';
 assert pg_temp.falla(100.49,'efectivo','V1') like '%suman 60%';
 j := pg_temp.guardar(60,'efectivo','V1');
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',false);
 update repartos_jornada set revisado=true where id=j;
 assert (select pagado and importe_cobrado=100.49 and cobrado_antes=40.49 from cobros_movimientos where numero_factura='V1');
 assert (select importe from repartos_facturas_pendientes('h2',array['V1']) where numero='V1')=60, 'al reabrirlo sigue siendo lo que faltaba';
 delete from repartos_jornada where id=j;
 assert (select not pagado and importe_cobrado=40.49 and cobrado_antes is null from cobros_movimientos where numero_factura='V1'), 'lo pagado antes no se pierde';
 assert facturacion_cobrado('V1')=40.49;
end $$;
select 'OK cobro de facturas anteriores' as resultado;
