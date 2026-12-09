-- Westeros OS — مبيعات الموظفين على حسابهم (Saqr 2026-12-04).
--   staff_requests   kind 'profile': شروط شراء الموظف من المطعم (الخصم، الفئات، الحد الشهري، وجبة الوردية) من ملف الموظف،
--                عشان الكاشير يقراها من غير ما يشوف ملف الموظف نفسه.
--                kind 'approval': موافقة المدير من جهازه على طلب من الكاشير (خصم، إلغاء، تعديل…).
--                kind 'request': طلب دفع فاتورة على حساب الموظف؛ الموظف بيوافق ويكتب الرقم السري من جهازه.
--   payments.method يقبل 'employee' (على حساب موظف).
-- New table and a wider check only: no existing row changes.

create table if not exists public.staff_requests (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid,
  kind          text not null check (kind in ('profile', 'request', 'approval')),
  member_id     uuid,
  check_id      uuid,
  status        text not null default 'active' check (status in ('active', 'off', 'pending', 'approved', 'declined', 'cancelled', 'used')),
  amount        bigint not null default 0,
  data          jsonb not null default '{}',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists staff_requests_kind on public.staff_requests (restaurant_id, kind, status);
create index if not exists staff_requests_member on public.staff_requests (restaurant_id, member_id, created_at desc);
create unique index if not exists staff_requests_profile on public.staff_requests (restaurant_id, member_id) where kind = 'profile';

drop trigger if exists staff_requests_updated on public.staff_requests;
create trigger staff_requests_updated before update on public.staff_requests for each row execute function public.set_updated_at();
alter table public.staff_requests enable row level security;
revoke all on public.staff_requests from anon;
grant select, insert, update, delete on public.staff_requests to authenticated;
drop policy if exists staff_requests_select on public.staff_requests;
drop policy if exists staff_requests_insert on public.staff_requests;
drop policy if exists staff_requests_update on public.staff_requests;
drop policy if exists staff_requests_delete on public.staff_requests;
create policy staff_requests_select on public.staff_requests for select to authenticated using (public.is_member(restaurant_id));
create policy staff_requests_insert on public.staff_requests for insert to authenticated with check (
  (kind in ('request', 'approval') and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
);
create policy staff_requests_update on public.staff_requests for update to authenticated using (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
) with check (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
);
create policy staff_requests_delete on public.staff_requests for delete to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager}'));
alter table public.staff_requests replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.staff_requests;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- على حساب موظف: payments.method gets 'employee' (the old values stay)
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.payments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%method%' loop
    execute format('alter table public.payments drop constraint %I', c);
  end loop;
end $$;
alter table public.payments add constraint payments_method_check check (method in ('cash', 'card', 'wallet', 'instapay', 'online', 'gift_card', 'employee'));
