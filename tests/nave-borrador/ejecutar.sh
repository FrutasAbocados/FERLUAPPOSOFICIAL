#!/bin/bash
# Uso: PGHOST=… PGPORT=… PGUSER=postgres tests/nave-borrador/ejecutar.sh  (Postgres local vacío, nunca producción)
set -euo pipefail
cd "$(dirname "$0")/../.."
db="nave_test_$$"
createdb -T template0 -E UTF8 --lc-collate=en_US.UTF-8 --lc-ctype=en_US.UTF-8 "$db"; trap 'dropdb "$db"; dropdb --if-exists "${db}_sin"; rm -f "$firma".*' EXIT; firma="${TMPDIR:-/tmp}/firma_$$"
p() { psql -d "$db" -v ON_ERROR_STOP=1 -qAt "$@"; }
p -f tests/nave-borrador/esquema.sql
# La huella ya está en producción desde septiembre: se carga solo esa función.
sed -n '/^create or replace function public.facturacion_verifactu_hash_alta/,/^\$\$;/p' supabase/migrations/20260914175351_*.sql | p
for v in 20260908190628 20260909183702 20260910133534 20260910200457 20260912075946 20260912201000 20260920120000 20260920140000 20260920160000 20260922090000 20260922100000 20261128090000 20261128120000 20261128140000 20261201090000 20261201110000 20261201130000 20261201150000 20261224090000 20261224100000 20261224110000 20261224130000 20261224140000 20261224150000 20261224160000 20261224170000 20261224180000 20261224190000 20261224200000 20261224210000 20261224220000 20261224230000 20261224240000 20261228010000 20261228020000 20261229100000 20261229200000 20261230100000 20261230120000 20261231090000 20261231100000 20261231120000 20261231130000 20261231140000 20261231150000 20261231160000 20261231170000 20261231190000 20261231200000 20261231210000 20270101010331 20270101010915 20270101011849 20270101012728 20270101012942 20270101013124 20270101014716 20270101014857 20270101090836 20270101091236 20270101094603 20270101094722 20261113153000 20270101095822 20270101100105 20270101100331 20270101102042 20270101123411 20270102003000; do
  sed '/owner to postgres;$/d' supabase/migrations/${v}_*.sql | p  # ese rol solo existe en Supabase
done
p -f tests/nave-borrador/recorrido.sql
p -f tests/nave-borrador/emision.sql
p -f tests/nave-borrador/repartidor.sql
p -f tests/nave-borrador/hoja.sql
p -f tests/nave-borrador/ruta.sql
p -f tests/nave-borrador/compra.sql
p -f tests/nave-borrador/cierre.sql
p -f tests/nave-borrador/cobro-anterior.sql
p -f tests/nave-borrador/rectificar.sql
p -f tests/nave-borrador/gestoria.sql
p -f tests/nave-borrador/compras-propias.sql
p -f tests/nave-borrador/anadir.sql
p -f tests/nave-borrador/pesar.sql
p -f tests/nave-borrador/corregir.sql
p -f tests/nave-borrador/raro.sql
p -f tests/nave-borrador/precio-manual.sql
p -f tests/nave-borrador/devolucion.sql
p -f tests/nave-borrador/equipo.sql
p -f tests/nave-borrador/unidad.sql
p -f tests/nave-borrador/cerrado.sql
p -f tests/nave-borrador/entero.sql
p -f tests/nave-borrador/precio-cero.sql
p -f tests/nave-borrador/precio-flojo.sql
p -f tests/nave-borrador/nace-pendiente.sql
p -f tests/nave-borrador/registro.sql
p -f tests/nave-borrador/paquete-mes.sql
# La modalidad sin envío, en una copia aparte y con la firma de verdad (certificado inventado al momento).
openssl req -x509 -newkey rsa:2048 -nodes -days 700 -keyout "$firma.key" -out "$firma.pem" -subj '/C=ES/O=PRUEBA SL/CN=PRUEBA INVENTADA' 2>/dev/null
createdb -T "$db" "${db}_sin"
psql -d "${db}_sin" -v ON_ERROR_STOP=1 -v programa="$(command -v node) $PWD/tests/nave-borrador/firmar.mjs $firma" -qAt -f tests/nave-borrador/verifactu-sin-envio.sql
p -f tests/nave-borrador/verifactu.sql
p -f tests/nave-borrador/verifactu-envio.sql
p -f tests/nave-borrador/precio.sql
p < <(sed '/owner to postgres;$/d' supabase/migrations/20270101210000_*.sql)
p -f tests/nave-borrador/borrar.sql
# precio.sql deja el resolver real sin el interruptor del lote; la migración cambia el de producción, que lo lleva.
p <<'SQL'
do $$ declare d text := pg_get_functiondef('public.pedidos_wa_resolver_completo_interno(uuid)'::regprocedure); begin
 drop function public.pedidos_wa_resolver_completo_interno(uuid);
 execute replace(d, '(p_pedido_id uuid)', '(p_pedido_id uuid, p_lote boolean default true)'); end $$;
SQL
p < <(sed '/owner to postgres;$/d' supabase/migrations/20270101230000_*.sql)
p -f tests/nave-borrador/abuelo.sql
p < <(sed '/owner to postgres;$/d' supabase/migrations/20270102000000_*.sql)
p -f tests/nave-borrador/camara.sql
p < <(sed '/owner to postgres;$/d' supabase/migrations/20270102013000_*.sql)
p -f tests/nave-borrador/aprender.sql
