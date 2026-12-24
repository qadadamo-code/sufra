-- 0173 — one order per checkout attempt (QA SUF-03). The guest page sends a random key per attempt; a double tap,
-- a retry after a dropped connection or a reload re-sends the SAME key and gets the SAME order back instead of a
-- second one. Concurrent calls with one key serialise on the primary key; the second returns the first's order.
--   anon RPC guest_place_order_v3(p_key, …same as v2…)

create table if not exists public.guest_order_keys (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  key           text not null check (key ~ '^[A-Za-z0-9_-]{16,64}$'),
  result        jsonb,
  created_at    timestamptz not null default now(),
  primary key (restaurant_id, key)
);
alter table public.guest_order_keys enable row level security;
revoke all on public.guest_order_keys from anon, authenticated;

create or replace function public.guest_place_order_v3(
  p_key text, p_slug text, p_table_code text, p_mode text, p_lines jsonb, p_customer jsonb default null, p_note text default '',
  p_delivery jsonb default null, p_pickup_at timestamptz default null, p_payment text default 'cash')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare rid uuid; prior jsonb; res jsonb; fresh boolean;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{16,64}$' then raise exception 'bad_key'; end if;
  select r.id into rid from public.restaurants r where r.slug = p_slug and r.active;
  if rid is null then raise exception 'not_found'; end if;
  insert into public.guest_order_keys (restaurant_id, key) values (rid, p_key) on conflict do nothing returning true into fresh;
  if fresh is null then
    -- the same attempt again: hand back its order (the row is committed: the conflicting insert waited for it)
    select k.result into prior from public.guest_order_keys k where k.restaurant_id = rid and k.key = p_key;
    if prior is null then raise exception 'in_progress'; end if;
    return prior;
  end if;
  res := public.guest_place_order_v2(p_slug, p_table_code, p_mode, p_lines, p_customer, p_note, p_delivery, p_pickup_at, p_payment);
  update public.guest_order_keys set result = res where restaurant_id = rid and key = p_key;
  if random() < 0.01 then delete from public.guest_order_keys where created_at < now() - interval '2 days'; end if;
  return res;
end $$;

revoke all on function public.guest_place_order_v3(text, text, text, text, jsonb, jsonb, text, jsonb, timestamptz, text) from public;
grant execute on function public.guest_place_order_v3(text, text, text, text, jsonb, jsonb, text, jsonb, timestamptz, text) to anon, authenticated;

do $$ begin
  if to_regclass('sufra_security.rpc_exposure') is not null then
    insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
      ('guest_place_order_v3', true, true, 'guest order with a per-attempt idempotency key (0173, QA SUF-03)')
    on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;
    perform sufra_security.lockdown();
  end if;
end $$;
