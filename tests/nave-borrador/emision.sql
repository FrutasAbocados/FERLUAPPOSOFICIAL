-- Emisión propia: confirma un trabajador, sale numerado y queda congelado.
do $$ begin assert pedidos_wa_reconciliar_holded()=1, 'apagada: sigue Holded'; end $$;
insert into app_settings(key,value) values ('facturacion_emision_propia_enabled','true');
insert into pedidos_wa_clientes(id,nombre,holded_contact_id,holded_doc_type) values
 ('00000000-0000-0000-0000-0000000000c2','Cliente factura','h2','invoice'),
 ('00000000-0000-0000-0000-0000000000c3','Cliente albarán','h3','waybill');
insert into manager_contactos(id,nombre) values ('h2','Cliente factura'),('h3','Cliente albarán');
insert into facturacion_clientes(holded_contact_id,nombre_fiscal,tipo_identificacion,numero_identificacion,direccion,codigo_postal,poblacion,provincia,pais_codigo,origen)
 select h,'FISCAL '||h||' SL','NIF','B00000000','Calle 1','29640','Fuengirola','Málaga','ES','holded' from unnest(array['h2','h3']) h;
insert into pedidos_wa(id,fecha,estado,cliente_id,holded_invoice_id)
 select ('00000000-0000-0000-0000-0000000001'||lpad(i::text,2,'0'))::uuid,(now() at time zone 'Europe/Madrid')::date-1,'confirmado',
   ('00000000-0000-0000-0000-0000000000c'||case when i=3 then 3 else 2 end)::uuid, case when i=4 then 'doc-holded' end from generate_series(1,4) i;
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio)
 select ('00000000-0000-0000-0000-0000000002'||right(id::text,2))::uuid,id,1,'Tomate',5,'kg',2 from pedidos_wa where id::text like '%0001__';
select facturacion_crear_borrador_desde_pedido_internal(id) from pedidos_wa where id::text like '%0001__' order by id;
create function pg_temp.confirmar(i int, c numeric) returns jsonb language sql as $$
 select pedidos_wa_nave_guardar(('00000000-0000-0000-0000-0000000001'||lpad(i::text,2,'0'))::uuid,
  jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-0000000002'||lpad(i::text,2,'0'),'cantidad',c)),
  coalesce((select n.veces from pedidos_wa_nave n where n.pedido_id=('00000000-0000-0000-0000-0000000001'||lpad(i::text,2,'0'))::uuid),0)) $$;
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ declare j jsonb; begin
 j := pg_temp.confirmar(1,5); assert j->>'emision_pendiente' like 'Ficha fiscal%', 'sin ficha validada no emite: '||j::text;
 assert (select siguiente from facturacion_series where clase='factura')=1, 'no gasta número';
end $$;
update facturacion_clientes set revisado_at=now(), revisado_por='00000000-0000-0000-0000-00000000000a';
do $$ declare j jsonb; begin
 assert (select bool_and(estado_validacion='validado') from facturacion_clientes where holded_contact_id in ('h2','h3')), 'fichas validadas';
 j := pg_temp.confirmar(1,5.5); assert j->>'numero'='F2027-00001', j::text; assert (j->>'total')::numeric=11.44, j->>'total';
 assert pg_temp.confirmar(2,0)->>'emision_pendiente'='no hay nada que cobrar';
 assert pg_temp.confirmar(2,1)->>'numero'='F2027-00002', 'sin huecos';
 assert pg_temp.confirmar(3,1)->>'numero'='A2027-00001', 'albarán en su serie';
 assert pg_temp.confirmar(4,1)->>'emision_pendiente'='el pedido ya tiene documento en Holded', 'no factura dos veces';
 -- Corregir el mismo día conserva el número (Luis, 25-12); se deja como estaba para lo que sigue.
 j := pg_temp.confirmar(1,9); assert j->>'numero'='F2027-00001' and (j->>'total')::numeric=18.72, j::text;
 perform pg_temp.confirmar(1,5.5);
 begin update facturacion_documentos set total=0; assert false,'inmutable'; exception when object_not_in_prerequisite_state then null; end;
 begin update facturacion_borrador_lineas set cantidad=9; assert false,'borrador emitido'; exception when object_not_in_prerequisite_state then null; end;
 update pedidos_wa_lineas set precio=99;
 assert (pedidos_wa_albaran_valorado('00000000-0000-0000-0000-000000000101')->>'total')::numeric=11.44, 'reimpresión congelada';
 assert (select count(*) from jsonb_array_elements(pedidos_wa_nave_listar((now() at time zone 'Europe/Madrid')::date)) x where x->>'documento' is not null)=3, 'lista con número';
end $$;
do $$ declare j jsonb; begin
 assert pedidos_wa_reconciliar_holded()=0, 'encendida: nada va a Holded';
 assert position('emision_propia_activa' in pg_get_functiondef('pedidos_wa_confirmado_dispatch()'::regprocedure))>0, 'corte al confirmar';
 assert (select count(*)=3 and count(distinct doc_number)=3 from manager_facturas where descripcion='AbocadosOS'), 'entra en Manager';
 assert (select total=11.44 and payments_pending=11.44 and subtipo='invoice' and contact_id='h2' from manager_facturas where doc_number='F2027-00001'), 'pendiente de cobro';
 assert (select payments_pending is null and subtipo='waybill' from manager_facturas where doc_number='A2027-00001'), 'el albarán no es deuda';
 assert (select units=5.5 and price=2 from manager_lineas where factura_id=(select id from manager_facturas where doc_number='F2027-00001')), 'línea pesada';
end $$;
-- El Abuelo va aparte: se pesa y no gasta número ni entra en Manager.
reset test.uid;
insert into pedidos_wa_clientes(id,nombre,tipo_factura) values ('00000000-0000-0000-0000-0000000000c5','EL ABUELO','DRIVE');
insert into pedidos_wa(id,fecha,estado,cliente_id) values ('00000000-0000-0000-0000-000000000105',(now() at time zone 'Europe/Madrid')::date-1,'confirmado','00000000-0000-0000-0000-0000000000c5');
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio) values ('00000000-0000-0000-0000-000000000205','00000000-0000-0000-0000-000000000105',1,'Tomate',5,'kg',2);
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ declare j jsonb := pg_temp.confirmar(5,4); begin
 assert j->>'numero' is null and j->>'emision_pendiente' is null and (j->>'total')::numeric=8.32, j::text;
 assert (select count(*) from manager_facturas)=3, 'aparte';
end $$;
select 'OK emisión propia' as resultado;
