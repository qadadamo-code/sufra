-- Sufra OS — المكتب الخلفي (back office), 2026-12-12. Spec: docs/spec/back-office.md.
--   bo_settings         the settings centre: one value per (key, scope, scope_id); members read, management writes
--   bo_drawer_sessions  cash drawers per device and cashier; the blind count goes through bo_submit_count, which is the
--                       only writer of `expected` / `diff`, so a cashier never reads the expected cash before counting
--   bo_cash_moves       float, drops, pay-ins / pay-outs (with reason and approver), refunds of a drawer
--   bo_temp_readings    the storage temperature log per warehouse zone
--   bo_approval_rules   the approvals engine thresholds (action, min amount, chain, expiry, optional branch)
--   bo_periods          month close: open → soft_closed → locked; only the owner unlocks (trigger)
--   bo_docs             every other back-office record, one row per document, `kind` says what `data` holds
--                       (journals, budget, safe moves, deposits, petty cash, custody, stores, recipes, printers, routes,
--                       print jobs, templates, the saved permission matrix, imports, backups) — see the section at the end
-- New tables only: no existing row changes. RLS by restaurant_id (the org) and branch via public.in_branch.

create table if not exists public.bo_settings (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  key           text not null check (key ~ '^[a-z]+\.[A-Za-z0-9]+$'),
  scope         text not null check (scope in ('org', 'branch', 'role', 'user', 'device')),
  scope_id      text not null,
  value         jsonb not null,
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, key, scope, scope_id)
);

create table if not exists public.bo_drawer_sessions (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  device_id     text not null,
  member_id     uuid not null,
  state         text not null default 'open' check (state in ('open', 'counting', 'counted', 'reconciled')),
  float_amount  bigint not null default 0 check (float_amount >= 0),
  counted       jsonb,
  counted_total bigint,
  expected      bigint,
  diff          bigint,
  voids         int not null default 0,
  opened_at     timestamptz not null default now(),
  closed_at     timestamptz,
  updated_at    timestamptz not null default now()
);
create index if not exists bo_drawer_sessions_open on public.bo_drawer_sessions (restaurant_id, branch_id, state);
create unique index if not exists bo_drawer_one_open on public.bo_drawer_sessions (restaurant_id, device_id) where state in ('open', 'counting');

create table if not exists public.bo_cash_moves (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  session_id    uuid not null references public.bo_drawer_sessions (id) on delete cascade,
  kind          text not null check (kind in ('sale', 'refund', 'drop', 'pay_in', 'pay_out', 'tip_out')),
  amount        bigint not null check (amount > 0),
  reason        text,
  member_id     uuid not null,
  approved_by   uuid,
  at            timestamptz not null default now(),
  check (kind not in ('pay_in', 'pay_out') or reason is not null),
  check (approved_by is null or approved_by <> member_id)
);
create index if not exists bo_cash_moves_session on public.bo_cash_moves (session_id);

create table if not exists public.bo_temp_readings (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete cascade,
  warehouse_id  text not null,
  zone          text not null check (zone in ('dry', 'chilled', 'frozen', 'ambient')),
  celsius       numeric(5, 2) not null check (celsius between -60 and 80),
  member_id     uuid,
  at            timestamptz not null default now()
);
create index if not exists bo_temp_zone on public.bo_temp_readings (restaurant_id, warehouse_id, zone, at desc);

create table if not exists public.bo_approval_rules (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete cascade,
  action        text not null,
  min_amount    bigint not null default 0 check (min_amount >= 0),
  chain         public.app_role[] not null check (cardinality(chain) between 1 and 4),
  expires_min   int not null default 15 check (expires_min between 1 and 10080)
);

create table if not exists public.bo_periods (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete cascade,
  month         text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  state         text not null default 'open' check (state in ('open', 'soft_closed', 'locked')),
  locked_by     uuid,
  locked_at     timestamptz
);
create unique index if not exists bo_periods_one on public.bo_periods (restaurant_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), month);

