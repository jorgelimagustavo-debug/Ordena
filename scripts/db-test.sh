#!/usr/bin/env bash
# Sobe um Postgres 16 local efêmero, aplica o shim do Supabase, todas as
# migrations e executa os testes SQL. Sai com código != 0 em qualquer falha.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
PGDIR=/var/tmp/ordena-pg
export PGHOST=/var/tmp/ordena-sock PGPORT=54329 PGUSER=postgres PGDATABASE=ordena_test
mkdir -p "$PGHOST"; chmod 777 "$PGHOST"
if [ ! -d "$PGDIR" ]; then
  mkdir -p "$PGDIR"; chown postgres "$PGDIR"
  su postgres -c "$BIN/initdb -D $PGDIR -U postgres -A trust" >/dev/null
fi
su postgres -c "$BIN/pg_ctl -D $PGDIR status" >/dev/null 2>&1 || \
  su postgres -c "$BIN/pg_ctl -D $PGDIR -o '-p $PGPORT -k $PGHOST' -l $PGDIR/log start -w" >/dev/null
psql -q -d postgres -c "drop database if exists ordena_test" -c "create database ordena_test" 2>/dev/null
run() { psql -q -t -v ON_ERROR_STOP=1 -f "$1" > /tmp/ordena-psql.out 2>&1 || { cat /tmp/ordena-psql.out; echo "FALHOU: $1"; exit 1; }; }
run "$ROOT/supabase/tests/00_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do echo "migration $(basename "$f")"; run "$f"; done
for f in "$ROOT"/supabase/tests/[1-9]*.sql; do
  echo "test $(basename "$f")"; run "$f"
  grep -E "^\s*[0-9]+\s*$" /tmp/ordena-psql.out | tail -1 | sed 's/^ */  asserções aprovadas: /'
done
echo "ALL OK"
