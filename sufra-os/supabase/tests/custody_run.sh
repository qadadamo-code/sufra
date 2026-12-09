#!/usr/bin/env bash
# 0108_cc_docs on a throwaway local Postgres: stubs + all migrations + custody_test.sql (own fixture)
#   su postgres -c "bash supabase/tests/custody_run.sh"
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_custody_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/tests/custody_test.sql
echo "custody: ok"
