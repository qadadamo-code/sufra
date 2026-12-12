#!/usr/bin/env bash
# Security controls (0120_security_core + 0121_audit_chain) on a throwaway local Postgres:
# stubs + all migrations + seed + security_test.sql.  Usage: PGHOST=… PGUSER=postgres supabase/tests/security.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="sufra_sec_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
q() { psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do q -f "$f"; done
q -f supabase/seed.sql
q -At -f supabase/tests/security_test.sql
echo "security: ok"
