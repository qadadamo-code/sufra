-- 0125_guest_experience.sql — Guest experience (docs/spec/guest.md)
--   settings.guest      jsonb: QR table · bookings · online ordering · AI waiter (defaults + clamping in src/data/guestTypes.ts)
--   booking_waitlist    "notify me if a table frees up" entries, per restaurant + branch, RLS by membership
--   anon RPCs           guest_experience_settings(slug) · guest_waitlist_join(...)
-- Public RPCs are deliberately executable by anon (the QR / booking pages have no login), return only display
-- settings (no secrets), validate every argument and are rate-limited per phone. Everything else is revoked from anon.

alter table public.settings add column if not exists guest jsonb;

-- ───────────────────────────── waitlist ─────────────────────────────
create table if not exists public.booking_waitlist (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete cascade,
  wanted_date   date not null,
  wanted_time   time,
  party         int  not null check (party between 1 and 40),
  name          text not null check (length(name) between 1 and 80),
  phone         text not null check (phone ~ '^01[0125][0-9]{8}$'),
  note          text not null default '' check (length(note) <= 200),
  status        text not null default 'waiting' check (status in ('waiting','notified','booked','expired','cancelled')),
  notified_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists booking_waitlist_day on public.booking_waitlist (restaurant_id, wanted_date, status);

alter table public.booking_waitlist enable row level security;
drop policy if exists booking_waitlist_member_read on public.booking_waitlist;
create policy booking_waitlist_member_read on public.booking_waitlist for select using (public.is_member(restaurant_id));
drop policy if exists booking_waitlist_member_write on public.booking_waitlist;
create policy booking_waitlist_member_write on public.booking_waitlist for update using (public.is_member(restaurant_id)) with check (public.is_member(restaurant_id));
drop policy if exists booking_waitlist_member_delete on public.booking_waitlist;
create policy booking_waitlist_member_delete on public.booking_waitlist for delete using (public.is_member(restaurant_id));
revoke all on public.booking_waitlist from anon;

-- ───────────────────────────── public RPCs ─────────────────────────────
create or replace function public.guest_experience_settings(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(s.guest, '{}'::jsonb)
  from public.restaurants r join public.settings s on s.restaurant_id = r.id
  where r.slug = p_slug and r.active;
$$;

create or replace function public.guest_waitlist_join(p_slug text, p_date date, p_party int, p_name text, p_phone text, p_time time default null, p_note text default '')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  rid uuid; bid uuid; tz text; n int;
begin
  select r.id, coalesce(r.timezone, 'Africa/Cairo') into rid, tz from public.restaurants r where r.slug = p_slug and r.active;
  if rid is null then raise exception 'not_found'; end if;
  if p_party is null or p_party < 1 or p_party > 40 then raise exception 'bad_party'; end if;
  if p_date is null or p_date < (now() at time zone tz)::date or p_date > (now() at time zone tz)::date + 90 then raise exception 'bad_date'; end if;
  if p_phone is null or p_phone !~ '^01[0125][0-9]{8}$' then raise exception 'bad_phone'; end if;
  if coalesce(length(btrim(p_name)), 0) = 0 then raise exception 'bad_name'; end if;
  -- one active entry per phone per day, max 5 per phone per restaurant per 24h
  select count(*) into n from public.booking_waitlist w where w.restaurant_id = rid and w.phone = p_phone and w.created_at > now() - interval '24 hours';
  if n >= 5 then raise exception 'too_many'; end if;
  if exists (select 1 from public.booking_waitlist w where w.restaurant_id = rid and w.phone = p_phone and w.wanted_date = p_date and w.status = 'waiting') then
    return jsonb_build_object('ok', true, 'repeat', true);
  end if;
  select b.id into bid from public.branches b where b.restaurant_id = rid order by b.is_default desc nulls last limit 1;
  insert into public.booking_waitlist (restaurant_id, branch_id, wanted_date, wanted_time, party, name, phone, note)
  values (rid, bid, p_date, p_time, p_party, left(btrim(p_name), 80), p_phone, left(coalesce(p_note, ''), 200));
  return jsonb_build_object('ok', true, 'repeat', false);
end $$;

revoke all on function public.guest_experience_settings(text) from public;
revoke all on function public.guest_waitlist_join(text, date, int, text, text, time, text) from public;
grant execute on function public.guest_experience_settings(text) to anon, authenticated;
grant execute on function public.guest_waitlist_join(text, date, int, text, text, time, text) to anon, authenticated;

-- keep the two public RPCs on the security team's anon allowlist (0120_security_core: lockdown() re-runs on deploy)
do $$
begin
  if to_regclass('sufra_security.rpc_exposure') is not null then
    insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
      ('guest_experience_settings', true, true, 'guest (display settings, no secrets)'),
      ('guest_waitlist_join', true, true, 'guest booking waitlist (validated, per-phone cap)')
    on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;
  end if;
end $$;
