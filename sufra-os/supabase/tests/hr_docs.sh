#!/usr/bin/env bash
# Applies every migration and the Sufra seed to a throwaway database and runs hr_docs_test.sql.
#   PGHOST=… PGPORT=… PGUSER=postgres supabase/tests/hr_docs.sh   → HR_DOCS_DB_TESTS_PASSED
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_hrdocs_$$"
SEED="$(mktemp)"
createdb "$DB"
trap 'dropdb --if-exists "$DB"; rm -f "$SEED"' EXIT
SUFRA_PASSWORD=test-only npx tsx scripts/gen-bare-seed.ts "$SEED" >/dev/null
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/supabase_stubs.sql
export PGOPTIONS="-c client_min_messages=warning"
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"; done
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$SEED" 2>/dev/null
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/hr_docs_test.sql
