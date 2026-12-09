-- Proposal (NOT applied by sufra-os migrations yet): device tokens of the phone apps for native push.
-- Copy into sufra-os/supabase/migrations/ with the next free number when the push relay (README → Push) is built.
-- The web push rows stay in staff_push; native tokens live here so notifyStaff() never feeds an FCM token to buildPush().
create table if not exists native_push (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  member_id uuid references memberships(id) on delete cascade,
  -- the screens this phone rings for: waiter / service / host / radio / approvals
  kinds text[] not null default '{}',
  platform text not null check (platform in ('android', 'ios')),
  -- FCM registration token (Android) or APNs device token (iOS)
  token text not null,
  app_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (token)
);
alter table native_push enable row level security;
-- a member registers and removes their own device; the relay reads with the service role
create policy native_push_own on native_push
  for all using (member_id in (select id from memberships where user_id = auth.uid()))
  with check (member_id in (select id from memberships where user_id = auth.uid()));
