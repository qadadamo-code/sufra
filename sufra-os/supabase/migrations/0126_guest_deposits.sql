-- 0126_guest_deposits.sql — guest-initiated booking deposits (docs/spec/guest.md §2, B5/B6)
--   reservations.deposit_outcome / deposit_intent_id   what happens to a paid deposit (refund due / refunded / forfeited)
--   guest_deposit_amount(...)      the restaurant's deposit rule (settings.guest.booking), evaluated in the venue's time zone
--   pay_booking_deposit_quote(...) SERVICE ROLE ONLY: /api/pay-intent asks it for the amount of a booking's deposit —
--                                  the browser never sends the amount (mirrors depositFor() in src/data/guestTypes.ts)
--   one open deposit intent per booking (partial unique index) → idempotent "pay deposit" taps
--   triggers: a succeeded deposit intent marks the booking paid; cancelling / no-show decides refund vs forfeit
-- Refunds themselves go through the existing /api/pay-refund (managers, gateway refund, audit) — nothing here moves money.

alter table public.reservations add column if not exists deposit_intent_id text;
-- waitlist desk: when the party was told their table is ready (the hold timer starts here)
alter table public.reservations add column if not exists notified_at timestamptz;
alter table public.reservations add column if not exists deposit_outcome text;
alter table public.reservations drop constraint if exists reservations_deposit_outcome_check;
alter table public.reservations add constraint reservations_deposit_outcome_check
  check (deposit_outcome is null or deposit_outcome in ('refund_due', 'refunded', 'forfeited'));

-- a booking can have at most one deposit intent waiting for the gateway at a time
create unique index if not exists payment_intents_open_booking_deposit
  on public.payment_intents (purpose_ref)
  where kind = 'deposit' and purpose_ref like 'booking:%' and status in ('requires_action', 'processing');

-- ───────────── the rule (whole currency per guest → units) ─────────────
create or replace function public.guest_deposit_amount(p_restaurant_id uuid, p_party int, p_starts_at timestamptz)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  b jsonb; tz text; rule text; per numeric; min_party int; peak_from int; dow int; hr int; peak boolean; peak_days int[];
begin
  select coalesce(s.guest -> 'booking', '{}'::jsonb), coalesce(r.timezone, 'Africa/Cairo') into b, tz
    from public.restaurants r left join public.settings s on s.restaurant_id = r.id where r.id = p_restaurant_id;
  if tz is null then return 0; end if;
  b := coalesce(b, '{}'::jsonb);
  -- defaults = DEFAULT_GUEST_SETTINGS.booking; clamps = guestSettingsOf()
  rule := coalesce(nullif(b ->> 'deposit', ''), 'large_parties');
  if rule not in ('off', 'large_parties', 'peak', 'always') then rule := 'large_parties'; end if;
  per := least(greatest(coalesce((b ->> 'depositPerGuest')::numeric, 100), 0), 10000);
  min_party := least(greatest(coalesce((b ->> 'depositMinParty')::int, 6), 1), 40);
  peak_from := least(greatest(coalesce((b ->> 'peakFromHour')::int, 19), 0), 23);
  select coalesce(array_agg(x::int), array[4, 5]) into peak_days
    from jsonb_array_elements_text(case when jsonb_typeof(b -> 'peakDays') = 'array' then b -> 'peakDays' else '[4,5]'::jsonb end) x;
  if rule = 'off' or per <= 0 or p_party is null or p_party < 1 then return 0; end if;
  dow := extract(dow from p_starts_at at time zone tz)::int;
  hr := extract(hour from p_starts_at at time zone tz)::int;
  peak := dow = any (peak_days) and hr >= peak_from;
  if rule = 'always' or (rule = 'large_parties' and p_party >= min_party) or (rule = 'peak' and (peak or p_party >= min_party)) then
    return round(per * p_party * 100000)::bigint;   -- units (UNITS_PER_MAJOR = 100 000)
  end if;
  return 0;
exception when invalid_text_representation or numeric_value_out_of_range then
  return 0;
end $$;

