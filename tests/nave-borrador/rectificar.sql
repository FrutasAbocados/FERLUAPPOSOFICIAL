-- Rectificativas, factura agrupada y pedidos sin factura. Sigue a cobro-anterior.sql (h2 factura, h3 albarán, enlazados en Cobros).
reset test.uid;
delete from cobros_movimientos;
create temp table hoy3 as select (now() at time zone 'Europe/Madrid')::date d;
insert into pedidos_wa(id,fecha,estado,cliente_id) select ('00000000-0000-0000-0000-0000000004'||lpad(i::text,2,'0'))::uuid,d-1,'confirmado',
  ('00000000-0000-0000-0000-0000000000c'||case when i between 3 and 5 then 3 else 2 end)::uuid from hoy3, generate_series(1,9) i;
insert into pedidos_wa_lineas(id,pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva)
 select ('00000000-0000-0000-0000-00000005'||right(p.id::text,2)||lpad(n::text,2,'0'))::uuid,p.id,n,case n when 1 then 'Tomate' else 'Aceite' end,10,'kg',case n when 1 then 2 else 3.33 end,case n when 1 then 4 else 10 end
 from pedidos_wa p, generate_series(1,2) n where p.id::text like '%0004__';
select facturacion_crear_borrador_desde_pedido_internal(id) from pedidos_wa where id::text like '%0004__' order by id;
create function pg_temp.pesa(i int) returns jsonb language sql as $$ select pedidos_wa_nave_guardar(p.id,(select jsonb_agg(jsonb_build_object('id',l.id,'cantidad',l.cantidad)) from pedidos_wa_lineas l where l.pedido_id=p.id))
 from pedidos_wa p where p.id=('00000000-0000-0000-0000-0000000004'||lpad(i::text,2,'0'))::uuid $$;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from facturacion_documentos where numero=n $$;
create function pg_temp.lin(n text,k int) returns text language sql as $$ select id from facturacion_lineas_vigentes(pg_temp.id(n)) order by orden offset k-1 limit 1 $$;
create function pg_temp.corr(n text,k int,c numeric,p numeric) returns jsonb language sql as $$ select facturacion_rectificar(pg_temp.id(n),jsonb_build_array(jsonb_build_object('id',pg_temp.lin(n,k),'cantidad',c,'precio',p)),'devolución') $$;
create function pg_temp.g(n text) returns text language sql as $$ select concat_ws('|',subtipo,status,payments_total::float,payments_pending::float) from manager_facturas where doc_number=n $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.cierre(imp numeric, fp text, c text) returns uuid language plpgsql as $$ declare j uuid; begin
 insert into repartos_jornada(fecha,empleado_id) select d,(select id from empleados where nombre='Ana') from hoy3 returning id into j;
 insert into repartos_jornada_lineas(jornada_id,contact_id,importe,forma_pago) values (j,c,imp,fp); return j; end $$;
