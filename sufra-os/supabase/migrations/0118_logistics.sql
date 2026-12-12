-- Sufra OS — اللوجستيات (lgx_docs), 2026-12-12. Spec: docs/spec/logistics.md · code: src/modules/logistics.
--   Supplier → restaurant deliveries (and partner-fleet customer orders) across tenants: carriers, zones, versioned
--   terms, acceptances, shipments, routes, disputes, money entries, statements, backhaul offers, settings. One row per
--   document; `kind` says what `data` holds (src/data/logisticsTypes.ts).
--   Parties: a carrier (shipping company / independent driver / a supplier's own fleet) or a supplier is a row here
--   (kind 'carrier') or a supplier id; the users who act for a party are in lgx_party_members. A restaurant acts through
--   its memberships (restaurant_id = home tenant, buyer_id = the receiving restaurant).
--   Visibility: Sufra platform staff see everything; a carrier's office sees ONLY rows of its carrier, its drivers only
--   the shipments assigned to them plus open (booked, unassigned) offers; a supplier's
--   members their supplier's rows; a restaurant's staff their own tenant's rows and the rows they receive. The directory
--   (active carriers, zones, published terms, the settings row) is readable by any signed-in user so quotes work.
--   Money (entry, statement), zones, settings and the platform's own terms are written by the platform only.
--   A carrier cannot change its own standing (suspension), nor re-point a shipment at another party.
-- New tables + one enum value only: no existing row changes.

alter type public.app_role add value if not exists 'carrier';

create table if not exists public.lgx_docs (
  id            uuid primary key default gen_random_uuid(),
  -- the home tenant (the restaurant that booked / receives); null for cross-tenant rows (carriers, platform terms, zones)
  restaurant_id uuid references public.restaurants (id) on delete cascade,
  kind          text not null check (kind in (
                  'carrier', 'zone', 'terms', 'acceptance', 'shipment', 'route', 'dispute',
                  'entry', 'statement', 'backhaul', 'settings')),
  code          text not null default '',
  name          text not null default '',
  carrier_id    uuid,
  supplier_id   uuid,
  buyer_id      uuid references public.restaurants (id) on delete set null,
  branch_id     uuid,
  status        text not null default 'open',
  date          date,
  amount        bigint not null default 0,
  data          jsonb not null default '{}',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists lgx_docs_kind on public.lgx_docs (kind, status);
create index if not exists lgx_docs_carrier on public.lgx_docs (carrier_id, kind, status);
create index if not exists lgx_docs_supplier on public.lgx_docs (supplier_id, kind, status);
create index if not exists lgx_docs_buyer on public.lgx_docs (buyer_id, kind, status);
create index if not exists lgx_docs_home on public.lgx_docs (restaurant_id, kind, status);
create unique index if not exists lgx_docs_settings on public.lgx_docs ((true)) where kind = 'settings';

-- who acts for a party (a carrier row's id, or a supplier id): office staff and drivers
create table if not exists public.lgx_party_members (
  party_id   uuid not null,
  user_id    uuid not null references auth.users (id) on delete cascade,
  party_kind text not null check (party_kind in ('carrier', 'supplier')),
  role       text not null default 'office' check (role in ('office', 'driver')),
  created_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index if not exists lgx_party_members_user on public.lgx_party_members (user_id);

drop trigger if exists lgx_docs_updated on public.lgx_docs;
create trigger lgx_docs_updated before update on public.lgx_docs for each row execute function public.set_updated_at();
alter table public.lgx_docs enable row level security;
alter table public.lgx_party_members enable row level security;
revoke all on public.lgx_docs, public.lgx_party_members from anon;
grant select, insert, update, delete on public.lgx_docs to authenticated;
grant select on public.lgx_party_members to authenticated;

-- ─── helpers (security definer, empty search_path, not callable by anon) ───
-- does the caller act for this party (carrier or supplier)?
create or replace function public.lgx_is_party(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select pid is not null and exists (select 1 from public.lgx_party_members p where p.party_id = pid and p.user_id = auth.uid());
$$;
-- the carrier's office (sees and runs everything of its carrier); drivers are narrower (below)
create or replace function public.lgx_is_office(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select pid is not null and exists (select 1 from public.lgx_party_members p where p.party_id = pid and p.user_id = auth.uid() and p.role = 'office');
$$;
create or replace function public.lgx_is_driver(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select pid is not null and exists (select 1 from public.lgx_party_members p where p.party_id = pid and p.user_id = auth.uid() and p.role = 'driver');
$$;
-- is this shipment assigned to the caller? (data.driver.userId = the auth user, or data.driver.memberId = one of
-- the caller's memberships — the app stores the staff / membership id there)
create or replace function public.lgx_my_job(data jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(data -> 'driver' ->> 'userId' = auth.uid()::text, false)
      or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.id::text = data -> 'driver' ->> 'memberId');
$$;
-- an open offer a driver of this carrier may take: booked, nobody assigned yet
create or replace function public.lgx_open_offer(status text, data jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select status = 'booked' and (data -> 'driver' is null or jsonb_typeof(data -> 'driver') = 'null');
$$;
-- is the caller restaurant staff (any active membership that is not a carrier login) of this restaurant?
create or replace function public.lgx_is_staff(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select rid is not null and exists (
    select 1 from public.memberships m
    where m.restaurant_id = rid and m.user_id = auth.uid() and m.active and m.role::text <> 'carrier');
$$;
-- may the caller book / manage logistics for this restaurant (owner, admin, manager, accountant)?
create or replace function public.lgx_is_manager(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select rid is not null and exists (
    select 1 from public.memberships m
    where m.restaurant_id = rid and m.user_id = auth.uid() and m.active
      and m.role::text in ('owner', 'admin', 'manager', 'accountant'));
$$;
create or replace function public.lgx_is_platform() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;
-- the carrier a row belongs to (a carrier row is its own carrier)
create or replace function public.lgx_carrier_of(kind text, id uuid, carrier_id uuid) returns uuid
language sql immutable set search_path = '' as $$
  select case when kind = 'carrier' then id else carrier_id end;
$$;
revoke execute on function public.lgx_is_party(uuid), public.lgx_is_staff(uuid), public.lgx_is_manager(uuid),
  public.lgx_is_platform(), public.lgx_carrier_of(text, uuid, uuid), public.lgx_is_office(uuid), public.lgx_is_driver(uuid),
  public.lgx_my_job(jsonb), public.lgx_open_offer(text, jsonb) from public, anon;
grant execute on function public.lgx_is_party(uuid), public.lgx_is_staff(uuid), public.lgx_is_manager(uuid),
  public.lgx_is_platform(), public.lgx_carrier_of(text, uuid, uuid), public.lgx_is_office(uuid), public.lgx_is_driver(uuid),
  public.lgx_my_job(jsonb), public.lgx_open_offer(text, jsonb) to authenticated;

-- ─── policies ───
drop policy if exists lgx_docs_select on public.lgx_docs;
drop policy if exists lgx_docs_insert on public.lgx_docs;
drop policy if exists lgx_docs_update on public.lgx_docs;
drop policy if exists lgx_docs_delete on public.lgx_docs;
drop policy if exists lgx_party_members_select on public.lgx_party_members;
drop policy if exists lgx_party_members_write on public.lgx_party_members;

create policy lgx_docs_select on public.lgx_docs for select to authenticated using (
  public.lgx_is_platform()
  -- the directory everyone needs for quotes and acceptance
  or (kind = 'carrier' and status in ('active', 'probation'))
  or kind in ('zone', 'settings')
  or (kind = 'terms' and status = 'published')
  -- a carrier's office: every row of its carrier; its drivers: their own jobs, open offers, the carrier's own row
  or public.lgx_is_office(public.lgx_carrier_of(kind, id, carrier_id))
  or (public.lgx_is_driver(public.lgx_carrier_of(kind, id, carrier_id))
      and (kind = 'carrier' or (kind = 'shipment' and (public.lgx_my_job(data) or public.lgx_open_offer(status, data)))))
  -- a supplier's members: only their supplier's rows
  or public.lgx_is_party(supplier_id)
  -- a restaurant's staff: their own rows and what they receive (never other tenants', never other carriers')
  or public.lgx_is_staff(restaurant_id)
  or public.lgx_is_staff(buyer_id)
);

-- restaurants write their bookings; carriers their operational rows; suppliers their shipments; money is the platform's
create policy lgx_docs_insert on public.lgx_docs for insert to authenticated with check (
  public.lgx_is_platform()
  or (kind in ('shipment', 'route', 'dispute', 'acceptance')
      and public.lgx_is_manager(restaurant_id) and (buyer_id is null or buyer_id = restaurant_id))
  or (kind in ('route', 'backhaul', 'dispute', 'acceptance') and public.lgx_is_office(carrier_id))
  or (kind = 'terms' and carrier_id is not null and public.lgx_is_office(carrier_id))
  or (kind in ('shipment', 'route', 'dispute', 'acceptance') and public.lgx_is_party(supplier_id))
);
create policy lgx_docs_update on public.lgx_docs for update to authenticated
using (
  public.lgx_is_platform()
  or (kind in ('shipment', 'route', 'dispute', 'acceptance') and (public.lgx_is_manager(restaurant_id) or public.lgx_is_manager(buyer_id)))
  or (kind in ('shipment', 'route', 'backhaul', 'dispute', 'terms', 'carrier') and public.lgx_is_office(public.lgx_carrier_of(kind, id, carrier_id)))
  -- a driver moves / delivers its own jobs and may take an open offer
  or (kind = 'shipment' and public.lgx_is_driver(carrier_id) and (public.lgx_my_job(data) or public.lgx_open_offer(status, data)))
  or (kind in ('shipment', 'route', 'dispute') and public.lgx_is_party(supplier_id))
)
with check (
  public.lgx_is_platform()
  or (kind in ('shipment', 'route', 'dispute', 'acceptance') and (public.lgx_is_manager(restaurant_id) or public.lgx_is_manager(buyer_id)))
  or (kind in ('shipment', 'route', 'backhaul', 'dispute', 'carrier') and public.lgx_is_office(public.lgx_carrier_of(kind, id, carrier_id)))
  -- …and the row must still be the driver's own job afterwards (no handing a job to someone else)
  or (kind = 'shipment' and public.lgx_is_driver(carrier_id) and public.lgx_my_job(data))
  or (kind = 'terms' and carrier_id is not null and public.lgx_is_office(carrier_id))
  or (kind in ('shipment', 'route', 'dispute') and public.lgx_is_party(supplier_id))
);
create policy lgx_docs_delete on public.lgx_docs for delete to authenticated using (public.lgx_is_platform());

-- party members see their own parties' rosters; only the platform (or service role) maintains them
create policy lgx_party_members_select on public.lgx_party_members for select to authenticated using (
  public.lgx_is_platform() or public.lgx_is_party(party_id)
);
create policy lgx_party_members_write on public.lgx_party_members for all to authenticated
  using (public.lgx_is_platform()) with check (public.lgx_is_platform());
grant insert, update, delete on public.lgx_party_members to authenticated;

-- ─── guard: what RLS cannot express column by column ───
--   · a carrier's standing (status) and a terms version's status move only by the platform
--   · once set, a shipment's parties stay put; a carrier cannot reprice a booking
create or replace function public.lgx_docs_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.lgx_is_platform() then return new; end if;
  if new.kind <> old.kind then
    raise exception 'lgx: kind is fixed' using errcode = 'insufficient_privilege';
  end if;
  if new.kind = 'carrier' and new.status is distinct from old.status then
    raise exception 'lgx: carrier standing is set by Sufra' using errcode = 'insufficient_privilege';
  end if;
  if new.kind = 'shipment' then
    if (old.carrier_id is not null and new.carrier_id is distinct from old.carrier_id)
       or (old.supplier_id is not null and new.supplier_id is distinct from old.supplier_id)
       or (old.buyer_id is not null and new.buyer_id is distinct from old.buyer_id) then
      raise exception 'lgx: shipment parties are fixed' using errcode = 'insufficient_privilege';
    end if;
    if new.amount is distinct from old.amount
       and not (public.lgx_is_manager(old.restaurant_id) or public.lgx_is_manager(old.buyer_id) or public.lgx_is_party(old.supplier_id)) then
      raise exception 'lgx: a carrier cannot reprice a booking' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lgx_docs_guard on public.lgx_docs;
create trigger lgx_docs_guard before update on public.lgx_docs for each row execute function public.lgx_docs_guard();
revoke execute on function public.lgx_docs_guard() from public, anon;
