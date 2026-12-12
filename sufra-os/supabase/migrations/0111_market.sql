-- Sufra OS — السوق (B2B supplier marketplace), 2026-12-12. Spec: docs/spec/market.md. Types: src/data/marketTypes.ts.
--   market_suppliers        a supplier company (verified by the platform; restaurants browse verified ones)
--   market_supplier_users   supplier staff: owner / sales / warehouse / driver (user_id = their auth user)
--   market_supplier_pins    PIN hashes (bcrypt over the client's salted sha256), no client grant at all
--   market_products         catalogue: packs, tier prices, promos, stock
--   market_price_lists      a supplier's price list for one restaurant (discount, overrides, credit)
--   market_rfqs             a restaurant's request for quotation (visibility nearby / zone / all / invited)
--   market_bids             a supplier's bid on an RFQ (per line, partial, minimums, counter-offer)
--   market_orders           a purchase order: lifecycle placed → … → closed, GRN, invoice, receipts, rating
--   market_disputes         short / quality / price disputes, credit notes
--   market_events           append-only audit of every market action (both sides)
--   market_settings         platform knobs (one row): collection fee, fee VAT, commission overrides, values
--   market_prefs            a restaurant's market settings (one row per restaurant)
--   branch_purchase_rules   per-branch purchasing rules (allowed / preferred suppliers, cut-off, spend limit …)
-- RLS: restaurants by membership (public.is_member / public.has_role); suppliers by market_supplier_users; platform
-- admins see everything. Sealed bids stay hidden from the restaurant until the deadline; suppliers never see other
-- suppliers' bids (only their rank via market_bid_rank). New objects only: no existing row changes.

create table if not exists public.market_suppliers (
  id           uuid primary key default gen_random_uuid(),
  name         jsonb not null default '{}',
  slug         text not null default '',
  categories   jsonb not null default '[]',
  phone        text not null default '',
  email        text not null default '',
  cr_no        text not null default '',
  tax_id       text not null default '',
  status       text not null default 'pending' check (status in ('pending', 'verified', 'suspended', 'rejected')),
  verification jsonb not null default '{}',
  depot        jsonb not null default '{"lat":30.0444,"lng":31.2357}',
  area         text not null default '',
  address      jsonb not null default '{}',
  zone         jsonb not null default '{"areas":[],"radiusKm":0,"governorates":[]}',
  delivery_days jsonb not null default '[]',
  cutoff       text not null default '14:00',
  lead_days    int not null default 0,
  slots        jsonb not null default '[]',
  min_order    bigint not null default 0,
  min_lines    int not null default 1,
  credit       jsonb not null default '{"offered":false,"days":0,"defaultLimit":0}',
  own_fleet    boolean not null default false,
  plan         text not null default 'starter' check (plan in ('starter', 'growth', 'distributor')),
  rating       jsonb not null default '{}',
  perf         jsonb not null default '{}',
  certified    jsonb not null default '[]',
  featured     boolean not null default false,
  bio          jsonb not null default '{}',
  color        text not null default '',
  prefs        jsonb not null default '{}',
  capacity     jsonb not null default '{}',
  zone_pricing jsonb not null default '{}',
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists market_suppliers_status on public.market_suppliers (status);

create table if not exists public.market_supplier_users (
  id          uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.market_suppliers (id) on delete cascade,
  name        text not null default '',
  email       text not null default '',
  phone       text not null default '',
  role        text not null default 'sales' check (role in ('owner', 'sales', 'warehouse', 'driver')),
  active      boolean not null default true,
  pin_hash    text,                 -- write-only: a trigger moves it to market_supplier_pins and clears it
  user_id     uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists market_supplier_users_email on public.market_supplier_users (lower(email));
create index if not exists market_supplier_users_user on public.market_supplier_users (user_id);

create table if not exists public.market_supplier_pins (
  supplier_user_id uuid primary key,
  hash             text not null,
  failed           int not null default 0,
  locked_until     timestamptz,
  updated_at       timestamptz not null default now()
);

create table if not exists public.market_products (
  id          uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.market_suppliers (id) on delete cascade,
  category    text not null,
  key         text not null default '',
  name        jsonb not null default '{}',
  synonyms    jsonb not null default '[]',
  brand       text not null default '',
  grade       text not null default '',
  origin      text not null default '',
  colour      text not null default '',
  photo       text,
  base_unit   text not null default 'g' check (base_unit in ('g', 'ml', 'pc')),
  packs       jsonb not null default '[]',
  stock       numeric not null default 0,
  min_qty     numeric not null default 0,
  vat_bp      int not null default 0,
  certified   boolean not null default false,
  active      boolean not null default true,
  promo       jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists market_products_supplier on public.market_products (supplier_id, active);
create index if not exists market_products_key on public.market_products (key, category);

create table if not exists public.market_price_lists (
  id            uuid primary key default gen_random_uuid(),
  supplier_id   uuid not null references public.market_suppliers (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name          text not null default '',
  discount_bp   int not null default 0,
  overrides     jsonb not null default '[]',
  credit_limit  bigint not null default 0,
  credit_days   int not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists market_price_lists_pair on public.market_price_lists (restaurant_id, supplier_id);

create table if not exists public.market_rfqs (
  id              uuid primary key default gen_random_uuid(),
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  number          int not null default 0,
  title           text not null default '',
  branch_id       text not null default '',
  deliver_to      jsonb not null default '{}',
  point           jsonb not null default '{"lat":30.0444,"lng":31.2357}',
  area            text not null default '',
  restaurant_name text not null default '',
  lines           jsonb not null default '[]',
  needed_from     text not null default '',
  needed_to       text not null default '',
  budget          bigint,
  quality_notes   text not null default '',
  photos          jsonb not null default '[]',
  visibility      text not null default 'zone' check (visibility in ('nearby', 'zone', 'all', 'invited')),
  radius_km       numeric not null default 15,
  invited         jsonb not null default '[]',
  mode            text not null default 'sealed' check (mode in ('sealed', 'open')),
  deadline        timestamptz not null default now() + interval '24 hours',
  status          text not null default 'open' check (status in ('open', 'closed', 'awarded', 'cancelled')),
  round           int not null default 1,
  weights         jsonb not null default '{}',
  allow_split     boolean not null default true,
  award           jsonb,
  created_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists market_rfqs_open on public.market_rfqs (status, deadline);
create index if not exists market_rfqs_restaurant on public.market_rfqs (restaurant_id, created_at desc);

create table if not exists public.market_bids (
  id             uuid primary key default gen_random_uuid(),
  rfq_id         uuid not null references public.market_rfqs (id) on delete cascade,
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  supplier_id    uuid not null references public.market_suppliers (id) on delete cascade,
  round          int not null default 1,
  lines          jsonb not null default '[]',
  min_lines      int not null default 0,
  min_value      bigint not null default 0,
  delivery_hours numeric not null default 24,
  extras         text not null default '',
  valid_until    text not null default '',
  status         text not null default 'submitted' check (status in ('submitted', 'withdrawn', 'won', 'partial', 'lost')),
  submitted_at   timestamptz not null default now(),
  counter        jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (rfq_id, supplier_id, round)
);
create index if not exists market_bids_supplier on public.market_bids (supplier_id, status);

create table if not exists public.market_orders (
  id              uuid primary key default gen_random_uuid(),
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  number          text not null default '',
  supplier_id     uuid not null references public.market_suppliers (id) on delete restrict,
  branch_id       text not null default '',
  restaurant_name text not null default '',
  branch_name     text not null default '',
  point           jsonb not null default '{}',
  source          jsonb not null default '{}',
  lines           jsonb not null default '[]',
  status          text not null default 'placed' check (status in ('placed', 'confirmed', 'partially_confirmed', 'rejected',
                    'cancelled', 'preparing', 'dispatched', 'delivered', 'received', 'invoiced', 'paid', 'closed')),
  "window"        jsonb not null default '{}',
  payment         jsonb not null default '{}',
  delivery_mode   text not null default 'supplier' check (delivery_mode in ('supplier', 'sufra', 'pickup')),
  delivery_ref    text,
  totals          jsonb not null default '{}',
  grn             jsonb,
  invoice         jsonb,
  receipts        jsonb not null default '[]',
  rating          jsonb,
  events          jsonb not null default '[]',
  note            text not null default '',
  approved_by     text,
  approval        jsonb,
  standing        jsonb,
  escrow          jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists market_orders_restaurant on public.market_orders (restaurant_id, status, created_at desc);
create index if not exists market_orders_supplier on public.market_orders (supplier_id, status, created_at desc);

create table if not exists public.market_disputes (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id      uuid not null references public.market_orders (id) on delete cascade,
  supplier_id   uuid not null references public.market_suppliers (id) on delete restrict,
  kind          text not null check (kind in ('missing', 'wrong_qty', 'quality', 'damaged', 'price')),
  lines         jsonb not null default '[]',
  note          text not null default '',
  photos        jsonb not null default '[]',
  status        text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'escalated', 'resolved')),
  return_goods  boolean not null default false,
  credit_note   jsonb,
  resolution    text not null default '',
  events        jsonb not null default '[]',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists market_disputes_order on public.market_disputes (order_id);

create table if not exists public.market_events (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid references public.restaurants (id) on delete cascade,
  supplier_id   uuid references public.market_suppliers (id) on delete cascade,
  entity        text not null,
  entity_id     text not null default '',
  action        text not null,
  side          text not null check (side in ('restaurant', 'supplier', 'platform', 'logistics')),
  actor         text not null default '',
  data          jsonb not null default '{}',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists market_events_entity on public.market_events (entity, entity_id, created_at);

create table if not exists public.market_settings (
  id                   uuid primary key default gen_random_uuid(),
  collection_bp        int not null default 0,
  fee_vat_bp           int not null default 1400,
  featured_weekly      bigint not null default 0,
  default_rfq_hours    int not null default 24,
  commission_overrides jsonb not null default '{}',
  "values"             jsonb not null default '{}',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists market_settings_one on public.market_settings ((true));

create table if not exists public.market_prefs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null unique references public.restaurants (id) on delete cascade,
  "values"      jsonb not null default '{}',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.branch_purchase_rules (
  id                  uuid primary key default gen_random_uuid(),
  restaurant_id       uuid not null references public.restaurants (id) on delete cascade,
  branch_id           text not null,
  point               jsonb not null default '{"lat":30.0444,"lng":31.2357}',
  area                text not null default '',
  allowed             jsonb not null default '{}',
  preferred           jsonb not null default '{}',
  cutoff              text not null default '',
  receive_location_id text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (restaurant_id, branch_id)
);

-- updated_at
do $$ declare t text; begin
  foreach t in array array['market_suppliers', 'market_supplier_users', 'market_products', 'market_price_lists', 'market_rfqs',
    'market_bids', 'market_orders', 'market_disputes', 'market_settings', 'market_prefs', 'branch_purchase_rules'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_updated', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated', t);
  end loop;
end $$;

-- ───────────────────────────── grants ─────────────────────────────
do $$ declare t text; begin
  foreach t in array array['market_suppliers', 'market_supplier_users', 'market_supplier_pins', 'market_products',
    'market_price_lists', 'market_rfqs', 'market_bids', 'market_orders', 'market_disputes', 'market_events', 'market_settings',
    'market_prefs', 'branch_purchase_rules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
  end loop;
end $$;
revoke all on public.market_supplier_pins from authenticated;           -- definer functions only
grant select, insert, update, delete on public.market_suppliers, public.market_supplier_users, public.market_products,
  public.market_price_lists, public.market_rfqs, public.market_bids, public.market_orders, public.market_disputes,
  public.market_settings, public.market_prefs, public.branch_purchase_rules to authenticated;
grant select, insert on public.market_events to authenticated;          -- append-only
revoke update, delete on public.market_events from authenticated;

-- ───────────────────────────── helpers (security definer, search_path = '') ─────────────────────────────
-- the signed-in user's role for a supplier (null = not a member)
create or replace function public.market_supplier_role(p_supplier uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.role from public.market_supplier_users u
   where u.supplier_id = p_supplier and u.user_id = auth.uid() and u.active limit 1;
$$;
create or replace function public.market_supplier_member(p_supplier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.market_supplier_role(p_supplier) is not null;
$$;
-- buyers: anyone in the restaurant who may purchase (purchasing.manage)
create or replace function public.market_buyer(p_restaurant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_role(p_restaurant, array['owner', 'admin', 'manager', 'accountant']::public.app_role[]);
$$;
-- great-circle distance, km
create or replace function public.market_km(a jsonb, b jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select (2 * 6371 * asin(sqrt(
      power(sin(radians(((b ->> 'lat')::float8 - (a ->> 'lat')::float8) / 2)), 2)
    + cos(radians((a ->> 'lat')::float8)) * cos(radians((b ->> 'lat')::float8))
    * power(sin(radians(((b ->> 'lng')::float8 - (a ->> 'lng')::float8) / 2)), 2))))::numeric;
$$;
-- may the signed-in supplier user see this RFQ? (verified supplier, category match, visibility rule)
create or replace function public.market_rfq_visible(p_rfq uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.market_rfqs r
      join public.market_supplier_users u on u.user_id = auth.uid() and u.active
      join public.market_suppliers s on s.id = u.supplier_id and s.status = 'verified'
     where r.id = p_rfq and r.status <> 'cancelled'
       and (exists (select 1 from public.market_bids b where b.rfq_id = r.id and b.supplier_id = s.id)
            or (exists (select 1 from jsonb_array_elements(r.lines) l where s.categories ? (l ->> 'category'))
                and case r.visibility
                      when 'all' then true
                      when 'invited' then r.invited ? s.id::text
                      when 'zone' then (s.zone -> 'areas') ? r.area or r.invited ? s.id::text
                      else public.market_km(s.depot, r.point) <= r.radius_km
                           or r.invited ? s.id::text
                    end)));
$$;
-- the restaurant sees a bid once the RFQ is open-mode, past its deadline, or no longer open (sealed until then)
create or replace function public.market_bid_visible(p_rfq uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.market_rfqs r where r.id = p_rfq and public.is_member(r.restaurant_id)
                   and (r.mode = 'open' or r.status <> 'open' or r.deadline <= now()));
$$;
-- the caller's rank among submitted bids on an RFQ (by total value of its lines), never other bidders' prices
create or replace function public.market_bid_rank(p_rfq uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with t as (
    select b.supplier_id, sum((l ->> 'price')::numeric * (l ->> 'qty')::numeric) as total
      from public.market_bids b cross join jsonb_array_elements(b.lines) l
     where b.rfq_id = p_rfq and b.status = 'submitted'
     group by b.supplier_id),
  r as (select supplier_id, rank() over (order by total) as rk from t)
  -- only for an RFQ the caller may see: how many bid, and the caller's own rank (never anyone's price)
  select case when not public.market_rfq_visible(p_rfq) then '{}'::jsonb
              else jsonb_build_object('bidders', (select count(*) from t))
                   || coalesce((select jsonb_build_object('rank', r.rk) from r where public.market_supplier_member(r.supplier_id) limit 1), '{}'::jsonb)
         end;
$$;
-- supplier PIN unlock for the signed-in user's own supplier account; 5 misses lock it for 5 minutes
create or replace function public.market_supplier_pin_ok(p_supplier_user uuid, p_pin text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare u public.market_supplier_users; p public.market_supplier_pins; h text;
begin
  select * into u from public.market_supplier_users where id = p_supplier_user and user_id = auth.uid() and active;
  if not found then return false; end if;
  select * into p from public.market_supplier_pins where supplier_user_id = u.id for update;
  if not found then return false; end if;
  if p.locked_until is not null and p.locked_until > now() then raise exception 'pin_locked' using errcode = 'P0001'; end if;
  h := 'sha256:' || encode(extensions.digest('sufra-os:supplier-pin:' || u.id::text || ':' || p_pin, 'sha256'), 'hex');
  if p.hash = extensions.crypt(h, p.hash) then
    update public.market_supplier_pins set failed = 0, locked_until = null where supplier_user_id = u.id;
    return true;
  end if;
  update public.market_supplier_pins set failed = p.failed + 1,
         locked_until = case when p.failed + 1 >= 5 then now() + interval '5 minutes' else null end
   where supplier_user_id = u.id;
  return false;
end $$;

-- pin_hash is write-only: keep a bcrypt of the client's salted hash in market_supplier_pins, never in the row
create or replace function public.market_supplier_users_pin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pin_hash is not null and new.pin_hash <> '' then
    insert into public.market_supplier_pins (supplier_user_id, hash) values (new.id, extensions.crypt(new.pin_hash, extensions.gen_salt('bf')))
    on conflict (supplier_user_id) do update set hash = excluded.hash, failed = 0, locked_until = null, updated_at = now();
  end if;
  new.pin_hash := null;
  return new;
end $$;
drop trigger if exists market_supplier_users_pin on public.market_supplier_users;
create trigger market_supplier_users_pin before insert or update on public.market_supplier_users
  for each row execute function public.market_supplier_users_pin();

-- a supplier cannot verify, feature, re-plan or re-rate itself
create or replace function public.market_suppliers_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.is_platform_admin() or auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.featured := false; new.rating := '{}'; new.perf := '{}'; new.created_by := auth.uid();
    return new;
  end if;
  new.status := old.status; new.verification := old.verification; new.featured := old.featured; new.plan := old.plan;
  new.rating := old.rating; new.perf := old.perf; new.created_by := old.created_by;
  return new;
end $$;
drop trigger if exists market_suppliers_guard on public.market_suppliers;
create trigger market_suppliers_guard before insert or update on public.market_suppliers
  for each row execute function public.market_suppliers_guard();

-- bids: the supplier writes its offer (submit / withdraw); the restaurant only counters and awards
create or replace function public.market_bids_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.is_platform_admin() or auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'submitted'; new.counter := null;
    new.restaurant_id := (select r.restaurant_id from public.market_rfqs r where r.id = new.rfq_id);
    return new;
  end if;
  new.rfq_id := old.rfq_id; new.supplier_id := old.supplier_id; new.restaurant_id := old.restaurant_id;
  if public.market_supplier_member(old.supplier_id) and not public.market_buyer(old.restaurant_id) then
    new.counter := old.counter;
    if new.status not in ('submitted', 'withdrawn') then new.status := old.status; end if;
  elsif not public.market_supplier_member(old.supplier_id) then
    new.lines := old.lines; new.min_lines := old.min_lines; new.min_value := old.min_value; new.delivery_hours := old.delivery_hours;
    new.extras := old.extras; new.valid_until := old.valid_until; new.submitted_at := old.submitted_at; new.round := old.round;
  end if;
  return new;
end $$;
drop trigger if exists market_bids_guard on public.market_bids;
create trigger market_bids_guard before insert or update on public.market_bids for each row execute function public.market_bids_guard();

-- orders: the parties never change who the order is between; the supplier cannot touch money, receiving or rating
create or replace function public.market_orders_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.is_platform_admin() or auth.uid() is null then return new; end if;
  new.restaurant_id := old.restaurant_id; new.supplier_id := old.supplier_id;
  if not public.is_member(old.restaurant_id) then
    new.payment := old.payment; new.totals := old.totals; new.grn := old.grn; new.receipts := old.receipts; new.rating := old.rating;
    new.approval := old.approval; new.approved_by := old.approved_by; new.escrow := old.escrow; new.standing := old.standing;
    if new.status in ('received', 'paid', 'closed', 'cancelled') and new.status <> old.status then new.status := old.status; end if;
  end if;
  return new;
end $$;
drop trigger if exists market_orders_guard on public.market_orders;
create trigger market_orders_guard before update on public.market_orders for each row execute function public.market_orders_guard();

do $$ declare f text; begin
  foreach f in array array['market_supplier_role(uuid)', 'market_supplier_member(uuid)', 'market_buyer(uuid)', 'market_km(jsonb, jsonb)',
    'market_rfq_visible(uuid)', 'market_bid_visible(uuid)', 'market_bid_rank(uuid)', 'market_supplier_pin_ok(uuid, text)',
    'market_supplier_users_pin()', 'market_suppliers_guard()', 'market_bids_guard()', 'market_orders_guard()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
  end loop;
end $$;
grant execute on function public.market_supplier_role(uuid), public.market_supplier_member(uuid), public.market_buyer(uuid),
  public.market_km(jsonb, jsonb), public.market_rfq_visible(uuid), public.market_bid_visible(uuid), public.market_bid_rank(uuid),
  public.market_supplier_pin_ok(uuid, text) to authenticated;

-- ───────────────────────────── policies ─────────────────────────────
do $$ declare t text; p text; begin
  foreach t in array array['market_suppliers', 'market_supplier_users', 'market_products', 'market_price_lists', 'market_rfqs',
    'market_bids', 'market_orders', 'market_disputes', 'market_events', 'market_settings', 'market_prefs', 'branch_purchase_rules'] loop
    foreach p in array array['select', 'insert', 'update', 'delete', 'admin'] loop
      execute format('drop policy if exists %I on public.%I', t || '_' || p, t);
    end loop;
    execute format('create policy %I on public.%I for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin())', t || '_admin', t);
  end loop;
end $$;
-- market_events stays append-only even for the platform: no update / delete grant
drop policy if exists market_events_admin on public.market_events;
create policy market_events_admin on public.market_events for select to authenticated using (public.is_platform_admin());

-- suppliers: verified ones are public to signed-in users; members see and edit their own; anyone may register (pending)
create policy market_suppliers_select on public.market_suppliers for select to authenticated
  using (status = 'verified' or public.market_supplier_member(id) or created_by = auth.uid());
create policy market_suppliers_insert on public.market_suppliers for insert to authenticated with check (status = 'pending');
create policy market_suppliers_update on public.market_suppliers for update to authenticated
  using (public.market_supplier_role(id) = 'owner' or (created_by = auth.uid() and not exists (select 1 from public.market_supplier_users u where u.supplier_id = market_suppliers.id)))
  with check (true);

-- supplier staff: members see their team; the owner manages it; the registrant adds the first owner
create policy market_supplier_users_select on public.market_supplier_users for select to authenticated
  using (public.market_supplier_member(supplier_id) or user_id = auth.uid());
create policy market_supplier_users_insert on public.market_supplier_users for insert to authenticated with check (
  public.market_supplier_role(supplier_id) = 'owner'
  or (role = 'owner' and user_id = auth.uid()
      and exists (select 1 from public.market_suppliers s where s.id = supplier_id and s.created_by = auth.uid())
      and not exists (select 1 from public.market_supplier_users u where u.supplier_id = market_supplier_users.supplier_id)));
create policy market_supplier_users_update on public.market_supplier_users for update to authenticated
  using (public.market_supplier_role(supplier_id) = 'owner') with check (public.market_supplier_role(supplier_id) = 'owner');
create policy market_supplier_users_delete on public.market_supplier_users for delete to authenticated
  using (public.market_supplier_role(supplier_id) = 'owner' and user_id is distinct from auth.uid());

-- catalogue: active products of verified suppliers are public; owner / sales edit
create policy market_products_select on public.market_products for select to authenticated using (
  public.market_supplier_member(supplier_id)
  or (active and exists (select 1 from public.market_suppliers s where s.id = supplier_id and s.status = 'verified')));
create policy market_products_insert on public.market_products for insert to authenticated
  with check (public.market_supplier_role(supplier_id) in ('owner', 'sales'));
create policy market_products_update on public.market_products for update to authenticated
  using (public.market_supplier_role(supplier_id) in ('owner', 'sales', 'warehouse'))
  with check (public.market_supplier_role(supplier_id) in ('owner', 'sales', 'warehouse'));
create policy market_products_delete on public.market_products for delete to authenticated
  using (public.market_supplier_role(supplier_id) in ('owner', 'sales'));

-- price lists: the supplier writes; the restaurant it is for reads
create policy market_price_lists_select on public.market_price_lists for select to authenticated
  using (public.market_supplier_member(supplier_id) or public.is_member(restaurant_id));
create policy market_price_lists_insert on public.market_price_lists for insert to authenticated
  with check (public.market_supplier_role(supplier_id) in ('owner', 'sales'));
create policy market_price_lists_update on public.market_price_lists for update to authenticated
  using (public.market_supplier_role(supplier_id) in ('owner', 'sales')) with check (public.market_supplier_role(supplier_id) in ('owner', 'sales'));
create policy market_price_lists_delete on public.market_price_lists for delete to authenticated
  using (public.market_supplier_role(supplier_id) in ('owner', 'sales'));

-- RFQs: the restaurant's buyers write; members read; matching verified suppliers read (market_rfq_visible)
create policy market_rfqs_select on public.market_rfqs for select to authenticated
  using (public.is_member(restaurant_id) or public.market_rfq_visible(id));
create policy market_rfqs_insert on public.market_rfqs for insert to authenticated with check (public.market_buyer(restaurant_id));
create policy market_rfqs_update on public.market_rfqs for update to authenticated
  using (public.market_buyer(restaurant_id)) with check (public.market_buyer(restaurant_id));

-- bids: suppliers see only their own; the restaurant sees them once unsealed; suppliers bid on open, visible RFQs
create policy market_bids_select on public.market_bids for select to authenticated
  using (public.market_supplier_member(supplier_id) or public.market_bid_visible(rfq_id));
create policy market_bids_insert on public.market_bids for insert to authenticated with check (
  public.market_supplier_role(supplier_id) in ('owner', 'sales') and public.market_rfq_visible(rfq_id)
  and exists (select 1 from public.market_rfqs r where r.id = rfq_id and r.status = 'open' and r.deadline > now()));
create policy market_bids_update on public.market_bids for update to authenticated using (
  (public.market_supplier_role(supplier_id) in ('owner', 'sales')
   and exists (select 1 from public.market_rfqs r where r.id = rfq_id and r.status = 'open'))
  or (public.market_buyer(restaurant_id) and public.market_bid_visible(rfq_id)))
  with check (true);

-- orders: restaurant members read; buyers place (approval chain is in the row); both parties update their side
create policy market_orders_select on public.market_orders for select to authenticated
  using (public.is_member(restaurant_id) or public.market_supplier_member(supplier_id));
create policy market_orders_insert on public.market_orders for insert to authenticated with check (
  public.is_member(restaurant_id) and (public.market_buyer(restaurant_id) or (approval ->> 'needed')::boolean is true)
  and status = 'placed'
  and exists (select 1 from public.market_suppliers s where s.id = supplier_id and s.status = 'verified'));
create policy market_orders_update on public.market_orders for update to authenticated
  using (public.is_member(restaurant_id) or public.market_supplier_role(supplier_id) in ('owner', 'sales', 'warehouse', 'driver'))
  with check (true);

-- disputes: the restaurant opens; both parties read and respond (guard: who it is between never changes)
create policy market_disputes_select on public.market_disputes for select to authenticated
  using (public.is_member(restaurant_id) or public.market_supplier_member(supplier_id));
create policy market_disputes_insert on public.market_disputes for insert to authenticated with check (
  public.is_member(restaurant_id)
  and exists (select 1 from public.market_orders o where o.id = order_id and o.restaurant_id = market_disputes.restaurant_id
                and o.supplier_id = market_disputes.supplier_id));
create policy market_disputes_update on public.market_disputes for update to authenticated
  using (public.is_member(restaurant_id) or public.market_supplier_role(supplier_id) in ('owner', 'sales'))
  with check (public.is_member(restaurant_id) or public.market_supplier_role(supplier_id) in ('owner', 'sales'));

-- events: append-only; each party writes and reads its own
create policy market_events_select on public.market_events for select to authenticated using (
  (restaurant_id is not null and public.is_member(restaurant_id)) or (supplier_id is not null and public.market_supplier_member(supplier_id)));
create policy market_events_insert on public.market_events for insert to authenticated with check (
  (side = 'restaurant' and restaurant_id is not null and public.is_member(restaurant_id))
  or (side = 'supplier' and supplier_id is not null and public.market_supplier_member(supplier_id)));

-- platform settings: everyone signed in reads (fees are shown at checkout); only the platform writes (admin policy)
create policy market_settings_select on public.market_settings for select to authenticated using (true);

-- restaurant settings and branch rules: members read; owner / admin / manager write
create policy market_prefs_select on public.market_prefs for select to authenticated using (public.is_member(restaurant_id));
create policy market_prefs_insert on public.market_prefs for insert to authenticated
  with check (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]));
create policy market_prefs_update on public.market_prefs for update to authenticated
  using (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]));
create policy branch_purchase_rules_select on public.branch_purchase_rules for select to authenticated using (public.is_member(restaurant_id));
create policy branch_purchase_rules_insert on public.branch_purchase_rules for insert to authenticated
  with check (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]));
create policy branch_purchase_rules_update on public.branch_purchase_rules for update to authenticated
  using (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]));
create policy branch_purchase_rules_delete on public.branch_purchase_rules for delete to authenticated
  using (public.has_role(restaurant_id, array['owner', 'admin', 'manager']::public.app_role[]));

insert into public.market_settings (collection_bp, fee_vat_bp, featured_weekly, default_rfq_hours)
select 250, 1400, 50000000, 24 where not exists (select 1 from public.market_settings);

-- realtime: the supplier workspace subscribes by supplier_id (its own rows) and restaurants by restaurant_id; RLS still filters
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['market_suppliers', 'market_supplier_users', 'market_products', 'market_price_lists', 'market_rfqs', 'market_bids', 'market_orders', 'market_disputes'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;

-- approval chains, budgets, central warehouse and transfer radius moved to the Branches team (branch_docs); drop the copies
alter table public.branch_purchase_rules
  drop column if exists spend_limit, drop column if exists transfer_radius_km, drop column if exists central_branch_id,
  drop column if exists monthly_budget, drop column if exists approval_chain;
