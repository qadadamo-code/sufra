-- Read-only diagnostic (Saqr 2026-12-08 13:21): an approval given on the manager's phone showed «محدش رد» on the cashier,
-- and the owner's PIN was refused on the cashier. Changes nothing. Logs times, statuses and roles only (no names, no PIN data).
do $$
declare r record;
begin
  for r in select s.status, s.created_at, s.updated_at, s.data->>'ringSec' ring, s.data->>'ringFrom' ringfrom, s.data->>'decidedAt' decided,
                  s.data->'action'->>'kind' act, s.data->>'escalated' esc, s.data->'approvedBy'->>'role' apprrole, jsonb_array_length(coalesce(s.data->'to','[]')) nto
           from public.staff_requests s where s.kind = 'approval' and s.created_at > now() - interval '6 hours' order by s.created_at loop
    raise notice 'APPR st=% at=% upd=% ring=% from=% decided=% act=% esc=% by=% nto=%', r.status, r.created_at, r.updated_at, r.ring, r.ringfrom, r.decided, r.act, r.esc, r.apprrole, r.nto;
  end loop;
  for r in select a.action, a.created_at, m.role from public.audit_log a left join public.memberships m on m.id = a.actor_id
           where a.action like 'approval.%' and a.created_at > now() - interval '6 hours' order by a.created_at loop
    raise notice 'AUD % at=% role=%', r.action, r.created_at, r.role;
  end loop;
  for r in select fails, locked_until from public.pin_guard loop raise notice 'GUARD fails=% locked=%', r.fails, r.locked_until; end loop;
  for r in select role, coalesce(pin_failed_count,0) f, pin_locked_until > now() lk, last_seen_at from public.memberships where role = 'owner' loop
    raise notice 'OWNER fails=% locked=% seen=%', r.f, r.lk, r.last_seen_at;
  end loop;
  for r in select m.role, count(*) n, max(p.updated_at) last from public.staff_push p left join public.memberships m on m.id = p.member_id
           where p.kind = 'radio' group by 1 loop
    raise notice 'PUSH role=% subs=% last=%', r.role, r.n, r.last;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