-- ─── RLS ───
alter table public.bo_settings enable row level security;
alter table public.bo_drawer_sessions enable row level security;
alter table public.bo_cash_moves enable row level security;
alter table public.bo_temp_readings enable row level security;
alter table public.bo_approval_rules enable row level security;
alter table public.bo_periods enable row level security;
-- Supabase's default privileges grant everything to anon/authenticated: start from nothing, then grant what is meant
revoke all on public.bo_settings, public.bo_drawer_sessions, public.bo_cash_moves, public.bo_temp_readings, public.bo_approval_rules, public.bo_periods from anon, authenticated;
grant select, insert, update, delete on public.bo_settings, public.bo_temp_readings, public.bo_approval_rules, public.bo_periods to authenticated;
grant select, insert on public.bo_drawer_sessions, public.bo_cash_moves to authenticated;
-- the count columns are written by bo_submit_count only; management closes / reconciles the state
grant update (state, closed_at, voids, updated_at) on public.bo_drawer_sessions to authenticated;

drop policy if exists bo_settings_read on public.bo_settings;
drop policy if exists bo_settings_write on public.bo_settings;
create policy bo_settings_read on public.bo_settings for select to authenticated using (public.is_member(restaurant_id));
create policy bo_settings_write on public.bo_settings for all to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,manager}'))
  with check (public.has_role(restaurant_id, '{owner,admin,manager}'));

drop policy if exists bo_drawer_read on public.bo_drawer_sessions;
drop policy if exists bo_drawer_open on public.bo_drawer_sessions;
drop policy if exists bo_drawer_update on public.bo_drawer_sessions;
-- a cashier sees their own drawers; management and the accountant see the branch
create policy bo_drawer_read on public.bo_drawer_sessions for select to authenticated using (
  public.in_branch(restaurant_id, branch_id) and (
    public.has_role(restaurant_id, '{owner,admin,manager,accountant}') or member_id in (select public.my_membership_ids(restaurant_id))));
create policy bo_drawer_open on public.bo_drawer_sessions for insert to authenticated with check (
  public.in_branch(restaurant_id, branch_id) and state = 'open' and counted is null and expected is null and diff is null
  and (member_id in (select public.my_membership_ids(restaurant_id)) or public.has_role(restaurant_id, '{owner,admin,manager}')));
create policy bo_drawer_update on public.bo_drawer_sessions for update to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,manager,accountant}') and public.in_branch(restaurant_id, branch_id))
  with check (public.has_role(restaurant_id, '{owner,admin,manager,accountant}'));

drop policy if exists bo_moves_read on public.bo_cash_moves;
drop policy if exists bo_moves_add on public.bo_cash_moves;
create policy bo_moves_read on public.bo_cash_moves for select to authenticated using (
  exists (select 1 from public.bo_drawer_sessions s where s.id = session_id
          and public.in_branch(s.restaurant_id, s.branch_id)
          and (public.has_role(s.restaurant_id, '{owner,admin,manager,accountant}') or s.member_id in (select public.my_membership_ids(s.restaurant_id)))));
create policy bo_moves_add on public.bo_cash_moves for insert to authenticated with check (
  member_id in (select public.my_membership_ids(restaurant_id))
  and exists (select 1 from public.bo_drawer_sessions s where s.id = session_id and s.restaurant_id = bo_cash_moves.restaurant_id and s.state = 'open'
              and (s.member_id = bo_cash_moves.member_id or public.has_role(s.restaurant_id, '{owner,admin,manager}'))));

drop policy if exists bo_temp_read on public.bo_temp_readings;
drop policy if exists bo_temp_add on public.bo_temp_readings;
drop policy if exists bo_temp_fix on public.bo_temp_readings;
create policy bo_temp_read on public.bo_temp_readings for select to authenticated using (public.is_member(restaurant_id));
create policy bo_temp_add on public.bo_temp_readings for insert to authenticated with check (
  public.is_member(restaurant_id) and (branch_id is null or public.in_branch(restaurant_id, branch_id)));
create policy bo_temp_fix on public.bo_temp_readings for delete to authenticated using (public.has_role(restaurant_id, '{owner,admin}'));

