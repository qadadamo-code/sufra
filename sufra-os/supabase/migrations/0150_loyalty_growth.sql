-- 0150_loyalty_growth.sql — Loyalty & Growth (docs/spec/loyalty-growth.md).
-- Points ledger (restaurant + network wallets), tiers, loyalty cards & stamps, gift-card ledger, corporate orders,
-- campaigns & sends, Sufra marketplace ads (platform-approved), network membership and settlement.
-- Tenant key: restaurant_id (= org_id). RLS by membership/role; platform admins for ads review and settlement.
-- Rules live in src/modules/loyalty/*.ts (tested); the DB enforces tenancy, append-only ledgers and the ad approval gate.

-- settings (one row per restaurant, jsonb per headline)
create table if not exists public.lg_settings (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  settings      jsonb not null default '{}'::jsonb,
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);

-- points ledger (append-only; reversals are new rows)
create table if not exists public.lg_points_txns (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete set null,
  customer_id   uuid not null references public.customers (id) on delete cascade,
  kind          text not null check (kind in ('earn','bonus','redeem','expire','reverse','adjust')),
  wallet        text not null check (wallet in ('restaurant','network')),
  points        integer not null,
  spend         bigint not null default 0,
  check_id      text,
  rule          text,
  at            timestamptz not null default now(),
  locked_until  timestamptz,
  expires_at    timestamptz,
  of_txn_id     uuid references public.lg_points_txns (id),
  note          text not null default '',
  created_by    uuid default auth.uid()
);
create index if not exists lg_points_txns_cust on public.lg_points_txns (restaurant_id, customer_id, at);
create unique index if not exists lg_points_txns_earn_once on public.lg_points_txns (restaurant_id, check_id, wallet, rule) where kind in ('earn','bonus') and check_id is not null;

create table if not exists public.lg_member_tiers (
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  customer_id    uuid not null references public.customers (id) on delete cascade,
  tier_id        text not null check (tier_id in ('bronze','silver','gold','platinum')),
  since          timestamptz not null default now(),
  grace_until    timestamptz,
  last_review_at timestamptz,
  history        jsonb not null default '[]'::jsonb,
  primary key (restaurant_id, customer_id)
);

create table if not exists public.lg_cards (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  customer_id   uuid not null references public.customers (id) on delete cascade,
  number        text not null,
  status        text not null default 'active' check (status in ('active','blocked','replaced')),
  issued_at     timestamptz not null default now(),
  replaced_by   uuid references public.lg_cards (id),
  wallet_apple  text not null default 'none' check (wallet_apple in ('none','issued','installed')),
  wallet_google text not null default 'none' check (wallet_google in ('none','issued','installed')),
  unique (restaurant_id, number)
);

create table if not exists public.lg_stamp_states (
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  customer_id     uuid not null references public.customers (id) on delete cascade,
  card_id         text not null,
  stamps          integer not null default 0 check (stamps >= 0),
  first_stamp_at  timestamptz,
  rewards_issued  integer not null default 0,
  rewards_used    integer not null default 0 check (rewards_used <= rewards_issued),
  primary key (restaurant_id, customer_id, card_id)
);

-- gift-card ledger (append-only; balance = Σ issue/topup/refund − redeem/void/expire)
create table if not exists public.lg_gift_ledger (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete set null,
  code          text not null,
  kind          text not null check (kind in ('issue','redeem','topup','refund','void','expire')),
  amount        bigint not null check (amount >= 0),
  balance_after bigint not null check (balance_after >= 0),
  at            timestamptz not null default now(),
  actor_id      uuid default auth.uid()
);
create index if not exists lg_gift_ledger_code on public.lg_gift_ledger (restaurant_id, code, at);

create table if not exists public.lg_corporate_orders (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  company       text not null,
  tax_id        text not null default '',
  qty           integer not null check (qty between 1 and 10000),
  face_value    bigint not null check (face_value > 0),
  discount_bp   integer not null default 0 check (discount_bp between 0 and 5000),
  price         bigint not null,
  codes         text[] not null default '{}',
  invoice_no    text,
  status        text not null default 'quote' check (status in ('quote','paid','issued','cancelled')),
  at            timestamptz not null default now()
);

create table if not exists public.lg_campaigns (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name          text not null,
  audience      jsonb not null default '{}'::jsonb,
  channel       text not null check (channel in ('whatsapp','push','sms','email')),
  variants      jsonb not null default '[]'::jsonb,
  holdout_pct   integer not null default 10 check (holdout_pct between 0 and 50),
  schedule_at   timestamptz,
  status        text not null default 'draft' check (status in ('draft','awaiting_owner','scheduled','sending','sent','cancelled')),
  stats         jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid()
);

create table if not exists public.lg_campaign_sends (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  campaign_id   uuid references public.lg_campaigns (id) on delete cascade,
  customer_id   uuid not null references public.customers (id) on delete cascade,
  variant_id    text,
  channel       text not null check (channel in ('whatsapp','push','sms','email')),
  at            timestamptz not null default now(),
  marketing     boolean not null default true
);
create index if not exists lg_campaign_sends_cust on public.lg_campaign_sends (restaurant_id, customer_id, at);

-- Sufra marketplace ads
create table if not exists public.lg_ad_campaigns (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  placement     text not null check (placement in ('search_top','home_banner','suggested')),
  bid_model     text not null check (bid_model in ('cpc','cpb')),
  bid           bigint not null check (bid > 0),
  daily_budget  bigint not null check (daily_budget > 0),
  total_budget  bigint not null check (total_budget >= daily_budget),
  pacing        text not null default 'even' check (pacing in ('even','accelerated')),
  targeting     jsonb not null default '{}'::jsonb,
  creative      jsonb not null default '{}'::jsonb,
  starts_on     date not null,
  ends_on       date not null check (ends_on >= starts_on),
  status        text not null default 'draft' check (status in ('draft','pending_review','approved','rejected','live','paused','ended')),
  review        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create table if not exists public.lg_ad_daily (
  ad_id        uuid not null references public.lg_ad_campaigns (id) on delete cascade,
  day          date not null,
  impressions  integer not null default 0,
  clicks       integer not null default 0,
  bookings     integer not null default 0,
  spend        bigint not null default 0,
  primary key (ad_id, day)
);

create table if not exists public.lg_network_members (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  earn          boolean not null default true,
  burn          boolean not null default true,
  status        text not null default 'invited' check (status in ('invited','active','suspended')),
  joined_at     timestamptz not null default now()
);

create table if not exists public.lg_settlements (
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  period          text not null,
  earned_points   integer not null default 0,
  burned_points   integer not null default 0,
  earned_funding  bigint not null default 0,
  burned_value    bigint not null default 0,
  fee             bigint not null default 0,
  net             bigint not null default 0,
  status          text not null default 'computed' check (status in ('open','computed','invoiced','paid')),
  primary key (restaurant_id, period)
);

-- ───────────── RLS ─────────────
alter table public.lg_settings          enable row level security;
alter table public.lg_points_txns       enable row level security;
alter table public.lg_member_tiers      enable row level security;
alter table public.lg_cards             enable row level security;
alter table public.lg_stamp_states      enable row level security;
alter table public.lg_gift_ledger       enable row level security;
alter table public.lg_corporate_orders  enable row level security;
alter table public.lg_campaigns         enable row level security;
alter table public.lg_campaign_sends    enable row level security;
alter table public.lg_ad_campaigns      enable row level security;
alter table public.lg_ad_daily          enable row level security;
alter table public.lg_network_members   enable row level security;
alter table public.lg_settlements       enable row level security;

revoke all on public.lg_settings, public.lg_points_txns, public.lg_member_tiers, public.lg_cards, public.lg_stamp_states,
  public.lg_gift_ledger, public.lg_corporate_orders, public.lg_campaigns, public.lg_campaign_sends, public.lg_ad_campaigns,
  public.lg_ad_daily, public.lg_network_members, public.lg_settlements from anon;

-- members read their restaurant's rows
create policy lg_settings_read on public.lg_settings for select to authenticated using (public.is_member(restaurant_id));
create policy lg_settings_write on public.lg_settings for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]));

-- points: front of house earns/burns (insert only); managers adjust; nobody updates or deletes (append-only)
create policy lg_points_read on public.lg_points_txns for select to authenticated using (public.is_member(restaurant_id));
create policy lg_points_insert on public.lg_points_txns for insert to authenticated with check (
  (kind in ('earn','bonus','redeem','reverse') and public.has_role(restaurant_id, array['owner','admin','manager','cashier','waiter']::public.app_role[]))
  or (kind in ('adjust','expire') and public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]))
);

create policy lg_tiers_read on public.lg_member_tiers for select to authenticated using (public.is_member(restaurant_id));
create policy lg_tiers_write on public.lg_member_tiers for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager','cashier']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager','cashier']::public.app_role[]));

create policy lg_cards_read on public.lg_cards for select to authenticated using (public.is_member(restaurant_id));
create policy lg_cards_write on public.lg_cards for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager','cashier']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager','cashier']::public.app_role[]));

create policy lg_stamps_read on public.lg_stamp_states for select to authenticated using (public.is_member(restaurant_id));
create policy lg_stamps_write on public.lg_stamp_states for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager','cashier','waiter']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager','cashier','waiter']::public.app_role[]));

create policy lg_gift_read on public.lg_gift_ledger for select to authenticated using (public.has_role(restaurant_id, array['owner','admin','manager','cashier','accountant']::public.app_role[]));
create policy lg_gift_insert on public.lg_gift_ledger for insert to authenticated with check (public.has_role(restaurant_id, array['owner','admin','manager','cashier']::public.app_role[]));

create policy lg_corp_rw on public.lg_corporate_orders for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager','accountant']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]));

create policy lg_campaigns_read on public.lg_campaigns for select to authenticated using (public.is_member(restaurant_id));
create policy lg_campaigns_write on public.lg_campaigns for all to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]))
  with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]));

create policy lg_sends_read on public.lg_campaign_sends for select to authenticated using (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]));
create policy lg_sends_insert on public.lg_campaign_sends for insert to authenticated with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]));

-- ads: the advertiser manages its own; platform admins see and review all
create policy lg_ads_read on public.lg_ad_campaigns for select to authenticated using (public.is_member(restaurant_id) or public.is_platform_admin());
create policy lg_ads_insert on public.lg_ad_campaigns for insert to authenticated with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]) and status in ('draft','pending_review'));
create policy lg_ads_update on public.lg_ad_campaigns for update to authenticated
  using (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]) or public.is_platform_admin())
  with check (public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[]) or public.is_platform_admin());

create policy lg_ad_daily_read on public.lg_ad_daily for select to authenticated using (
  public.is_platform_admin() or exists (select 1 from public.lg_ad_campaigns a where a.id = ad_id and public.is_member(a.restaurant_id))
);

create policy lg_network_read on public.lg_network_members for select to authenticated using (true);
create policy lg_network_admin on public.lg_network_members for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy lg_settlements_read on public.lg_settlements for select to authenticated using (public.is_member(restaurant_id) or public.is_platform_admin());
create policy lg_settlements_admin on public.lg_settlements for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- ───────────── ad approval gate ─────────────
-- Only a platform admin may move an ad into approved/rejected, and live only from approved/paused.
create or replace function public.lg_ad_status_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if new.status in ('approved','rejected') and not public.is_platform_admin() then
      raise exception 'ad_review_platform_only' using errcode = '42501';
    end if;
    if new.status = 'live' and old.status not in ('approved','paused') then
      raise exception 'ad_not_approved' using errcode = '42501';
    end if;
  end if;
  if not public.is_platform_admin() and new.status in ('approved','live','paused') and (new.creative is distinct from old.creative or new.targeting is distinct from old.targeting) then
    raise exception 'ad_edit_requires_review' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.lg_ad_status_guard() from public, anon;
drop trigger if exists lg_ad_status_guard on public.lg_ad_campaigns;
create trigger lg_ad_status_guard before update on public.lg_ad_campaigns for each row execute function public.lg_ad_status_guard();

-- ───────────── balance ─────────────
-- Available points of a guest in a restaurant wallet (locked and expired earnings excluded). Members only.
create or replace function public.lg_member_balance(rid uuid, customer uuid)
returns table (wallet text, balance bigint, available bigint, pending bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(rid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select t.wallet,
           coalesce(sum(t.points), 0)::bigint,
           coalesce(sum(t.points) filter (where t.locked_until is null or t.locked_until <= now()), 0)::bigint,
           coalesce(sum(t.points) filter (where t.locked_until > now()), 0)::bigint
      from public.lg_points_txns t
     where t.restaurant_id = rid and t.customer_id = customer
     group by t.wallet;
end $$;
revoke execute on function public.lg_member_balance(uuid, uuid) from public, anon;
grant execute on function public.lg_member_balance(uuid, uuid) to authenticated;

-- Public sponsored slots for the marketplace (live, in date, labelled by the client). No PII, no budgets.
create or replace function public.lg_public_sponsored(p_placement text)
returns table (ad_id uuid, slug text, placement text, targeting jsonb, creative jsonb, bid_model text, bid bigint)
language sql stable security definer set search_path = '' as $$
  select a.id, r.slug, a.placement, a.targeting, a.creative, a.bid_model, a.bid
    from public.lg_ad_campaigns a
    join public.restaurants r on r.id = a.restaurant_id
   where a.status = 'live' and a.placement = p_placement and current_date between a.starts_on and a.ends_on;
$$;
revoke execute on function public.lg_public_sponsored(text) from public;
grant execute on function public.lg_public_sponsored(text) to anon, authenticated;
