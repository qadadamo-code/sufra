#!/usr/bin/env bash
# Loyalty & Growth DB checks on a throwaway database. Usage: PGHOST=… PGPORT=… PGUSER=postgres supabase/tests/loyalty_growth_run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_lg_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"; done
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/seed.sql
psql -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/loyalty_growth_test.sql
