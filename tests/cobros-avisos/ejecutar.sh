#!/bin/bash
# Uso: PGHOST=… PGUSER=… tests/cobros-avisos/ejecutar.sh  (Postgres local, nunca producción)
set -euo pipefail
cd "$(dirname "$0")/../.."
db="cobros_avisos_$$"
createdb -T template0 -E UTF8 "$db"; trap 'dropdb "$db"' EXIT
p() { psql -d "$db" -v ON_ERROR_STOP=1 -qAt "$@"; }
p -f tests/cobros-avisos/esquema.sql
# Funciones reales del repo, no copias.
for f in repartos_linea_contact_key cobros_insertar_factura_venta cobros_cliente_enlazar; do
  sed -n "/^create or replace function public.$f(/,/^\\\$\\\$;/p" supabase/migrations/20261111183032_*.sql | p
done
sed '/^NOTIFY/Id' supabase/migrations/20261127124500_*.sql | p
p -f supabase/migrations/20261230190000_*.sql
p -f supabase/migrations/20261230190000_*.sql   # se puede repetir
p -f tests/cobros-avisos/avisos.sql
