-- 0150_loyalty_growth.sql — الولاء والنمو / Loyalty & Growth (docs/spec/loyalty-growth.md).
-- One document table on the shared data layer, like cc_docs / bo_docs: collection `lgDocs` in src/data/types.ts,
-- mapped by src/modules/loyalty/docs.ts. One row per domain record: kind + key (the record's own id) + typed `data`.
--   settings · member · txn (points ledger) · tier · card · reward · network_member · gift_card · gift_ledger · egift
--   corporate · campaign · send · journey · ad · audit
-- Tenant key: restaurant_id (= org_id). The DB enforces: membership/role RLS per kind, append-only ledgers
-- (txn, gift_ledger, send, audit), one earn per check/wallet/rule, and the Sufra ad review gate (platform admins only).
-- New table only: no existing row changes.

create table if not exists public.lg_docs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  kind          text not null check (kind in (
                  'settings','member','txn','tier','card','reward','network_member',
                  'gift_card','gift_ledger','egift','corporate','campaign','send','journey','ad','audit')),
  key           text not null,
  status        text not null default '',
  customer_id   text,
  data          jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, kind, key)
);
create index if not exists lg_docs_kind on public.lg_docs (restaurant_id, kind, status);
create index if not exists lg_docs_customer on public.lg_docs (restaurant_id, customer_id, kind) where customer_id is not null;
-- one earn per check / wallet / rule (POS retries are idempotent)
create unique index if not exists lg_docs_earn_once on public.lg_docs (restaurant_id, (data->>'checkId'), (data->>'wallet'), (data->>'rule'))
  where kind = 'txn' and data->>'kind' in ('earn','bonus') and data->>'checkId' is not null;
create index if not exists lg_docs_ads on public.lg_docs (kind, status) where kind = 'ad';

drop trigger if exists lg_docs_updated on public.lg_docs;
create trigger lg_docs_updated before update on public.lg_docs for each row execute function public.set_updated_at();

alter table public.lg_docs enable row level security;
revoke all on public.lg_docs from anon;
grant select, insert, update, delete on public.lg_docs to authenticated;

drop policy if exists lg_docs_select on public.lg_docs;
drop policy if exists lg_docs_insert on public.lg_docs;
drop policy if exists lg_docs_update on public.lg_docs;
drop policy if exists lg_docs_delete on public.lg_docs;

-- read: the restaurant's members (gift ledger and sends: managers/accountant); platform admins read every ad
create policy lg_docs_select on public.lg_docs for select to authenticated using (
  (public.is_member(restaurant_id) and (kind not in ('gift_ledger','send','corporate')
     or public.has_role(restaurant_id, array['owner','admin','manager','accountant','cashier']::public.app_role[])))
  or (kind = 'ad' and public.is_platform_admin())
);
-- write: front of house records points, stamps, cards, gift redemptions; managers everything else
create policy lg_docs_insert on public.lg_docs for insert to authenticated with check (
  public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[])
  or (public.has_role(restaurant_id, array['cashier','waiter']::public.app_role[])
      and kind in ('member','tier','card','gift_ledger','audit')
      or (kind = 'txn' and data->>'kind' in ('earn','bonus','redeem','reverse')
          and public.has_role(restaurant_id, array['cashier','waiter']::public.app_role[])))
);
create policy lg_docs_update on public.lg_docs for update to authenticated using (
  public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[])
  or (public.has_role(restaurant_id, array['cashier','waiter']::public.app_role[]) and kind in ('member','tier','card','gift_card'))
  or (kind = 'ad' and public.is_platform_admin())
) with check (
  public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[])
  or (public.has_role(restaurant_id, array['cashier','waiter']::public.app_role[]) and kind in ('member','tier','card','gift_card'))
  or (kind = 'ad' and public.is_platform_admin())
);
create policy lg_docs_delete on public.lg_docs for delete to authenticated using (
  public.has_role(restaurant_id, array['owner','admin','manager']::public.app_role[])
);

-- ───────────── guards ─────────────
-- ledgers are append-only; ads: only a platform admin approves/rejects, live only after approval,
-- creative/targeting changes on a running ad send it back to review; status column = data.status.
create or replace function public.lg_docs_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.kind in ('txn','gift_ledger','send','audit') then
      raise exception 'lg_ledger_append_only' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.kind in ('txn','gift_ledger','send','audit') then
    raise exception 'lg_ledger_append_only' using errcode = '42501';
  end if;
  if new.kind = 'ad' then
    if coalesce(new.data->>'status', '') <> new.status then
      raise exception 'lg_ad_status_mismatch' using errcode = '22023';
    end if;
    if tg_op = 'INSERT' and new.status not in ('draft','pending_review') and not public.is_platform_admin() then
      raise exception 'ad_review_platform_only' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      if new.status in ('approved','rejected') and not public.is_platform_admin() then
        raise exception 'ad_review_platform_only' using errcode = '42501';
      end if;
      if new.status = 'live' and old.status not in ('approved','paused') then
        raise exception 'ad_not_approved' using errcode = '42501';
      end if;
    end if;
    if tg_op = 'UPDATE' and not public.is_platform_admin() and old.status in ('approved','live','paused')
       and ((new.data->'creative') is distinct from (old.data->'creative') or (new.data->'targeting') is distinct from (old.data->'targeting')) then
      raise exception 'ad_edit_requires_review' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.lg_docs_guard() from public, anon;
