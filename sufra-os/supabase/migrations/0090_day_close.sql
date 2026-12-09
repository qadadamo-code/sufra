-- Westeros OS — إقفال اليوم بيوم الشغل (Saqr 2026-12-05).
--   staff_requests kind 'dayclose': سجل إقفال يوم شغل لفرع (اليوم، من، إلى، اللي قفل، تلقائي ولا لأ، التقرير النهائي).
--   فهرس فريد: يوم واحد لكل فرع، عشان الإقفال التلقائي من أكتر من جهاز ما يتكررش.
-- A wider check, a new index and recreated policies only: no existing row changes.

do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.staff_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.staff_requests drop constraint %I', c);
  end loop;
end $$;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('profile', 'request', 'approval', 'device', 'dayclose'));

create unique index if not exists staff_requests_dayclose on public.staff_requests (restaurant_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), (data->>'day')) where kind = 'dayclose';

drop policy if exists staff_requests_insert on public.staff_requests;
drop policy if exists staff_requests_update on public.staff_requests;
create policy staff_requests_insert on public.staff_requests for insert to authenticated with check (
  (kind in ('request', 'approval') and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.is_member(restaurant_id))
);
create policy staff_requests_update on public.staff_requests for update to authenticated using (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.has_role(restaurant_id, '{owner,admin,manager}'))
) with check (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.has_role(restaurant_id, '{owner,admin,manager}'))
);
