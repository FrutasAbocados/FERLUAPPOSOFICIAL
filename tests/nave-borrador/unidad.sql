-- Un trabajador corrige cómo se cuenta una línea al pesar (kg → manojo), sin papel y con el papel hecho.
reset test.uid;
delete from repartos_jornada_lineas where contact_id=(select holded_contact_id from pedidos_wa_clientes where id='00000000-0000-0000-0000-0000000000d9');
create function pg_temp.erru(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.lu(p uuid, c jsonb) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('id',id,'cantidad',(c->>(n-1)::int)::numeric)) from (select id,row_number() over (order by orden,id) n from pedidos_wa_lineas where pedido_id=p) x $$;
do $$ declare c uuid:='00000000-0000-0000-0000-0000000000d9'; h date:=(now() at time zone 'Europe/Madrid')::date; v uuid; l uuid; k uuid; r jsonb; j jsonb; num text; begin
 insert into pedidos_wa(fecha,estado,cliente_id) values (h-1,'confirmado',c) returning id into v;
 insert into pedidos_wa_lineas(pedido_id,orden,producto_normalizado,producto_raw,cantidad,unidad,precio,iva,notas) values (v,1,'Cebolla y','3 cebolla',3,'kg',2,4,'tierna'),(v,2,'Limon','limon',5,'kg',1,4,null);
 perform set_config('test.uid','00000000-0000-0000-0000-00000000000b',false);
 assert not (select is_admin()), 'es trabajador';
 select id into l from pedidos_wa_lineas where pedido_id=v and orden=1;
 assert pedidos_wa_nave_linea(l,'cebolla Y')=l and pedidos_wa_nave_linea(l,'Cebolla y','kg')=l, 'lo mismo no hace nada; la app publicada llama con dos';
 assert pg_temp.erru(format('select pedidos_wa_nave_linea(%L,''Cebolla y'',''tonelada'')',l)) like '%elige cómo se cuenta%';
 k:=pedidos_wa_nave_linea(l,'Cebolla y','manojo');
 assert k<>l and (select orden=1 and cantidad=3 and unidad='manojo' and producto_normalizado='Cebolla y' and producto_raw='3 cebolla' and notas='tierna' and not anadida_equipo from pedidos_wa_lineas where id=k) and not exists(select 1 from pedidos_wa_lineas where id=l), 'cambia solo la unidad';
 select x into j from jsonb_array_elements(pedidos_wa_nave_listar(h)) x where x->>'id'=v::text;
 assert j->'lineas'->0->>'medida'='ud' and (j->'lineas'->0->>'sugerida')::numeric=3, 'se cuenta por manojos y sale puesto: '||j::text;
 -- Con el papel ya hecho se corrige en el mismo número.
 update pedidos_wa_lineas set precio=case orden when 1 then 2 else 1 end, iva=4 where pedido_id=v;
 r:=pedidos_wa_nave_guardar(v,pg_temp.lu(v,'[3,5]'),0); num:=r->>'numero';
 assert (r->>'base')::numeric=11, r::text;
 l:=pedidos_wa_nave_linea(k,'Cebolla y','kg');
 update pedidos_wa_lineas set precio=4, iva=4 where id=l;
 r:=pedidos_wa_nave_guardar(v,pg_temp.lu(v,'[1.5,5]'),1);
 assert r->>'numero'=num and (r->>'base')::numeric=11 and (select count(*) from facturacion_documentos where pedido_wa_id=v)=1, 'mismo papel: '||r::text;
 perform set_config('test.uid','00000000-0000-0000-0000-0000000000ff',false);
 assert pg_temp.erru(format('select pedidos_wa_nave_linea(%L,''Cebolla y'',''manojo'')',l)) like '%sin permiso%', 'ajeno';
end $$;
reset test.uid;
do $$ begin assert not has_function_privilege('anon','public.pedidos_wa_nave_linea(uuid,text,text)','execute') and has_function_privilege('authenticated','public.pedidos_wa_nave_linea(uuid,text,text)','execute'); end $$;
select 'unidad ok';