drop trigger if exists lg_docs_guard on public.lg_docs;
create trigger lg_docs_guard before insert or update or delete on public.lg_docs for each row execute function public.lg_docs_guard();

-- ───────────── balance ─────────────
-- Points of a guest per wallet (locked earnings are pending). Members only.
create or replace function public.lg_member_balance(rid uuid, customer text)
returns table (wallet text, balance bigint, available bigint, pending bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(rid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select d.data->>'wallet',
           coalesce(sum((d.data->>'points')::bigint), 0)::bigint,
           coalesce(sum((d.data->>'points')::bigint) filter (where nullif(d.data->>'lockedUntil', '') is null or (d.data->>'lockedUntil')::timestamptz <= now()), 0)::bigint,
           coalesce(sum((d.data->>'points')::bigint) filter (where (nullif(d.data->>'lockedUntil', ''))::timestamptz > now()), 0)::bigint
      from public.lg_docs d
     where d.restaurant_id = rid and d.kind = 'txn' and d.customer_id = customer
     group by d.data->>'wallet';
end $$;
revoke execute on function public.lg_member_balance(uuid, text) from public, anon;
grant execute on function public.lg_member_balance(uuid, text) to authenticated;

-- ───────────── public sponsored feed ─────────────
-- The only anon entry point: live, in-date ads of a placement. Slug, creative, targeting, bid and a quality hint —
-- no budgets spent, no customers, no PII. Read by sufra-web (src/lib/sponsored-remote.ts) when configured.
create or replace function public.lg_public_sponsored(p_placement text)
returns table (ad_id text, slug text, placement text, bid_model text, bid bigint, daily_budget bigint, spent_today bigint,
               starts_on text, ends_on text, targeting jsonb, headline jsonb, rating numeric, impressions bigint, clicks bigint, bookings bigint)
language sql stable security definer set search_path = '' as $$
  select d.key, d.data->>'slug', d.data->>'placement', d.data->>'bidModel', (d.data->>'bid')::bigint,
         (d.data->>'dailyBudget')::bigint, coalesce((d.data->'stats'->>'spentToday')::bigint, 0),
         d.data->>'startsOn', d.data->>'endsOn', coalesce(d.data->'targeting', '{}'::jsonb), d.data->'creative'->'headline',
         coalesce((d.data->>'rating')::numeric, 4), coalesce((d.data->'stats'->>'impressions')::bigint, 0),
         coalesce((d.data->'stats'->>'clicks')::bigint, 0), coalesce((d.data->'stats'->>'bookings')::bigint, 0)
    from public.lg_docs d
   where d.kind = 'ad' and d.status = 'live' and d.data->>'placement' = p_placement
     and (now() at time zone 'Africa/Cairo')::date::text between d.data->>'startsOn' and d.data->>'endsOn'
   limit 50;
$$;
revoke execute on function public.lg_public_sponsored(text) from public;
grant execute on function public.lg_public_sponsored(text) to anon, authenticated;

-- ───────────── ad events (impressions / clicks from the marketplace) ─────────────
-- Written only by the service role from api/ads-event (rate-limited, no personal data). Billing reads the daily totals.
create table if not exists public.lg_ad_events (
  day         date not null,
  ad_id       text not null,
  slug        text not null,
  impressions integer not null default 0,
  clicks      integer not null default 0,
  primary key (day, ad_id)
);
alter table public.lg_ad_events enable row level security;
revoke all on public.lg_ad_events from anon, authenticated;
drop policy if exists lg_ad_events_platform on public.lg_ad_events;
create policy lg_ad_events_platform on public.lg_ad_events for select to authenticated using (public.is_platform_admin());
grant select on public.lg_ad_events to authenticated;

create or replace function public.lg_record_ad_event(p_ad text, p_slug text, p_type text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_type not in ('impression','click') then raise exception 'bad_type' using errcode = '22023'; end if;
  if not exists (select 1 from public.lg_docs d where d.kind = 'ad' and d.key = p_ad and d.status = 'live' and d.data->>'slug' = p_slug) then
    raise exception 'unknown_ad' using errcode = '22023';
  end if;
  insert into public.lg_ad_events as e (day, ad_id, slug, impressions, clicks)
  values ((now() at time zone 'Africa/Cairo')::date, p_ad, p_slug, (p_type = 'impression')::int, (p_type = 'click')::int)
  on conflict (day, ad_id) do update set impressions = e.impressions + excluded.impressions, clicks = e.clicks + excluded.clicks;
end $$;
revoke execute on function public.lg_record_ad_event(text, text, text) from public, anon, authenticated;
do $$ begin
  execute 'grant execute on function public.lg_record_ad_event(text, text, text) to service_role';
exception when undefined_object then null; end $$;

alter table public.lg_docs replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.lg_docs;
exception when duplicate_object then null; when undefined_object then null;
end $$;