drop policy if exists bo_rules_read on public.bo_approval_rules;
drop policy if exists bo_rules_write on public.bo_approval_rules;
create policy bo_rules_read on public.bo_approval_rules for select to authenticated using (public.is_member(restaurant_id));
create policy bo_rules_write on public.bo_approval_rules for all to authenticated
  using (public.has_role(restaurant_id, '{owner,admin}')) with check (public.has_role(restaurant_id, '{owner,admin}'));

drop policy if exists bo_periods_read on public.bo_periods;
drop policy if exists bo_periods_write on public.bo_periods;
create policy bo_periods_read on public.bo_periods for select to authenticated using (public.is_member(restaurant_id));
create policy bo_periods_write on public.bo_periods for all to authenticated
  using (public.has_role(restaurant_id, '{owner,accountant}')) with check (public.has_role(restaurant_id, '{owner,accountant}'));

-- ─── only the owner unlocks a locked month ───
create or replace function public.bo_periods_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.state = 'locked' and new.state <> 'locked' and not public.has_role(old.restaurant_id, '{owner}') then
    raise exception 'period_locked' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' and old.state = 'locked' then
    raise exception 'period_locked' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.bo_periods_guard() from public, anon;
drop trigger if exists bo_periods_guard on public.bo_periods;
create trigger bo_periods_guard before update or delete on public.bo_periods for each row execute function public.bo_periods_guard();

