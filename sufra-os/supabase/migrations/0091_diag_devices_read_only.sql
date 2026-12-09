-- Read-only diagnostic (Saqr 2026-12-06): recent device registrations. Changes nothing.
do $$
declare r record;
begin
  for r in select s.id, s.status, s.created_at, s.updated_at, s.data->>'name' as name, s.data->>'deviceKind' as kind, s.data->>'askedBy' as asked, s.data->>'approvedBy' as approved,
                  (select m.role::text || ' ' || m.name from public.memberships m where (m.id = s.created_by or m.user_id = s.created_by) and m.restaurant_id = s.restaurant_id limit 1) as role
           from public.staff_requests s where s.kind = 'device' order by s.updated_at desc limit 25 loop
    raise notice 'DEV % | % | % | % | asked=% approved=% role=% | c=% u=%', left(r.id::text, 8), r.status, r.kind, r.name, r.asked, r.approved, r.role, r.created_at, r.updated_at;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