create function pg_temp.cob() returns text language sql as $$ select coalesce(string_agg(numero_factura||':'||importe::float,' ' order by numero_factura),'') from cobros_movimientos $$;
set test.uid='00000000-0000-0000-0000-00000000000a';
do $$ declare a text; b text; c text; r jsonb; j uuid; x numeric; begin
 -- Cada pedido: tomate 20 + 0,80 y aceite 33,30 + 3,33 = 57,43.
 a := pg_temp.pesa(1)->>'numero'; b := pg_temp.pesa(2)->>'numero'; c := pg_temp.pesa(6)->>'numero';
 assert pg_temp.g(a)='invoice|0|0|57.43', a||pg_temp.g(a);
 -- Devuelven 3 kg antes del cierre: se descuenta de la factura y el cierre cobra el neto.
 r := pg_temp.corr(a,1,7,2);
 assert r->>'numero'='R2027-00001' and (r->>'total')::numeric=-6.24 and r->'corrige'->>'numero'=a, r::text;
 assert pg_temp.g(a)='invoice|0|0|51.19' and pg_temp.g('R2027-00001')='creditnote|1|-6.24|0', pg_temp.g(a)||pg_temp.g('R2027-00001');
 assert pg_temp.cob()='', 'sin deuda en Cobros no se apunta nada';
 j := pg_temp.cierre(51.19,'efectivo','h2');
 assert (select numero_documento from repartos_jornada_lineas where jornada_id=j)=a, 'el neto se une a su factura';
 update repartos_jornada set revisado=true where id=j;
 assert pg_temp.g(a)='invoice|1|51.19|0', pg_temp.g(a);
 -- Precio mal: se quita la línea y se pone la buena; el histórico se queda con el bueno.
 r := pg_temp.corr(b,2,10,3);
 assert jsonb_array_length(r->'lineas')=2 and (r->>'total')::numeric=-3.63, r::text;
 assert (select string_agg(units::float||'x'||price::float,' ' order by l.id) from manager_lineas l join manager_facturas f on f.id=l.factura_id where f.doc_number=r->>'numero')='-10x3.33 10x3', 'líneas';
 -- La deuda neta pasa a Cobros con su abono al lado.
 j := pg_temp.cierre(53.80,'deuda','h2'); update repartos_jornada set revisado=true where id=j;
 assert (repartos_jornada_volcar_deuda(j)->>'nuevas')::int=1;
 assert pg_temp.cob()=b||':57.43 R2027-00002:-3.63', pg_temp.cob();
 update cobros_movimientos set pagado=true, importe_cobrado=importe;
 assert pg_temp.g(b)='invoice|1|57.43|0' and pg_temp.g('R2027-00002')='creditnote|1|-3.63|0', pg_temp.g(b)||pg_temp.g('R2027-00002');
 -- Pagada entera y luego devuelven: saldo a favor en Cobros. Segunda corrección parte de la primera; anular deja cero exacto.
 delete from cobros_movimientos;
 j := pg_temp.cierre(57.43,'tarjeta','h2'); update repartos_jornada set revisado=true where id=j;
 assert (select numero_documento from repartos_jornada_lineas where jornada_id=j)=c, 'se une a la que queda libre';
 assert pg_temp.g(c)='invoice|1|57.43|0', pg_temp.g(c);
 perform pg_temp.corr(c,1,3.333,2); perform pg_temp.corr(c,1,0,2); perform pg_temp.corr(c,2,0,(select precio from facturacion_lineas_vigentes(pg_temp.id(c)) order by orden offset 1 limit 1));
 assert (select sum(total) from facturacion_documentos where id=pg_temp.id(c) or corrige_id=pg_temp.id(c))=0, 'anulada: cero exacto';
 assert (select sum(importe) from cobros_movimientos where not pagado)=-57.43, 'saldo a favor: '||pg_temp.cob();
 -- Límites.
 assert pg_temp.err(format('select pg_temp.corr(%L,1,0,2)',c)) like '%no has cambiado%';
 assert pg_temp.err(format('select pg_temp.corr(%L,1,-1,2)',c)) like '%no válido%';
 assert pg_temp.err(format('select facturacion_rectificar(pg_temp.id(%L),null,%L,%L)',a,'rappel','{"concepto":"Rappel","base":500,"iva_pct":4}')) like '%quedan 14%';
 r := facturacion_rectificar(pg_temp.id(a),null,'rappel del mes','{"concepto":"Rappel","base":10,"iva_pct":4}'); assert (r->>'total')::numeric=-10.40, r::text;
 assert pg_temp.err(format('select facturacion_rectificar(pg_temp.id(%L),null,%L,%L)',a,'rappel del mes','{"concepto":"Rappel","base":10,"iva_pct":4}')) like '%ya ha salido%', 'reintento sin cobertura';
 assert not exists (select 1 from cobros_movimientos where numero_factura='R2027-00001') and exists (select 1 from cobros_movimientos where numero_factura=r->>'numero' and importe=-10.40), 'solo se devuelve lo nuevo: '||pg_temp.cob();
 assert pg_temp.g(a)='invoice|1|51.19|0', pg_temp.g(a);
 assert pg_temp.err(format('select facturacion_rectificar(%L,null,%L)',r->>'id','otra vez')) like '%documento original%';
