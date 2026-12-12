#!/usr/bin/env bash
# 0114_branch_docs on a throwaway local Postgres: stubs + all migrations + branch_docs_test.sql (own fixture, no seed)
#   PGUSER=postgres supabase/tests/branch_docs_run.sh   → BRANCH_DOCS_DB_TESTS_PASSED
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_branchdocs_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
export PGOPTIONS="-c client_min_messages=warning"
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/tests/branch_docs_test.sql
