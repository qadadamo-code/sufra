#!/usr/bin/env bash
# Applies every migration that has not been applied yet, in file order, each in its own transaction, then the
# Sufra tenant seed once. What was applied is recorded in sufra_ops.applied, so re-running changes nothing.
#   SUPABASE_DB_URL=postgresql://... [SEED_FILE=/path/seed.sql] supabase/apply.sh
set -euo pipefail
: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set}"
# This script belongs to the Sufra OS project only. Refuse the other projects of the same account.
case "$SUPABASE_DB_URL" in
  *beltcdliikepguiycjml* | *fxgljuswxeovwimfokml*)
    echo "This connection string points at another project. Nothing was changed." >&2
    exit 1
    ;;
esac
cd "$(dirname "$0")"
run() { psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
run -c "create schema if not exists sufra_ops" \
  -c "create table if not exists sufra_ops.applied (name text primary key, applied_at timestamptz not null default now())" \
  -c "revoke all on schema sufra_ops from public"
applied() { [ "$(run -At -c "select 1 from sufra_ops.applied where name = '$1'")" = "1" ]; }
apply() { # name, file
  if applied "$1"; then
    echo "skip   $1"
  else
    echo "apply  $1"
    run --single-transaction -f "$2" -c "insert into sufra_ops.applied (name) values ('$1')"
  fi
}
for f in migrations/*.sql; do apply "$(basename "$f" .sql)" "$f"; done
if [ -n "${SEED_FILE:-}" ]; then apply "seed-sufra-1" "$SEED_FILE"; fi
# tables added by a later migration join the change journal (0017_history.sql)
# The app is live while this runs, so re-arming the triggers can meet a lock held by a user's request: try again a few times.
journal() { run -c "set lock_timeout = '5s'" -c "do \$\$ begin if to_regprocedure('public.track_changes()') is not null then perform public.track_changes(); end if; end \$\$"; }
for attempt in 1 2 3 4 5; do
  if journal; then break; fi
  if [ "$attempt" = 5 ]; then echo "could not refresh the change journal triggers" >&2; exit 1; fi
  echo "change journal busy, retry $attempt"; sleep 3
done
# security (0120/0121): close definer functions to anonymous callers, fix search_path, and chain new audited tables
run -c "do \$\$ begin if to_regprocedure('sufra_security.lockdown()') is not null then perform sufra_security.lockdown(); end if; if to_regprocedure('sufra_security.attach_chain()') is not null then perform sufra_security.attach_chain(); end if; end \$\$"
echo "database is up to date"
