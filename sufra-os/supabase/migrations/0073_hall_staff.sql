-- Westeros OS — نظام الصالة، الويتر والهوست والخدمات (Saqr 2026-11-29).
--   hall_calls      نداءات الصالة: الباس بينادي الويتر لطلب جاهز (kind waiter)، والويتر بينادي الخدمات لترابيزة أو مرفق (kind service)
--   staff_task_log  مهام الموظفين الدورية: كل «تم» بوقته واللي عمله، للتقرير اليومي
--   staff_push      إشعارات الموبايل للموظفين (ويتر، خدمات، هوست) حتى والموبايل مقفول
-- New tables only: no existing row changes.

create table if not exists public.hall_calls (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid,
  kind          text not null check (kind in ('waiter', 'service')),
  order_id      uuid references public.orders (id) on delete cascade,
  table_id      uuid,
  place         text not null default '' check (length(place) <= 120),
  note          text not null default '' check (length(note) <= 300),
  status        text not null default 'open' check (status in ('open', 'ack', 'done', 'cancelled')),
  created_by    uuid,
  ack_by        uuid,
  ack_at        timestamptz,
  done_by       uuid,
  done_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists hall_calls_open on public.hall_calls (restaurant_id, status, created_at desc);

create table if not exists public.staff_task_log (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid,
  task_id       text not null,
  title         text not null default '',
  place         text not null default '',
  due_at        timestamptz,
  done_by       uuid,
  done_at       timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists staff_task_log_day on public.staff_task_log (restaurant_id, done_at desc);

create table if not exists public.staff_push (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid,
  member_id     uuid,
  kind          text not null check (kind in ('waiter', 'service', 'host')),
  endpoint      text not null,
  sub           jsonb not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (endpoint, kind)
);

do $$
declare t text;
begin
  foreach t in array array['hall_calls', 'staff_task_log', 'staff_push'] loop
    execute format('drop trigger if exists %1$s_updated on public.%1$s', t);
    execute format('create trigger %1$s_updated before update on public.%1$s for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('revoke all on public.%1$s from anon', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated', t);
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using (public.is_member(restaurant_id))', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check (public.is_member(restaurant_id))', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using (public.is_member(restaurant_id)) with check (public.is_member(restaurant_id))', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using (public.is_member(restaurant_id))', t);
    execute format('alter table public.%1$s replica identity full', t);
    begin
      execute format('alter publication supabase_realtime add table public.%1$s', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;
