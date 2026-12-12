#!/usr/bin/env bash
# 0118_logistics on a throwaway local Postgres: stubs + all migrations + logistics_test.sql (own fixture)
#   su postgres -c "bash supabase/tests/logistics_run.sh"
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_logistics_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/tests/logistics_test.sql
echo "logistics: ok"