-- ─── the blind count ───
-- Stores the cashier's denominations (piastres → count), works out the expected cash from the float and the moves,
-- and returns {expected, counted, diff}. Callable by the drawer's own cashier or management, once per counting.
create or replace function public.bo_submit_count(p_session uuid, p_counted jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.bo_drawer_sessions;
  v_expected bigint;
  v_counted bigint := 0;
  k text; n bigint;
begin
  select * into s from public.bo_drawer_sessions where id = p_session for update;
  if not found then raise exception 'no_session'; end if;
  if not (s.member_id in (select public.my_membership_ids(s.restaurant_id)) or public.has_role(s.restaurant_id, '{owner,admin,manager}')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if s.state not in ('open', 'counting') then raise exception 'already_counted'; end if;
  for k, n in select key, value::bigint from jsonb_each_text(p_counted) loop
    if k not in ('20000', '10000', '5000', '2000', '1000', '500', '100', '50', '25') or n < 0 then raise exception 'bad_denomination'; end if;
    v_counted := v_counted + k::bigint * n;
  end loop;
  select s.float_amount + coalesce(sum(case when m.kind in ('sale', 'pay_in') then m.amount else -m.amount end), 0)
    into v_expected from public.bo_cash_moves m where m.session_id = s.id;
  update public.bo_drawer_sessions
     set counted = p_counted, counted_total = v_counted, expected = v_expected, diff = v_counted - v_expected,
         state = 'counted', closed_at = now(), updated_at = now()
   where id = s.id;
  return jsonb_build_object('expected', v_expected, 'counted', v_counted, 'diff', v_counted - v_expected);
end $$;
revoke execute on function public.bo_submit_count(uuid, jsonb) from public, anon;
grant execute on function public.bo_submit_count(uuid, jsonb) to authenticated;

-- ─── the sync layer (src/data: LocalAdapter / SupabaseAdapter) ───
-- Every collection row carries created_at / updated_at; the adapters write both.
alter table public.bo_settings        add column if not exists created_at timestamptz not null default now();
alter table public.bo_drawer_sessions add column if not exists created_at timestamptz not null default now();
alter table public.bo_cash_moves      add column if not exists created_at timestamptz not null default now();
alter table public.bo_cash_moves      add column if not exists updated_at timestamptz not null default now();
alter table public.bo_temp_readings   add column if not exists created_at timestamptz not null default now();
alter table public.bo_temp_readings   add column if not exists updated_at timestamptz not null default now();
alter table public.bo_approval_rules  add column if not exists created_at timestamptz not null default now();
alter table public.bo_approval_rules  add column if not exists updated_at timestamptz not null default now();
alter table public.bo_periods         add column if not exists created_at timestamptz not null default now();
alter table public.bo_periods         add column if not exists updated_at timestamptz not null default now();

-- the documents
create table if not exists public.bo_docs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete cascade,
  kind          text not null check (kind in (
                  'journal', 'budget', 'safe_move', 'deposit', 'petty', 'people', 'custody', 'account', 'supplier', 'import', 'backup',
                  'branch', 'warehouse', 'item', 'recipe', 'batch', 'stock_move', 'po', 'transfer',
                  'printer', 'route', 'print_job', 'template',
                  'matrix')),
  code          text not null default '',
  status        text not null default 'active',
  date          date,
  amount        bigint not null default 0,
  data          jsonb not null default '{}',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists bo_docs_kind on public.bo_docs (restaurant_id, kind, status);
create index if not exists bo_docs_branch on public.bo_docs (restaurant_id, branch_id, kind);
create unique index if not exists bo_docs_code on public.bo_docs (restaurant_id, kind, code) where code <> '';

do $$ declare t text; begin
  foreach t in array array['bo_docs', 'bo_settings', 'bo_drawer_sessions', 'bo_cash_moves', 'bo_temp_readings', 'bo_approval_rules', 'bo_periods'] loop
    execute format('drop trigger if exists %I_updated on public.%I', t, t);
    execute format('create trigger %I_updated before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

alter table public.bo_docs enable row level security;
revoke all on public.bo_docs from anon, authenticated;
grant select, insert, update, delete on public.bo_docs to authenticated;

-- who reads / writes which kind: the books, cash, custody and people are for management and the accountant; stores,
-- recipes and printing are readable by every member of the branch; the saved permission matrix is the owner's.
create or replace function public.bo_docs_can(rid uuid, bid uuid, k text, w boolean) returns boolean
language sql stable set search_path = '' as $$
  select (bid is null or public.in_branch(rid, bid)) and case
    when k = 'matrix' then case when w then public.has_role(rid, '{owner}') else public.has_role(rid, '{owner,admin}') end
    when k in ('branch', 'warehouse', 'item', 'recipe', 'batch', 'stock_move', 'po', 'transfer') then
      case when w then public.has_role(rid, '{owner,admin,manager,accountant,chef}') else public.is_member(rid) end
    when k in ('printer', 'route', 'print_job', 'template') then
      case when w then public.has_role(rid, '{owner,admin,manager}') else public.is_member(rid) end
    else public.has_role(rid, '{owner,admin,manager,accountant}')
  end;
$$;
revoke execute on function public.bo_docs_can(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.bo_docs_can(uuid, uuid, text, boolean) to authenticated;

drop policy if exists bo_docs_read on public.bo_docs;
drop policy if exists bo_docs_add on public.bo_docs;
drop policy if exists bo_docs_edit on public.bo_docs;
drop policy if exists bo_docs_drop on public.bo_docs;
create policy bo_docs_read on public.bo_docs for select to authenticated using (public.bo_docs_can(restaurant_id, branch_id, kind, false));
create policy bo_docs_add on public.bo_docs for insert to authenticated with check (public.bo_docs_can(restaurant_id, branch_id, kind, true));
create policy bo_docs_edit on public.bo_docs for update to authenticated
  using (public.bo_docs_can(restaurant_id, branch_id, kind, true)) with check (public.bo_docs_can(restaurant_id, branch_id, kind, true));
create policy bo_docs_drop on public.bo_docs for delete to authenticated using (public.bo_docs_can(restaurant_id, branch_id, kind, true));

-- live updates on every device (the adapters subscribe per table, filtered by restaurant_id)
do $$ declare t text; begin
  foreach t in array array['bo_docs', 'bo_settings', 'bo_drawer_sessions', 'bo_cash_moves', 'bo_temp_readings', 'bo_approval_rules', 'bo_periods'] loop
    execute format('alter table public.%I replica identity full', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

-- keep the new tables in the history journal (السجل والاسترجاع)
select public.track_changes();
