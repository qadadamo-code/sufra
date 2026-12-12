#!/usr/bin/env bash
# 0111_market on a throwaway local Postgres: stubs + all migrations + market_test.sql (own fixture)
#   su postgres -c "bash supabase/tests/market_run.sh"
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_market_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
export PGOPTIONS="-c client_min_messages=warning"
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/tests/market_test.sql
echo "market: ok"
