-- Pedido entero o nada, cambio de datos de factura, documento protegido y repartidor con el cierre enviado. Se deshace al acabar.
reset test.uid;
begin;
create table if not exists pedidos_wa_whatsapp_filas(id uuid primary key default gen_random_uuid(), pedido_id uuid, estado text);
create function pg_temp.err9(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; w uuid; f uuid; n int; e uuid; otro uuid; ped jsonb; begin
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000a',true);
 ped := jsonb_build_object('cliente_id',c,'fecha',h-1,'texto_original','x');
 select count(*) into n from pedidos_wa;
 assert pg_temp.err9(format('select pedidos_wa_crear(%L,''[]'')',ped)) like '%no tiene productos%';
 assert pg_temp.err9(format('select pedidos_wa_crear(%L,%L)',ped,'[{"orden":1,"cantidad":"mal","unidad":"kg","producto":"Tomate"}]')) is not null;
 assert (select count(*) from pedidos_wa)=n, 'si falla no deja el pedido vacío';
 insert into pedidos_wa_whatsapp_filas(estado) values ('listo') returning id into f;
 v := pedidos_wa_crear(ped,'[{"orden":1,"cantidad":2,"unidad":"kg","producto":"Tomate","productoRaw":"tom","esGratis":false,"metodo":"x"}]',f);
 w := pedidos_wa_crear(ped,'[{"orden":1,"cantidad":2,"unidad":"kg","producto":"Tomate"}]',f);
 assert v=w and (select count(*) from pedidos_wa_lineas where pedido_id=v)=1, 'el mismo WhatsApp no entra dos veces';

 -- Otro titular: el borrador pasa a su ficha y se para hasta que esté validada.
 perform facturacion_crear_borrador_desde_pedido_internal(v);
 update pedidos_wa_clientes set holded_contact_id='titular-nuevo' where id=c;
 assert (select b.estado='blocked' and fc.holded_contact_id='titular-nuevo' from facturacion_borradores b join facturacion_clientes fc on fc.id=b.cliente_id where b.pedido_wa_id=v), 'borrador al titular nuevo';
 assert (select fc.holded_contact_id='titular-nuevo' from facturacion_cliente_operativo o join facturacion_clientes fc on fc.id=o.facturacion_cliente_id where o.pedido_wa_cliente_id=c);

 -- Con el cierre enviado no se cambia quién lo llevó.
 delete from repartos_jornada where fecha=h;
 select id into e from empleados where activo order by id limit 1; select id into otro from empleados where activo and id<>e order by id limit 1;
 perform pedidos_wa_nave_asignar(v,e); perform pedidos_wa_nave_asignar(v,otro); perform pedidos_wa_nave_asignar(v,e);
 insert into repartos_jornada(fecha,empleado_id,enviado_at) values (h,e,now());
 assert pg_temp.err9(format('select pedidos_wa_nave_asignar(%L,%L)',v,otro)) like '%ya ha enviado el cierre%';
 assert pg_temp.err9(format('select pedidos_wa_nave_asignar(%L,%L)',v,e)) is null;
 delete from repartos_jornada where fecha=h;

 grant select, insert, update on pedidos_wa to authenticated; grant usage on schema public, auth to authenticated;
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',true);
 set local role authenticated;
 assert pg_temp.err9(format('update pedidos_wa set holded_invoice_id=''x'' where id=%L',v)) like '%solo lo cambia administración%', pg_temp.err9(format('update pedidos_wa set holded_invoice_id=''x'' where id=%L',v));
 assert pg_temp.err9(format('update pedidos_wa set notas_admin=''ok'' where id=%L',v)) is null, 'lo demás sí';
 reset role;
end $$;
rollback;
select 'entero ok';
