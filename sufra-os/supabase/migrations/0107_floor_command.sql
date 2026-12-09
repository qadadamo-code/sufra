-- Sufra OS — floor command center (December 2026).
--   zones          kind (indoor / terrace / rooftop / garden / vip / private / bar), capacity rules, closed for the season
--   dining_tables  seasonal: an outdoor table hidden from the floor while the season switch is off
--   reservations   pager / ticket number for a waiting guest, allergies shown on the table
--   floor_sections waiter sections (a set of tables in a colour)
--   section_shifts which waiter works a section on a day + shift
--   floor_templates saved layouts (weekday / weekend / event) switchable per day
--   table_combos   tables joined for big parties with their real seat count
--   busser_tasks   clearing + resetting a table after the guests left (checklist, timer)
-- New columns are nullable / defaulted and the tables are new: no existing row changes.

alter table public.zones add column if not exists kind text check (kind is null or kind in ('indoor','terrace','rooftop','garden','vip','private','bar'));
alter table public.zones add column if not exists rules jsonb;
alter table public.zones add column if not exists closed boolean not null default false;
alter table public.dining_tables add column if not exists seasonal boolean not null default false;
alter table public.reservations add column if not exists pager text;
alter table public.reservations add column if not exists allergies text;

create table if not exists public.floor_sections (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  name          jsonb not null default '{}',
  color         text not null default '#0d7a6f',
  table_ids     uuid[] not null default '{}',
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists floor_sections_branch on public.floor_sections (restaurant_id, branch_id, sort);

create table if not exists public.section_shifts (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  day           date not null,
  shift         text not null default 'all' check (shift in ('am','pm','all')),
  section_id    uuid not null references public.floor_sections (id) on delete cascade,
  waiter_id     uuid not null references public.memberships (id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists section_shifts_one on public.section_shifts (section_id, day, shift);
create index if not exists section_shifts_day on public.section_shifts (restaurant_id, branch_id, day);

create table if not exists public.floor_templates (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  name          jsonb not null default '{}',
  kind          text not null default 'custom' check (kind in ('weekday','weekend','event','custom')),
  tables        jsonb not null default '[]',
  weekdays      int[] not null default '{}',
  dates         date[] not null default '{}',
  applied_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists floor_templates_branch on public.floor_templates (restaurant_id, branch_id);

create table if not exists public.table_combos (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  name          text not null default '',
  table_ids     uuid[] not null check (cardinality(table_ids) >= 2),
  seats         int not null check (seats > 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists table_combos_branch on public.table_combos (restaurant_id, branch_id);

create table if not exists public.busser_tasks (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  table_id      uuid not null references public.dining_tables (id) on delete cascade,
  status        text not null default 'open' check (status in ('open','doing','done')),
  checklist     jsonb not null default '{}',
  assignee_id   uuid references public.memberships (id) on delete set null,
  started_at    timestamptz,
  done_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists busser_tasks_open on public.busser_tasks (restaurant_id, branch_id, status, created_at desc);

-- updated_at, RLS (layout rows: managers; service rows: floor staff), realtime
do $$
declare
  r record;
begin
  for r in select * from (values
    ('floor_sections',  '{owner,admin,manager}',                    '{owner,admin,manager}'),
    ('section_shifts',  '{owner,admin,manager}',                    '{owner,admin,manager}'),
    ('floor_templates', '{owner,admin,manager}',                    '{owner,admin,manager}'),
    ('table_combos',    '{owner,admin,manager,cashier,waiter}',     '{owner,admin,manager}'),
    ('busser_tasks',    '{owner,admin,manager,cashier,waiter}',     '{owner,admin,manager}')
  ) as t(tbl, wr, del)
  loop
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_updated_at', r.tbl);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', r.tbl || '_updated_at', r.tbl);
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('revoke all on public.%I from anon', r.tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', r.tbl);
    execute format('drop policy if exists %I on public.%I', r.tbl || '_select', r.tbl);
    execute format('drop policy if exists %I on public.%I', r.tbl || '_insert', r.tbl);
    execute format('drop policy if exists %I on public.%I', r.tbl || '_update', r.tbl);
    execute format('drop policy if exists %I on public.%I', r.tbl || '_delete', r.tbl);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_member(restaurant_id) and public.in_branch(restaurant_id, branch_id))', r.tbl || '_select', r.tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_role(restaurant_id, %L) and public.in_branch(restaurant_id, branch_id))', r.tbl || '_insert', r.tbl, r.wr);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_role(restaurant_id, %L)) with check (public.has_role(restaurant_id, %L))', r.tbl || '_update', r.tbl, r.wr, r.wr);
    execute format('create policy %I on public.%I for delete to authenticated using (public.has_role(restaurant_id, %L))', r.tbl || '_delete', r.tbl, r.del);
    execute format('alter table public.%I replica identity full', r.tbl);
    begin
      execute format('alter publication supabase_realtime add table public.%I', r.tbl);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;
