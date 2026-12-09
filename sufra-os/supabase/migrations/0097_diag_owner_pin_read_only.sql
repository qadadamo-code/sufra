-- Read-only diagnostic (Saqr 2026-12-08): the owner's PIN on the cashier device says "no internet". Changes nothing.
-- Logs only roles and yes/no flags (no names, no PIN data).
do $$
declare r record;
begin
  for r in select role, active, pin_hash is not null has_pin, cardinality(branch_ids) nbr, user_id is not null has_user, coalesce(pin_failed_count,0) fails, pin_locked_until > now() locked
           from public.memberships order by role loop
    raise notice 'MEM role=% active=% pin=% branches=% user=% fails=% locked=%', r.role, r.active, r.has_pin, r.nbr, r.has_user, r.fails, r.locked;
  end loop;
  for r in select fails, locked_until > now() locked from public.pin_guard loop raise notice 'GUARD fails=% locked=%', r.fails, r.locked; end loop;
  for r in select p.proname from pg_proc p where p.proname in ('verify_any_pin','verify_staff_pin','is_member') loop
    raise notice 'FN %', r.proname;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