end $$;
-- Factura agrupada.
delete from cobros_movimientos;
do $$ declare a text; b text; r jsonb; f text; g record; ids uuid[]; j uuid; antes numeric; begin
 a := pg_temp.pesa(3)->>'numero'; b := pg_temp.pesa(4)->>'numero';
 r := pg_temp.corr(a,1,5,2); assert r->>'numero' like 'A2027-%' and (r->>'total')::numeric=-10.40, 'albarán en negativo: '||r::text;
 -- La corrección hecha ya en el mes siguiente se factura con su albarán.
 alter table facturacion_documentos disable trigger user;
 update facturacion_documentos set fecha_expedicion=fecha_expedicion+40 where numero=r->>'numero';
 alter table facturacion_documentos enable trigger user;
 select * into g from facturacion_mensual_pendientes((select d from hoy3)) where contact_id='h3';
 assert jsonb_array_length(g.albaranes)=4 and g.ficha_lista, g::text; -- incluye el de emision.sql
 select array_agg((x->>'id')::uuid) into ids from jsonb_array_elements(g.albaranes) x;
 assert pg_temp.err(format('select facturacion_mensual_emitir(%L,1)',ids)) like '%total ha cambiado%';
 assert pg_temp.err(format('select facturacion_mensual_emitir(%L,1)',ids||pg_temp.id('F2027-00001'))) like '%un solo cliente%';
 assert pg_temp.err(format('select facturacion_mensual_emitir(%L,1)',array_remove(ids,pg_temp.id(r->>'numero')))) like '%correcciones que no están%';
 r := facturacion_mensual_emitir(ids,g.total); f := r->>'numero';
 assert f like 'F2027-%' and (r->>'total')::numeric=g.total and r->'lineas'->0->>'albaran' is not null, r::text;
 assert (select raw->'from'->>'docType'='waybill' and contact_id='h3' from manager_facturas where doc_number=f), 'Manager no la cuenta dos veces';
 assert not exists (select 1 from cobros_movimientos where numero_factura=f or numero_factura like 'A2027-%'), 'la agrupada no crea deuda';
 assert not exists (select 1 from facturacion_mensual_pendientes((select d from hoy3)) where contact_id='h3');
 assert pg_temp.err(format('select facturacion_mensual_emitir(%L,%s)',ids,g.total)) like '%ya está facturado%';
 assert pg_temp.err(format('select pg_temp.corr(%L,2,0,3.33)',b)) like '%corrige la factura%';
 -- Cobrar un albarán paga su parte de la factura.
 perform cobros_insertar_factura_venta(b,'00000000-0000-0000-0000-0000000000f3',null,'x'); update cobros_movimientos set pagado=true where numero_factura=b;
 assert (select status=2 and payments_total=57.43 and payments_pending=g.total-57.43 from manager_facturas where doc_number=f), pg_temp.g(f);
 -- Corregir la agrupada deja el saldo en Cobros.
 r := pg_temp.corr(f,1,0,(select precio from facturacion_lineas_vigentes(pg_temp.id(f)) order by orden limit 1));
 assert r->>'numero' like 'R2027-%' and exists (select 1 from cobros_movimientos where numero_factura=r->>'numero' and importe<0 and not pagado), pg_temp.cob();
 assert (facturacion_documento_detalle(pg_temp.id(f))->'correcciones'->0->>'numero')=r->>'numero';
 begin update facturacion_mensual_albaranes set factura_id=albaran_id; assert false; exception when object_not_in_prerequisite_state then null; end;
end $$;
-- Sin factura.
do $$ declare s int; r jsonb; p uuid := '00000000-0000-0000-0000-000000000407'; begin
 select siguiente into s from facturacion_series where clase='factura';
 perform pedidos_wa_marcar_sin_factura(p,'regalo');
 r := pg_temp.pesa(7); assert r->>'numero' is null and r->>'emision_pendiente' is null, r::text;
 assert (select siguiente from facturacion_series where clase='factura')=s, 'no gasta número';
 assert (select motivo='regalo' and total=57.43 from facturacion_sin_documento((select d from hoy3),(select d from hoy3)) where pedido_id=p);
 assert (select x->>'sin_factura' from hoy3, jsonb_array_elements(pedidos_wa_nave_listar(d)) x where x->>'id'=p::text)='regalo';
 r := pedidos_wa_marcar_sin_factura(p,null); assert r->>'numero' like 'F2027-%', 'se arrepiente: factura: '||r::text;
 assert pg_temp.err(format('select pedidos_wa_marcar_sin_factura(%L,%L)',p,'regalo')) like '%ya tiene documento%';
 assert pg_temp.err(format('select pedidos_wa_marcar_sin_factura(%L,%L)','00000000-0000-0000-0000-000000000408','otra cosa')) like '%check%';
end $$;
-- El equipo no puede.
set test.uid='00000000-0000-0000-0000-00000000000b';
do $$ begin
 assert pg_temp.err('select pg_temp.corr(''F2027-00001'',1,0,2)') like '%administración%';
 assert pg_temp.err('select facturacion_mensual_emitir(array[gen_random_uuid()],1)') like '%administración%';
 assert pg_temp.err('select pedidos_wa_marcar_sin_factura(gen_random_uuid(),null)') like '%administración%';
 assert pg_temp.err('select * from facturacion_mensual_pendientes(current_date)') like '%permiso%';
end $$;
set test.uid='00000000-0000-0000-0000-00000000000a';
update app_settings set value='false' where key='facturacion_emision_propia_enabled';
do $$ begin assert pg_temp.err('select pg_temp.corr(''F2027-00001'',1,0,2)') like '%apagada%'; end $$;
update app_settings set value='true' where key='facturacion_emision_propia_enabled';
reset test.uid;
select 'OK rectificativas, agrupada y sin factura' as resultado;