-- ───────────── quote for /api/pay-intent (service role) ─────────────
create or replace function public.pay_booking_deposit_quote(p_restaurant_id uuid, p_reservation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  r public.reservations; amt bigint;
begin
  select * into r from public.reservations where id = p_reservation_id and restaurant_id = p_restaurant_id for update;
  if not found then return null; end if;
  if r.deposit_paid then
    return jsonb_build_object('amount', r.deposit, 'paid', true, 'branchId', r.branch_id, 'status', r.status);
  end if;
  if r.status not in ('pending', 'confirmed') or r.starts_at <= now() then
    return jsonb_build_object('amount', 0, 'paid', false, 'branchId', r.branch_id, 'status', r.status, 'closed', true);
  end if;
  amt := public.guest_deposit_amount(r.restaurant_id, r.party, r.starts_at);
  if amt <> r.deposit then update public.reservations set deposit = amt, updated_at = now() where id = r.id; end if;
  return jsonb_build_object('amount', amt, 'paid', false, 'branchId', r.branch_id, 'status', r.status, 'name', r.name, 'phone', r.phone, 'startsAt', r.starts_at);
end $$;

-- ───────────── a verified deposit payment marks the booking paid ─────────────
create or replace function public.guest_deposit_paid_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'succeeded' and old.status is distinct from 'succeeded' and new.kind = 'deposit' and new.purpose_ref like 'booking:%' then
    update public.reservations
       set deposit_paid = true, deposit = greatest(deposit, new.amount), deposit_intent_id = new.id, updated_at = now()
     where restaurant_id = new.restaurant_id and id::text = substr(new.purpose_ref, 9);
  end if;
  if new.kind = 'deposit' and new.purpose_ref like 'booking:%' and new.refunded >= new.amount and new.amount > 0 and old.refunded < old.amount then
    update public.reservations set deposit_outcome = 'refunded', updated_at = now()
     where restaurant_id = new.restaurant_id and id::text = substr(new.purpose_ref, 9);
  end if;
  return new;
end $$;
drop trigger if exists guest_deposit_paid on public.payment_intents;
create trigger guest_deposit_paid after update of status, refunded on public.payment_intents
  for each row execute function public.guest_deposit_paid_trg();

-- ───────────── cancel / no-show → refund due or forfeited (the no-show policy) ─────────────
create or replace function public.guest_deposit_outcome_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hrs int;
begin
  if not new.deposit_paid or new.deposit_outcome is not null or new.status = old.status then return new; end if;
  if new.status = 'no_show' then
    new.deposit_outcome := 'forfeited';
  elsif new.status = 'cancelled' then
    select least(greatest(coalesce((s.guest -> 'booking' ->> 'refundHours')::int, 24), 0), 168) into hrs
      from public.settings s where s.restaurant_id = new.restaurant_id;
    new.deposit_outcome := case when now() <= new.starts_at - make_interval(hours => coalesce(hrs, 24)) then 'refund_due' else 'forfeited' end;
  end if;
  return new;
exception when invalid_text_representation then
  new.deposit_outcome := case when new.status = 'no_show' then 'forfeited' else 'refund_due' end;
  return new;
end $$;
drop trigger if exists guest_deposit_outcome on public.reservations;
create trigger guest_deposit_outcome before update of status on public.reservations
  for each row execute function public.guest_deposit_outcome_trg();

revoke all on function public.guest_deposit_amount(uuid, int, timestamptz) from public, anon;
revoke all on function public.pay_booking_deposit_quote(uuid, uuid) from public, anon, authenticated;
revoke all on function public.guest_deposit_paid_trg() from public, anon, authenticated;
revoke all on function public.guest_deposit_outcome_trg() from public, anon, authenticated;
grant execute on function public.guest_deposit_amount(uuid, int, timestamptz) to authenticated, service_role;
grant execute on function public.pay_booking_deposit_quote(uuid, uuid) to service_role;

-- staff screens may preview the rule; nothing here is anon (0120_security_core lockdown keeps it that way)
do $$
begin
  if to_regclass('sufra_security.rpc_exposure') is not null then
    insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
      ('guest_deposit_amount', false, true, 'booking deposit rule preview (no PII)')
    on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;
  end if;
end $$;
