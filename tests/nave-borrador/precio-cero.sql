-- El equipo cobra un producto a 0 € y la casilla dice kilos en lo que se pesa.
reset test.uid;
create function pg_temp.l9(p uuid, c jsonb, e jsonb default '[]') returns jsonb language sql as $$ select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'cantidad',(c->>(n-1)::int)::numeric,'precio',(e->>(n-1)::int)::numeric))) from (select id,row_number() over (order by orden,id) n from pedidos_wa_lineas where pedido_id=p) x $$;
create function pg_temp.err9(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; r jsonb; j jsonb; n int; begin
 delete from repartos_jornada_lineas where contact_id=(select holded_contact_id from pedidos_wa_clientes where id=c);
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (v,1,'Tomate',10,'kg',2,4),(v,2,'Flores cero',1,'ud',null,4),(v,3,'Pera',4,'kg',3,4);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 delete from notificaciones;
 -- Sin precio conocido no se enseña un 0: hay que ponerlo.
 select x into j from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert j->'lineas'->1->>'precio' is null, j::text;
 r:=pedidos_wa_nave_guardar(v,pg_temp.l9(v,'[10,1,4]'),0);
 assert (select (x->>'sin_precio')::boolean from jsonb_array_elements(r->'lineas') x where x->>'producto_pedido'='Flores cero') and r->>'numero' is null, r::text;
 -- A 0 lo desconocido y a 0 lo que tenía precio: sale el papel y no pide precio.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l9(v,'[10,1,4]','[null,0,0]'),1);
 assert r->>'numero' is not null and (r->>'base')::numeric=20 and jsonb_array_length(r->'lineas')=3, r::text;
 assert not exists(select 1 from jsonb_array_elements(r->'lineas') x where (x->>'sin_precio')::boolean), r::text;
 select x into j from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert (j->'lineas'->1->>'precio')::numeric=0 and (j->'lineas'->2->>'precio')::numeric=0 and not (j->'lineas'->1->>'sin_precio')::boolean, j::text;
 assert (select count(*)=1 and bool_and(cuerpo like '%Pera de 3 a 0 €%' and cuerpo like '%Flores cero a 0 €%') from notificaciones where tipo='precio_equipo'), (select string_agg(cuerpo,'|') from notificaciones);
 -- Corregir solo el peso conserva el 0 y no repite el aviso; volver a ponerle precio, sí.
 r:=pedidos_wa_nave_guardar(v,pg_temp.l9(v,'[9,1,4]'),2);
 assert (r->>'base')::numeric=18 and (select count(*) from notificaciones where tipo='precio_equipo')=1, r::text;
 r:=pedidos_wa_nave_guardar(v,pg_temp.l9(v,'[9,1,4]','[null,null,3]'),3);
 assert (r->>'base')::numeric=30 and exists(select 1 from notificaciones where cuerpo like '%Pera de 0 a 3 €%'), r::text;
 assert pg_temp.err9(format('select pedidos_wa_nave_guardar(%L,%L,4)',v,pg_temp.l9(v,'[9,1,4]','[-1]'))) like '%negativo%';
 -- Todo a 0: se guarda y no saca número.
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,cantidad,unidad,precio,iva) values (v,1,'Tomate',10,'kg',2,4);
 r:=pedidos_wa_nave_guardar(v,pg_temp.l9(v,'[10]','[0]'),0);
 assert r->>'numero' is null and r->>'emision_pendiente' like '%nada que cobrar%', r::text;
 -- Cómo se cobra.
 assert (select bool_and(pedidos_wa_nave_medida(p,u)=m) from (values ('ZANAHORIA BOLSA','bolsa','kg'),('ZANAHORIA BOLSA','manojo','ud'),('CEBOLLA FRESCA KG','manojo','ud'),('CEBOLLA FRESCA KG','unidad','kg'),('CAJITA ZANAHORIA BABY','caja','ud'),('SETA CULTIVO','caja','kg'),('SETA CULTIVO','unidad','ud'),
   ('PIMIENTO PADRÓN PIMINI BOLSA','caja','kg'),('PIMIENTO PADRÓN PIMINI BOLSA','bolsa','ud'),('Pim padron','caja','kg'),('Torcal','saco','kg'),('Carbon','saco','ud'),('LECHUGA ICEBERG PIEZA','caja','ud')) t(p,u,m)),
   (select string_agg(p||' '||u||' '||pedidos_wa_nave_medida(p,u),', ') from (values ('ZANAHORIA BOLSA','bolsa'),('SETA CULTIVO','caja'),('PIMIENTO PADRÓN PIMINI BOLSA','caja'),('LECHUGA ICEBERG PIEZA','caja'),('CAJITA ZANAHORIA BABY','caja')) t(p,u));
 raise notice 'precio cero ok';
end $$;
reset test.uid;
