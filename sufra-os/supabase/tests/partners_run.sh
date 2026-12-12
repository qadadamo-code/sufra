#!/usr/bin/env bash
# 0161_partners on a throwaway local Postgres: stubs + all migrations + partners_test.sql (own fixture, no seed)
#   PGUSER=postgres supabase/tests/partners_run.sh   → PARTNERS_DB_TESTS_PASSED
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_partners_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
export PGOPTIONS="-c client_min_messages=warning"
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
# Supabase Auth keeps the phone of an SMS sign-in on auth.users (the shared stubs do not have these columns)
q -c "alter table auth.users add column if not exists phone text, add column if not exists phone_confirmed_at timestamptz"
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/tests/partners_test.sql
