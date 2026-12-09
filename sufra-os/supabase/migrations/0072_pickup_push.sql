-- Westeros OS — تنبيه الزبون والموبايل مقفول (Saqr 2026-11-29): Web Push for the customer page of a self-service order.
--   push_keys    the restaurant's VAPID key pair, made by the first staff device that needs it (never leaves staff devices / the DB)
--   pickup_push  a customer's push subscription for one order; ready_at is set by a trigger when the order is ready,
--                and one staff device claims it (notified_at) and sends the push through /api/push-relay
-- New tables, functions and one trigger only: no existing row changes.

create table if not exists public.push_keys (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  public_key    text not null,
  private_jwk   jsonb not null,
  created_at    timestamptz not null default now()
);
alter table public.push_keys enable row level security;
revoke all on public.push_keys from anon;
grant select, insert on public.push_keys to authenticated;
drop policy if exists push_keys_select on public.push_keys;
drop policy if exists push_keys_insert on public.push_keys;
create policy push_keys_select on public.push_keys for select to authenticated using (public.is_member(restaurant_id));
create policy push_keys_insert on public.push_keys for insert to authenticated with check (public.is_member(restaurant_id));

create table if not exists public.pickup_push (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid,
  order_id      uuid not null references public.orders (id) on delete cascade,
  endpoint      text not null,
  sub           jsonb not null,
  ready_at      timestamptz,
  notified_at   timestamptz,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (order_id, endpoint)
);
create index if not exists pickup_push_wait on public.pickup_push (restaurant_id, notified_at, ready_at);
drop trigger if exists pickup_push_updated on public.pickup_push;
create trigger pickup_push_updated before update on public.pickup_push for each row execute function public.set_updated_at();
alter table public.pickup_push enable row level security;
revoke all on public.pickup_push from anon;
grant select, update on public.pickup_push to authenticated;
drop policy if exists pickup_push_select on public.pickup_push;
drop policy if exists pickup_push_update on public.pickup_push;
create policy pickup_push_select on public.pickup_push for select to authenticated using (public.is_member(restaurant_id));
create policy pickup_push_update on public.pickup_push for update to authenticated using (public.is_member(restaurant_id)) with check (public.is_member(restaurant_id));
alter table public.pickup_push replica identity full;
do $$ begin
  begin
    alter publication supabase_realtime add table public.pickup_push;
  exception when duplicate_object then null; when undefined_object then null;
  end;
end $$;

-- the customer page saves its subscription (anyone holding the order link, like guest_pickup)
create or replace function public.guest_pickup_subscribe(p_order_id uuid, p_sub jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare o orders; ep text;
begin
  select * into o from orders where id = p_order_id;
  if not found or o.status = 'void' then return false; end if;
  ep := p_sub ->> 'endpoint';
  if ep is null or ep !~ '^https://' or length(ep) > 1000 or p_sub -> 'keys' ->> 'p256dh' is null or p_sub -> 'keys' ->> 'auth' is null then return false; end if;
  insert into pickup_push (restaurant_id, branch_id, order_id, endpoint, sub)
  values (o.restaurant_id, o.branch_id, o.id, ep, jsonb_build_object('endpoint', ep, 'keys', p_sub -> 'keys'))
  on conflict (order_id, endpoint) do update set sub = excluded.sub, notified_at = null, error = null;
  -- already ready when it subscribed: call now
  if not exists (select 1 from order_items where order_id = o.id and status in ('new', 'sent', 'preparing'))
     and exists (select 1 from order_items where order_id = o.id and status in ('ready', 'served')) then
    update pickup_push set ready_at = coalesce(ready_at, now()) where order_id = o.id and endpoint = ep and notified_at is null;
  end if;
  return true;
end $$;

-- the public key for the customer page
create or replace function public.guest_push_key(p_order_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select k.public_key from orders o join push_keys k on k.restaurant_id = o.restaurant_id where o.id = p_order_id
$$;

grant execute on function public.guest_pickup_subscribe(uuid, jsonb), public.guest_push_key(uuid) to anon, authenticated;

-- when an order with a waiting subscription turns ready (every live line ready or handed over), mark it for the push
create or replace function public.pickup_push_mark_ready()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('ready', 'served') and exists (select 1 from pickup_push where order_id = new.order_id and ready_at is null)
     and not exists (select 1 from order_items where order_id = new.order_id and status in ('new', 'sent', 'preparing')) then
    update pickup_push set ready_at = now() where order_id = new.order_id and ready_at is null;
  end if;
  return null;
end $$;
drop trigger if exists order_items_pickup_push on public.order_items;
create trigger order_items_pickup_push after update of status on public.order_items for each row
  when (new.status is distinct from old.status) execute function public.pickup_push_mark_ready();
