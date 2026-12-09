-- Westeros OS — أجهزة الكاشير والكول سنتر (Saqr 2026-12-04).
--   staff_requests kind 'device': جهاز طلب يتسجل (اسم، فرع، نوع: كاشير رئيسي / مساعد إدخال طلبات / كول سنتر).
--                  الجهاز بيبعت الطلب (pending) والمدير بيوافق (active) أو يوقفه (off) أو يمسحه.
--   orders.device  اسم الجهاز اللي الطلب اتسجل عليه (للتقرير).
-- A wider check, a new column and recreated policies only: no existing row changes.

alter table public.orders add column if not exists device text;

do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.staff_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.staff_requests drop constraint %I', c);
  end loop;
end $$;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('profile', 'request', 'approval', 'device'));

drop policy if exists staff_requests_insert on public.staff_requests;
drop policy if exists staff_requests_update on public.staff_requests;
create policy staff_requests_insert on public.staff_requests for insert to authenticated with check (
  (kind in ('request', 'approval') and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
);
create policy staff_requests_update on public.staff_requests for update to authenticated using (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
) with check (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
);
