#!/usr/bin/env bash
# Guest experience DB checks on a throwaway database. Usage: PGHOST=… PGPORT=… PGUSER=postgres supabase/tests/guest_run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_guest_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"; done
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/seed.sql
psql -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/guest_experience_test.sql
psql -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/guest_deposits_test.sql
psql -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/menu_studio_test.sql
