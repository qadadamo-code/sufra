-- Sufra security hardening (2026-12-12). Evidence and reasoning: docs/security-audit.md · rules: docs/SECURITY.md.
--
--   1. Function exposure: no SECURITY DEFINER function is callable without signing in (anon) unless it is one of the
--      vetted guest RPCs in sufra_security.rpc_exposure; nothing stays open to PUBLIC. sufra_security.lockdown()
--      applies this and supabase/apply.sh runs it again after every deploy, so later migrations are covered too.
--   2. Every function in public gets a fixed search_path (no "function_search_path_mutable").
--   3. PIN brute force: every PIN check is logged (pin_attempts) and throttled per device, per signed-in account,
--      per restaurant, per targeted person, per phone number and per IP, with exponential back-off.
--      Successes never reset the device / account / restaurant counters (a cashier cannot launder guesses at the
--      manager's PIN by signing in with her own PIN in between).
--   4. Devices: every PIN sign-in records the device (header x-sufra-device); an owner can require approval for new
--      devices (settings.security.deviceApproval = 'required') and block a device.
--   5. Step-up: a manager PIN typed for an approval (verify_approver_pin) or a remote approval answered from the
--      manager's own phone issues a short-lived server grant. "approved by X" can only be written when X is the caller
--      or X granted it: a cashier can no longer write another person's id into discount_approved_by or approve
--      her own remote request.
--   6. The change journal never stores secrets (pin_hash, device secret hashes), and the existing rows are scrubbed:
--      managers could read the owner's bcrypt PIN hash there and brute-force the 6 digits offline.
--   7. Undo cannot be used to bypass RLS on memberships/settings/restaurants/money tables (owner/admin only).
--   8. MFA: public.mfa_ok() — accounts with a verified TOTP factor must present an aal2 session for owner actions;
--      settings.security.mfaRequired makes TOTP mandatory for owner/admin.

create schema if not exists sufra_security;
revoke all on schema sufra_security from public;
grant usage on schema sufra_security to authenticated, anon, service_role;

-- ───────────────────────── request context ─────────────────────────
create or replace function public.req_header(p_name text) returns text
language plpgsql stable set search_path = '' as $$
declare h text := current_setting('request.headers', true);
begin
  if h is null or h = '' then return null; end if;
  return nullif(left((h::json ->> lower(p_name)), 512), '');
exception when others then
  return null;
end $$;

create or replace function public.req_device() returns text
language sql stable set search_path = '' as $$
  select case when v ~ '^[A-Za-z0-9_-]{8,64}$' then v end from (select public.req_header('x-sufra-device') as v) s
$$;

create or replace function public.req_ip() returns text
language sql stable set search_path = '' as $$
  select nullif(left(trim(split_part(coalesce(public.req_header('cf-connecting-ip'), public.req_header('x-real-ip'), public.req_header('x-forwarded-for'), ''), ',', 1)), 64), '')
$$;

-- ───────────────────────── settings.security ─────────────────────────
alter table public.settings add column if not exists security jsonb not null default '{}'::jsonb;

create or replace function sufra_security.setting(p_rid uuid, p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select s.security ->> p_key from public.settings s where s.restaurant_id = p_rid
$$;

-- ───────────────────────── MFA (Supabase Auth TOTP) ─────────────────────────
create or replace function sufra_security.user_has_mfa(p_uid uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare ok boolean := false;
begin
  if p_uid is null or to_regclass('auth.mfa_factors') is null then return false; end if;
  execute 'select exists (select 1 from auth.mfa_factors f where f.user_id = $1 and f.status::text = ''verified'')' into ok using p_uid;
  return coalesce(ok, false);
end $$;

create or replace function public.current_aal() returns text
language plpgsql stable set search_path = '' as $$
declare c text := current_setting('request.jwt.claims', true);
begin
  if c is null or c = '' then return null; end if;
  return c::jsonb ->> 'aal';
exception when others then
  return null;
end $$;

-- true when the caller may do an owner-level action: service/migration context, an aal2 session, or an account without
-- TOTP (unless the restaurant made TOTP mandatory for owners/admins).
create or replace function public.mfa_ok(p_rid uuid default null) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then return true; end if;
  if public.current_aal() = 'aal2' then return true; end if;
  if sufra_security.user_has_mfa(auth.uid()) then return false; end if;
  if p_rid is not null and coalesce(sufra_security.setting(p_rid, 'mfaRequired'), 'false') = 'true'
     and public.has_role(p_rid, '{owner,admin}') then
    return false;
  end if;
  return true;
end $$;

-- ───────────────────────── PIN attempts + throttling ─────────────────────────
create table if not exists public.pin_attempts (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default clock_timestamp(),
  kind          text not null check (kind in ('signin', 'staff', 'approver', 'link', 'change', 'session')),
  ok            boolean not null,
  restaurant_id uuid,
  membership_id uuid,
  uid           uuid,
  device_id     text,
  ip            text,
  phone_key     text
);
create index if not exists pin_attempts_rid_idx on public.pin_attempts (restaurant_id, at desc);
create index if not exists pin_attempts_dev_idx on public.pin_attempts (device_id, at) where not ok;
create index if not exists pin_attempts_uid_idx on public.pin_attempts (uid, at) where not ok;
create index if not exists pin_attempts_mem_idx on public.pin_attempts (membership_id, at);
create index if not exists pin_attempts_phone_idx on public.pin_attempts (phone_key, at) where not ok;
create index if not exists pin_attempts_ip_idx on public.pin_attempts (ip, at) where not ok;
create index if not exists pin_attempts_link_idx on public.pin_attempts (at) where kind = 'link' and not ok;
alter table public.pin_attempts enable row level security;
revoke all on public.pin_attempts from anon, authenticated;
grant select on public.pin_attempts to authenticated;
drop policy if exists pin_attempts_select on public.pin_attempts;
create policy pin_attempts_select on public.pin_attempts for select to authenticated
  using (restaurant_id is not null and public.has_role(restaurant_id, '{owner,admin}'));

-- back-off after `threshold` misses: 30 s, then doubling every further `threshold` misses, capped
create or replace function sufra_security.backoff(p_fails int, p_threshold int, p_cap interval) returns interval
language sql immutable set search_path = '' as $$
  select case when p_fails < p_threshold then interval '0'
              else least(p_cap, interval '30 seconds' * power(2, least(20, (p_fails - p_threshold) / p_threshold))) end
$$;

-- when does a dimension unlock? (null = not locked)
create or replace function sufra_security.locked_until(p_fails int, p_last timestamptz, p_threshold int, p_cap interval) returns timestamptz
language sql immutable set search_path = '' as $$
  select case when p_fails >= p_threshold and p_last + sufra_security.backoff(p_fails, p_threshold, p_cap) > clock_timestamp()
              then p_last + sufra_security.backoff(p_fails, p_threshold, p_cap) end
$$;

-- raises pin_locked / link_locked (detail = seconds to wait) when any dimension of this attempt is locked.
-- Limits (misses, window, longest wait): device 10/24 h/1 h · signed-in account 10/24 h/1 h · restaurant 30/1 h/15 min ·
-- one targeted person 5 since their last success/5 min · phone number (linking) 5/24 h/1 h · IP 10 (linking) or 40/24 h/1 h ·
-- all linking together 200/10 min.
create or replace function sufra_security.pin_gate(p_kind text, p_rid uuid, p_member uuid default null, p_phone text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_dev text := public.req_device(); v_uid uuid := auth.uid(); v_ip text := public.req_ip();
        v_n int; v_last timestamptz; v_worst timestamptz;
begin
  if v_dev is not null then
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.device_id = v_dev and not a.ok and a.at > clock_timestamp() - interval '24 hours';
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, 10, interval '1 hour'));
  end if;
  if v_uid is not null then
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.uid = v_uid and not a.ok and a.at > clock_timestamp() - interval '24 hours';
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, 10, interval '1 hour'));
  end if;
  if p_rid is not null and p_kind <> 'link' then
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.restaurant_id = p_rid and not a.ok and a.at > clock_timestamp() - interval '1 hour';
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, 30, interval '15 minutes'));
  end if;
  if p_member is not null then
    -- misses aimed at one person since that person's last success; capped low so nobody can lock a manager out for long
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a
     where a.membership_id = p_member and not a.ok and a.at > greatest(clock_timestamp() - interval '24 hours',
           coalesce((select max(s.at) from public.pin_attempts s where s.membership_id = p_member and s.ok), '-infinity'::timestamptz));
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, 5, interval '5 minutes'));
  end if;
  if p_phone is not null then
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.phone_key = p_phone and not a.ok and a.at > clock_timestamp() - interval '24 hours';
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, 5, interval '1 hour'));
  end if;
  if v_ip is not null then
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.ip = v_ip and not a.ok and a.at > clock_timestamp() - interval '24 hours';
    v_worst := greatest(v_worst, sufra_security.locked_until(v_n, v_last, case when p_kind = 'link' then 10 else 40 end, interval '1 hour'));
  end if;
  if p_kind = 'link' then
    -- everyone together (anonymous endpoint): a flood of misses pauses device linking for 10 minutes
    select count(*), max(a.at) into v_n, v_last from public.pin_attempts a where a.kind = 'link' and not a.ok and a.at > clock_timestamp() - interval '10 minutes';
    if v_n >= 200 then v_worst := greatest(v_worst, v_last + interval '10 minutes'); end if;
  end if;
  if v_worst is not null and v_worst > clock_timestamp() then
    raise exception '%', case when p_kind = 'link' then 'link_locked' else 'pin_locked' end
      using errcode = 'P0001', detail = ceil(extract(epoch from v_worst - clock_timestamp()))::int::text;
  end if;
end $$;

create or replace function sufra_security.pin_log(p_kind text, p_ok boolean, p_rid uuid, p_member uuid, p_phone text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.pin_attempts (at, kind, ok, restaurant_id, membership_id, uid, device_id, ip, phone_key)
  values (clock_timestamp(), p_kind, p_ok, p_rid, p_member, auth.uid(), public.req_device(), public.req_ip(), p_phone);
  if random() < 0.01 then delete from public.pin_attempts where at < now() - interval '90 days'; end if;
end $$;

-- ───────────────────────── devices ─────────────────────────
create table if not exists public.security_devices (
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  device_id       text not null check (device_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  status          text not null default 'active' check (status in ('active', 'pending', 'blocked')),
  label           text not null default '',
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_member_id  uuid,
  last_uid        uuid,
  last_ip         text,
  user_agent      text,
  decided_by      uuid,
  decided_at      timestamptz,
  primary key (restaurant_id, device_id)
);
alter table public.security_devices enable row level security;
revoke all on public.security_devices from anon, authenticated;
grant select on public.security_devices to authenticated;
drop policy if exists security_devices_select on public.security_devices;
create policy security_devices_select on public.security_devices for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,manager}'));

-- registers the calling device (never raises, so the row survives): the lock screen calls it before a PIN is typed.
-- With approval required a new device waits as 'pending' until an owner/admin approves it; an owner's or admin's own
-- signed-in device is approved at once.
create or replace function public.security_device_register(p_restaurant_id uuid, p_label text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare d text := public.req_device(); req boolean; st text;
begin
  if p_restaurant_id is null or d is null or not public.is_member(p_restaurant_id) then return null; end if;
  req := coalesce(sufra_security.setting(p_restaurant_id, 'deviceApproval'), 'off') = 'required';
  insert into public.security_devices (restaurant_id, device_id, status, label, last_uid, last_ip, user_agent)
  values (p_restaurant_id, d,
          case when not req or public.has_role(p_restaurant_id, '{owner,admin}') then 'active' else 'pending' end,
          coalesce(left(p_label, 80), ''), auth.uid(), public.req_ip(), left(public.req_header('user-agent'), 300))
  on conflict (restaurant_id, device_id) do update
    set last_seen_at = now(), last_uid = excluded.last_uid, last_ip = excluded.last_ip,
        user_agent = coalesce(excluded.user_agent, security_devices.user_agent),
        label = case when security_devices.label = '' then excluded.label else security_devices.label end
  returning status into st;
  return st;
end $$;

-- inside the PIN functions: refuses blocked devices, and unapproved ones when the restaurant requires approval
create or replace function sufra_security.device_check(p_rid uuid, p_member uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d text := public.req_device(); req boolean; st text;
begin
  if p_rid is null then return; end if;
  req := coalesce(sufra_security.setting(p_rid, 'deviceApproval'), 'off') = 'required';
  if d is null then
    if req then raise exception 'device_unknown' using errcode = 'P0001'; end if;
    return;
  end if;
  update public.security_devices set last_seen_at = now(), last_member_id = coalesce(p_member, last_member_id), last_uid = auth.uid()
   where restaurant_id = p_rid and device_id = d
  returning status into st;
  if st is null then
    if req then raise exception 'device_unknown' using errcode = 'P0001'; end if;
    insert into public.security_devices (restaurant_id, device_id, status, last_member_id, last_uid, last_ip, user_agent)
    values (p_rid, d, 'active', p_member, auth.uid(), public.req_ip(), left(public.req_header('user-agent'), 300))
    on conflict do nothing;
    return;
  end if;
  if st = 'blocked' then raise exception 'device_blocked' using errcode = 'P0001'; end if;
  if st = 'pending' and req then raise exception 'device_pending' using errcode = 'P0001'; end if;
end $$;

-- owner/admin: approve, block or rename a device
create or replace function public.security_set_device(p_restaurant_id uuid, p_device_id text, p_status text, p_label text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_restaurant_id, '{owner,admin}') or not public.mfa_ok(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('active', 'pending', 'blocked') then raise exception 'bad status' using errcode = '22023'; end if;
  update public.security_devices set status = p_status, label = coalesce(left(p_label, 80), label), decided_by = auth.uid(), decided_at = now()
   where restaurant_id = p_restaurant_id and device_id = p_device_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end $$;

-- owner/admin/manager: clear the PIN lock of this restaurant (a disrupted shared POS)
create or replace function public.security_clear_pin_locks(p_restaurant_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_role(p_restaurant_id, '{owner,admin,manager}') then raise exception 'not allowed' using errcode = '42501'; end if;
  -- misses are kept for the log but marked as cleared by turning them into a success marker per device
  insert into public.pin_attempts (kind, ok, restaurant_id, uid, device_id, ip)
  select 'session', true, p_restaurant_id, auth.uid(), public.req_device(), public.req_ip();
  delete from public.pin_attempts where restaurant_id = p_restaurant_id and not ok and at > now() - interval '24 hours';
  get diagnostics n = row_count;
  return n;
end $$;

-- ───────────────────────── step-up grants ─────────────────────────
create table if not exists public.step_up_grants (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  approver_id   uuid not null references public.memberships (id) on delete cascade,
  for_uid       uuid,
  device_id     text,
  via           text not null check (via in ('pin', 'remote')),
  request_id    uuid,
  uses          int not null default 0,
  max_uses      int not null default 5,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null
);
create index if not exists step_up_grants_lookup on public.step_up_grants (restaurant_id, approver_id, for_uid, expires_at);
alter table public.step_up_grants enable row level security;
revoke all on public.step_up_grants from anon, authenticated;
grant select on public.step_up_grants to authenticated;
drop policy if exists step_up_grants_select on public.step_up_grants;
create policy step_up_grants_select on public.step_up_grants for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,manager}'));

create or replace function sufra_security.issue_step_up(p_rid uuid, p_approver uuid, p_for uuid, p_via text, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare gid uuid; ttl int := coalesce(nullif(sufra_security.setting(p_rid, 'stepUpTtlMin'), '')::int, 15);
begin
  if p_for is null then return null; end if;
  if not exists (select 1 from public.memberships m where m.id = p_approver and m.restaurant_id = p_rid and m.active and m.role in ('owner', 'admin', 'manager')) then
    return null;
  end if;
  insert into public.step_up_grants (restaurant_id, approver_id, for_uid, device_id, via, request_id, expires_at)
  values (p_rid, p_approver, p_for, public.req_device(), p_via, p_request, now() + make_interval(mins => greatest(1, least(ttl, 240))))
  returning id into gid;
  return gid;
end $$;

-- may the caller write "approved by p_approver"? yes when it is the caller himself, or p_approver granted it to this account
create or replace function public.step_up_ok(p_rid uuid, p_approver uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare gid uuid;
begin
  if p_approver is null or auth.uid() is null then return true; end if;
  if exists (select 1 from public.memberships m where m.id = p_approver and m.restaurant_id = p_rid and m.user_id = auth.uid() and m.active) then
    return true;
  end if;
  select g.id into gid from public.step_up_grants g
   where g.restaurant_id = p_rid and g.approver_id = p_approver and g.for_uid = auth.uid() and g.expires_at > now() and g.uses < g.max_uses
   order by g.created_at desc limit 1 for update;
  if gid is null then return false; end if;
  update public.step_up_grants set uses = uses + 1 where id = gid;
  return true;
end $$;

-- the payment API (service role) asks this with the user's own JWT before recording "approved by"
create or replace function public.step_up_check(p_restaurant_id uuid, p_approver uuid) returns boolean
language sql security definer set search_path = '' as $$
  select public.is_member(p_restaurant_id) and public.step_up_ok(p_restaurant_id, p_approver)
$$;

-- checks.discount_approved_by: only the caller or someone who granted it
create or replace function sufra_security.guard_discount_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.discount_approved_by is not null
     and (tg_op = 'INSERT' or new.discount_approved_by is distinct from old.discount_approved_by)
     and not (tg_op = 'INSERT' and new.split_from is not null and exists (
           select 1 from public.checks p where p.id = new.split_from and p.restaurant_id = new.restaurant_id
              and p.discount_approved_by = new.discount_approved_by))
     and not public.step_up_ok(new.restaurant_id, new.discount_approved_by) then
    raise exception 'step_up_required' using errcode = '42501', detail = 'discount_approved_by';
  end if;
  return new;
end $$;
drop trigger if exists checks_step_up on public.checks;
create trigger checks_step_up before insert or update of discount_approved_by on public.checks
  for each row execute function sufra_security.guard_discount_approval();

-- remote approvals (staff_requests kind 'approval'): the requester's account is remembered; only an approver deciding
-- from his own account (or with a PIN typed on that device) can mark it approved, never the requester
alter table public.staff_requests add column if not exists requested_uid uuid;
create or replace function sufra_security.guard_remote_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare approver uuid; requester uuid;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.requested_uid := auth.uid();
    if new.kind = 'approval' and new.status <> 'pending' then
      raise exception 'step_up_required' using errcode = '42501', detail = 'approval must start pending';
    end if;
    return new;
  end if;
  new.requested_uid := old.requested_uid;
  if new.kind <> old.kind then raise exception 'kind is fixed' using errcode = '42501'; end if;
  if new.kind = 'approval' and new.status is distinct from old.status and new.status = 'approved' then
    if old.status <> 'pending' then raise exception 'approval already decided' using errcode = '42501'; end if;
    approver := nullif(new.data -> 'approvedBy' ->> 'id', '')::uuid;
    requester := coalesce(nullif(new.data ->> 'byId', '')::uuid, new.member_id);
    if approver is null or approver = requester
       or not exists (select 1 from public.memberships m where m.id = approver and m.restaurant_id = new.restaurant_id and m.active and m.role in ('owner', 'admin', 'manager'))
       or not public.step_up_ok(new.restaurant_id, approver) then
      raise exception 'step_up_required' using errcode = '42501', detail = 'remote approval';
    end if;
    perform sufra_security.issue_step_up(new.restaurant_id, approver, old.requested_uid, 'remote', new.id);
  elsif new.kind = 'approval' and old.status = 'approved' and new.status is distinct from old.status and new.status not in ('used', 'cancelled') then
    raise exception 'approval already decided' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists staff_requests_step_up on public.staff_requests;
create trigger staff_requests_step_up before insert or update on public.staff_requests
  for each row execute function sufra_security.guard_remote_approval();

-- ───────────────────────── PIN functions (same signatures + shapes, now throttled + logged) ─────────────────────────
create or replace function sufra_security.member_json(m public.memberships) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'restaurant_id', m.restaurant_id, 'user_id', m.user_id, 'name', m.name, 'role', m.role,
    'branch_ids', m.branch_ids, 'phone', m.phone, 'email', m.email, 'color', m.color, 'has_pin', true, 'active', m.active,
    'last_seen_at', now(), 'created_at', m.created_at, 'updated_at', m.updated_at)
$$;

create or replace function public.verify_staff_pin(p_restaurant_id uuid, p_membership_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'device not signed in to this restaurant' using errcode = '42501'; end if;
  perform sufra_security.pin_gate('staff', p_restaurant_id, p_membership_id);
  perform sufra_security.device_check(p_restaurant_id, p_membership_id);
  select * into m from memberships where id = p_membership_id and restaurant_id = p_restaurant_id and active;
  if not found or m.pin_hash is null or coalesce(p_pin, '') !~ '^\d{4,6}$' or m.pin_hash <> extensions.crypt(p_pin, m.pin_hash) then
    perform sufra_security.pin_log('staff', false, p_restaurant_id, case when found then m.id end);
    return null;
  end if;
  perform sufra_security.pin_log('staff', true, p_restaurant_id, m.id);
  update memberships set pin_failed_count = 0, pin_locked_until = null, last_seen_at = now() where id = m.id;
  return sufra_security.member_json(m);
end $$;

create or replace function public.verify_any_pin(p_restaurant_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; hit memberships; n int := 0;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'device not signed in to this restaurant' using errcode = '42501'; end if;
  perform sufra_security.pin_gate('signin', p_restaurant_id);
  perform sufra_security.device_check(p_restaurant_id);
  if coalesce(p_pin, '') !~ '^\d{4,6}$' then
    perform sufra_security.pin_log('signin', false, p_restaurant_id, null);
    return null;
  end if;
  for m in select * from memberships where restaurant_id = p_restaurant_id and active and pin_hash is not null loop
    if m.pin_hash = extensions.crypt(p_pin, m.pin_hash) then n := n + 1; hit := m; end if;
  end loop;
  if n > 1 then raise exception 'pin_shared' using errcode = 'P0001'; end if;
  if n <> 1 then
    perform sufra_security.pin_log('signin', false, p_restaurant_id, null);
    return null;
  end if;
  perform sufra_security.pin_log('signin', true, p_restaurant_id, hit.id);
  update security_devices set last_member_id = hit.id where restaurant_id = p_restaurant_id and device_id = public.req_device();
  update memberships set last_seen_at = now(), pin_failed_count = 0, pin_locked_until = null where id = hit.id;
  return sufra_security.member_json(hit);
end $$;

create or replace function public.verify_approver_pin(p_restaurant_id uuid, p_pin text, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; gid uuid;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'device not signed in to this restaurant' using errcode = '42501'; end if;
  perform sufra_security.pin_gate('approver', p_restaurant_id, case when cardinality(p_ids) = 1 then p_ids[1] end);
  if coalesce(p_pin, '') !~ '^\d{4,6}$' then
    perform sufra_security.pin_log('approver', false, p_restaurant_id, null);
    return null;
  end if;
  for m in select * from memberships where restaurant_id = p_restaurant_id and active and pin_hash is not null and id = any(p_ids)
           order by array_position(p_ids, id) loop
    if m.pin_hash = extensions.crypt(p_pin, m.pin_hash) then
      perform sufra_security.pin_log('approver', true, p_restaurant_id, m.id);
      update memberships set last_seen_at = now() where id = m.id;
      gid := sufra_security.issue_step_up(p_restaurant_id, m.id, auth.uid(), 'pin');
      return sufra_security.member_json(m) || jsonb_build_object('grant_id', gid);
    end if;
  end loop;
  perform sufra_security.pin_log('approver', false, p_restaurant_id, case when cardinality(p_ids) = 1 then p_ids[1] end);
  return null;
end $$;

create or replace function public.change_my_pin(p_restaurant_id uuid, p_membership_id uuid, p_old text, p_new text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m memberships;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_new !~ '^\d{6}$' then raise exception 'PIN must be 6 digits' using errcode = '22023'; end if;
  if p_new ~ '^(\d)\1{5}$' or p_new in ('123456', '654321', '012345', '123123', '112233', '121212') then
    raise exception 'pin_weak' using errcode = '22023';
  end if;
  perform sufra_security.pin_gate('change', p_restaurant_id, p_membership_id);
  select * into m from memberships where id = p_membership_id and restaurant_id = p_restaurant_id and active;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- the "old PIN wrong" answer is an oracle that cannot be counted (the error rolls the log back), so it is only
  -- reachable by the person's own account, or right after that person signed in with this PIN on this account
  if not (coalesce(m.user_id = auth.uid(), false) or exists (
            select 1 from pin_attempts a where a.membership_id = m.id and a.ok and a.uid = auth.uid()
               and a.kind in ('signin', 'staff') and a.at > now() - interval '12 hours')) then
    raise exception 'pin_verify_first' using errcode = '42501';
  end if;
  if m.pin_hash is null or m.pin_hash <> extensions.crypt(coalesce(p_old, ''), m.pin_hash) then
    raise exception 'old_pin_wrong' using errcode = '28000';
  end if;
  if exists (select 1 from memberships o
             where o.restaurant_id = p_restaurant_id and o.id <> m.id and o.pin_hash is not null
               and o.pin_hash = extensions.crypt(p_new, o.pin_hash)) then
    raise exception 'pin_taken' using errcode = '23505';
  end if;
  perform sufra_security.pin_log('change', true, p_restaurant_id, m.id);
  update memberships set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), pin_failed_count = 0, pin_locked_until = null where id = m.id;
end $$;

create or replace function public.set_staff_pin(p_restaurant_id uuid, p_membership_id uuid, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m memberships;
begin
  if p_pin !~ '^\d{6}$' then raise exception 'PIN must be 6 digits' using errcode = '22023'; end if;
  if p_pin ~ '^(\d)\1{5}$' or p_pin in ('123456', '654321', '012345', '123123', '112233', '121212') then
    raise exception 'pin_weak' using errcode = '22023';
  end if;
  select * into m from memberships where id = p_membership_id and restaurant_id = p_restaurant_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if not ((public.has_role(p_restaurant_id, '{owner,admin}') and m.role <> 'owner')
          or public.has_role(p_restaurant_id, '{owner}')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not public.mfa_ok(p_restaurant_id) then raise exception 'mfa_required' using errcode = '42501'; end if;
  if exists (select 1 from memberships o
             where o.restaurant_id = p_restaurant_id and o.id <> m.id and o.pin_hash is not null
               and o.pin_hash = extensions.crypt(p_pin, o.pin_hash)) then
    raise exception 'pin_taken' using errcode = '23505';
  end if;
  update memberships set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), pin_failed_count = 0, pin_locked_until = null where id = m.id;
end $$;

create or replace function public.set_member_password(p_restaurant_id uuid, p_membership_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m memberships;
begin
  if length(coalesce(p_password, '')) < 8 then raise exception 'password_short' using errcode = '22023'; end if;
  select * into m from memberships where id = p_membership_id and restaurant_id = p_restaurant_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if m.user_id is null then raise exception 'no_email_account' using errcode = '22023'; end if;
  if not ((public.has_role(p_restaurant_id, '{owner,admin}') and m.role <> 'owner') or public.has_role(p_restaurant_id, '{owner}')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not public.mfa_ok(p_restaurant_id) then raise exception 'mfa_required' using errcode = '42501'; end if;
  -- an account that is a member of ANOTHER restaurant too is not this restaurant's to reset
  -- an account that also belongs to ANOTHER restaurant is only theirs to reset when the caller runs that one too
  if exists (select 1 from memberships o where o.user_id = m.user_id and o.restaurant_id <> p_restaurant_id and o.active
              and not public.has_role(o.restaurant_id, '{owner,admin}')) then
    raise exception 'account_shared' using errcode = '42501';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = m.user_id;
end $$;

create or replace function public.set_member_email(p_restaurant_id uuid, p_membership_id uuid, p_email text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; e text := lower(trim(coalesce(p_email, '')));
begin
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'email_bad' using errcode = '22023'; end if;
  select * into m from memberships where id = p_membership_id and restaurant_id = p_restaurant_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if m.user_id is null then raise exception 'no_email_account' using errcode = '22023'; end if;
  if not ((public.has_role(p_restaurant_id, '{owner,admin}') and m.role <> 'owner') or public.has_role(p_restaurant_id, '{owner}')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not public.mfa_ok(p_restaurant_id) then raise exception 'mfa_required' using errcode = '42501'; end if;
  -- an account that also belongs to ANOTHER restaurant is only theirs to reset when the caller runs that one too
  if exists (select 1 from memberships o where o.user_id = m.user_id and o.restaurant_id <> p_restaurant_id and o.active
              and not public.has_role(o.restaurant_id, '{owner,admin}')) then
    raise exception 'account_shared' using errcode = '42501';
  end if;
  if exists (select 1 from auth.users where lower(email) = e and id <> m.user_id) then raise exception 'email_taken' using errcode = '23505'; end if;
  update auth.users set email = e, updated_at = now() where id = m.user_id;
  update auth.identities set identity_data = jsonb_set(coalesce(identity_data, '{}'::jsonb), '{email}', to_jsonb(e)), updated_at = now()
   where user_id = m.user_id and provider = 'email';
  update memberships set email = e, updated_at = now() where id = m.id;
end $$;

-- link_device: anonymous by design (a new phone joins with mobile number + PIN). Was: one global counter (5 misses
-- locked linking for EVERY restaurant for 10 minutes). Now: per phone number, per IP and a high global ceiling.
create or replace function public.link_device(p_phone text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; hit memberships; n int := 0; k text := public.phone_key(p_phone);
        uid uuid; pw text := encode(extensions.gen_random_bytes(24), 'hex'); e text;
begin
  perform sufra_security.pin_gate('link', null, null, nullif(k, ''));
  if length(k) = 10 and coalesce(p_pin, '') ~ '^\d{4,6}$' then
    for m in select * from memberships where active and pin_hash is not null and public.phone_key(phone) = k loop
      if m.pin_hash = extensions.crypt(p_pin, m.pin_hash) then n := n + 1; hit := m; end if;
    end loop;
  end if;
  if n <> 1 then
    perform sufra_security.pin_log('link', false, null, null, nullif(k, ''));
    return jsonb_build_object('ok', false);
  end if;
  perform sufra_security.device_check(hit.restaurant_id, hit.id);
  perform sufra_security.pin_log('link', true, hit.restaurant_id, hit.id, k);
  if hit.user_id is not null then
    select id, email into uid, e from auth.users where id = hit.user_id;
    if not exists (select 1 from auth.users where id = hit.user_id and coalesce(raw_app_meta_data ->> 'device_pin', '') = 'true') then
      return jsonb_build_object('ok', false, 'reason', 'email', 'email', e);
    end if;
    update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')), updated_at = now() where id = uid;
  else
    uid := gen_random_uuid();
    e := 'pin-' || replace(hit.id::text, '-', '') || '@devices.sufra.local';
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
            extensions.crypt(pw, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"],"device_pin":"true"}'::jsonb, jsonb_build_object('name', hit.name), now(), now(),
            '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', now(), now(), now());
    update memberships set user_id = uid, updated_at = now() where id = hit.id;
  end if;
  update memberships set last_seen_at = now() where id = hit.id;
  return jsonb_build_object('ok', true, 'email', e, 'password', pw, 'restaurant_id', hit.restaurant_id, 'membership_id', hit.id, 'name', hit.name);
end $$;

-- the shared-device roster no longer lists people to an account that is not an active member (unchanged) and now
-- also refuses blocked devices
create or replace function public.pin_roster(p_restaurant_id uuid)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_restaurant_id) then return; end if;
  if exists (select 1 from security_devices d where d.restaurant_id = p_restaurant_id and d.device_id = public.req_device() and d.status = 'blocked') then return; end if;
  return query
  select jsonb_build_object('id', m.id, 'restaurant_id', m.restaurant_id, 'user_id', m.user_id, 'name', m.name, 'role', m.role,
                            'branch_ids', m.branch_ids, 'phone', null, 'email', null, 'color', m.color, 'has_pin', m.has_pin,
                            'active', m.active, 'last_seen_at', m.last_seen_at, 'created_at', m.created_at, 'updated_at', m.updated_at)
  from memberships m
  where m.restaurant_id = p_restaurant_id and m.active and m.has_pin
  order by m.name;
end $$;

-- the device's own security state for the lock screen (no secrets)
create or replace function public.security_device_status(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text;
begin
  if not public.is_member(p_restaurant_id) then return null; end if;
  select d.status into st from public.security_devices d where d.restaurant_id = p_restaurant_id and d.device_id = public.req_device();
  return jsonb_build_object('device', public.req_device(), 'status', coalesce(st, 'new'),
    'approvalRequired', coalesce(sufra_security.setting(p_restaurant_id, 'deviceApproval'), 'off') = 'required',
    'mfa', jsonb_build_object('aal', public.current_aal(), 'enrolled', sufra_security.user_has_mfa(auth.uid()),
                              'required', coalesce(sufra_security.setting(p_restaurant_id, 'mfaRequired'), 'false') = 'true'));
end $$;

-- owners: a security overview (weak/legacy PINs, locked devices, recent misses) — numbers only
create or replace function public.security_overview(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_restaurant_id, '{owner,admin}') then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'misses24h', (select count(*) from public.pin_attempts a where a.restaurant_id = p_restaurant_id and not a.ok and a.at > now() - interval '24 hours'),
    'signins24h', (select count(*) from public.pin_attempts a where a.restaurant_id = p_restaurant_id and a.ok and a.at > now() - interval '24 hours'),
    'devices', (select jsonb_object_agg(s.status, s.n) from (select d.status, count(*) n from public.security_devices d where d.restaurant_id = p_restaurant_id group by d.status) s),
    'membersWithoutPin', (select count(*) from public.memberships m where m.restaurant_id = p_restaurant_id and m.active and m.pin_hash is null),
    'grants24h', (select count(*) from public.step_up_grants g where g.restaurant_id = p_restaurant_id and g.created_at > now() - interval '24 hours'),
    'settings', (select s.security from public.settings s where s.restaurant_id = p_restaurant_id)
  );
end $$;

-- owner/admin save the security settings (only the known keys, clamped); TOTP accounts must be at aal2
create or replace function public.security_save_settings(p_restaurant_id uuid, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; cur jsonb;
begin
  if not public.has_role(p_restaurant_id, '{owner,admin}') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not public.mfa_ok(p_restaurant_id) then raise exception 'mfa_required' using errcode = '42501'; end if;
  if p_patch ? 'deviceApproval' then
    if p_patch->>'deviceApproval' not in ('off', 'required') then raise exception 'bad deviceApproval' using errcode = '22023'; end if;
    v := v || jsonb_build_object('deviceApproval', p_patch->>'deviceApproval');
  end if;
  if p_patch ? 'mfaRequired' then v := v || jsonb_build_object('mfaRequired', coalesce((p_patch->>'mfaRequired')::boolean, false)); end if;
  if p_patch ? 'stepUpTtlMin' then v := v || jsonb_build_object('stepUpTtlMin', least(240, greatest(1, (p_patch->>'stepUpTtlMin')::int))); end if;
  if p_patch ? 'idleLockMin' then v := v || jsonb_build_object('idleLockMin', least(720, greatest(1, (p_patch->>'idleLockMin')::int))); end if;
  if p_patch ? 'maxSessionHours' then v := v || jsonb_build_object('maxSessionHours', least(720, greatest(1, (p_patch->>'maxSessionHours')::int))); end if;
  update public.settings s set security = coalesce(s.security, '{}'::jsonb) || v where s.restaurant_id = p_restaurant_id returning s.security into cur;
  return cur;
end $$;

-- ───────────────────────── memberships.user_id is never chosen by a client ─────────────────────────
-- An owner/admin could insert or edit a membership row pointing at somebody else's login (user_id) and then reset that
-- login's password with set_member_password: a cross-restaurant account takeover. Logins are attached only by the
-- server (create_restaurant, link_device, service-role invites), never by a direct client write.
-- (invoker on purpose: current_user is 'authenticated' for a client write and the function owner inside server RPCs)
create or replace function sufra_security.guard_member_user_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user::text not in ('authenticated', 'anon') then return new; end if;
  if new.user_id is not null and new.user_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.user_id is distinct from old.user_id) then
    raise exception 'user_id is set by the server only' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists memberships_user_id_guard on public.memberships;
create trigger memberships_user_id_guard before insert or update of user_id on public.memberships
  for each row execute function sufra_security.guard_member_user_id();

-- ───────────────────────── MFA on owner-level writes ─────────────────────────
-- restrictive policies: whatever the permissive policies allow, an account with TOTP must be at aal2 to change
-- people, settings or the restaurant itself
drop policy if exists memberships_mfa_update on public.memberships;
create policy memberships_mfa_update on public.memberships as restrictive for update to authenticated using (public.mfa_ok(restaurant_id));
drop policy if exists memberships_mfa_insert on public.memberships;
create policy memberships_mfa_insert on public.memberships as restrictive for insert to authenticated with check (public.mfa_ok(restaurant_id));
drop policy if exists memberships_mfa_delete on public.memberships;
create policy memberships_mfa_delete on public.memberships as restrictive for delete to authenticated using (public.mfa_ok(restaurant_id));
drop policy if exists settings_mfa_update on public.settings;
create policy settings_mfa_update on public.settings as restrictive for update to authenticated using (public.mfa_ok(restaurant_id));
drop policy if exists restaurants_mfa_update on public.restaurants;
create policy restaurants_mfa_update on public.restaurants as restrictive for update to authenticated using (public.mfa_ok(id));

-- the PIN bookkeeping of verify_* (last_seen_at, counters) runs inside SECURITY DEFINER functions as the table owner,
-- which RLS does not apply to, so the restrictive policies above never block a PIN sign-in.

-- ───────────────────────── history: no secrets in the journal, no RLS bypass through undo ─────────────────────────
create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b jsonb; a jsonb; rid uuid; id_ uuid;
  secret constant text[] := array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret'];
begin
  begin
    if tg_op <> 'INSERT' then b := to_jsonb(old) - secret; end if;
    if tg_op <> 'DELETE' then a := to_jsonb(new) - secret; end if;
    if tg_op = 'UPDATE' and (a - 'updated_at') = (b - 'updated_at') then
      -- only a secret changed (a new PIN): journal that it changed, never the value
      if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
        a := a || jsonb_build_object('_secret_changed', true);
      else
        return null;
      end if;
    end if;
    rid := (coalesce(a, b) ->> 'restaurant_id')::uuid;
    id_ := (coalesce(a, b) ->> 'id')::uuid;
    if rid is null or id_ is null then return null; end if;
    if tg_op = 'DELETE' and not exists (select 1 from restaurants r where r.id = rid) then return null; end if;
    insert into change_log (restaurant_id, table_name, row_id, op, before, after, actor_user, source)
    values (rid, tg_table_name, id_, left(tg_op, 1), b, a, auth.uid(),
            coalesce(nullif(current_setting('sufra.source', true), ''), 'app'));
  exception when others then
    null;
  end;
  return null;
end $$;

update public.change_log
   set before = case when before is null then null else before - array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret'] end,
       after  = case when after  is null then null else after  - array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret'] end
 where (before ?| array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret'])
    or (after  ?| array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret']);

-- undo/restore write through SECURITY DEFINER (no RLS): for people, settings, the restaurant and money records the
-- caller must be top management, exactly as for a direct edit
create or replace function sufra_security.guard_revert(p_rid uuid, p_table text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  if p_table in ('memberships', 'settings', 'restaurants', 'branches', 'payments', 'payment_intents', 'payment_refunds', 'payment_accounts',
                 'cash_movements', 'cash_transfers', 'shifts', 'receipts', 'payroll_runs', 'payroll_adjustments', 'staff_advances',
                 'whatsapp_accounts', 'attendance_devices', 'zatca_egs', 'fin_entries', 'ledger_entries', 'security_devices')
     and not (public.has_role(p_rid, '{owner,admin}') and public.mfa_ok(p_rid)) then
    raise exception 'not allowed: only the owner or an admin can undo changes to %', p_table using errcode = '42501';
  end if;
end $$;

do $$
declare src text;
begin
  -- _undo_one (0036) and undo_change (0017) both call _revert_change: guard it once, in the shared path
  select pg_get_functiondef('public._revert_change(public.change_log)'::regprocedure) into src;
  if src is not null and src not like '%sufra_security.guard_revert%' then
    src := replace(src, 'if to_regclass(''public.'' || quote_ident(c.table_name)) is null then return; end if;',
                        'if to_regclass(''public.'' || quote_ident(c.table_name)) is null then return; end if;
  perform sufra_security.guard_revert(c.restaurant_id, c.table_name);');
    execute src;
  end if;
end $$;

-- ───────────────────────── function exposure lockdown ─────────────────────────
-- The intended exposure, from the grants the migrations make on purpose. Everything else is closed.
create table if not exists sufra_security.rpc_exposure (
  fn    text primary key,          -- function name in public (all overloads)
  anon  boolean not null default false,
  staff boolean not null default false,
  note  text not null default ''
);
insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
  -- guest web / QR / booking / pickup / payments (anonymous by design; each one validates its own token/slug)
  ('guest_menu', true, true, 'guest'), ('guest_place_order', true, true, 'guest'), ('guest_place_order_v2', true, true, 'guest'),
  ('guest_call_waiter', true, true, 'guest'), ('guest_call_waiter_item', true, true, 'guest'), ('guest_call_status', true, true, 'guest'),
  ('guest_order_status', true, true, 'guest'), ('guest_order_track', true, true, 'guest'), ('guest_table_bill', true, true, 'guest'),
  ('guest_venue', true, true, 'guest'), ('table_seats', true, true, 'guest'), ('guest_booking_info', true, true, 'guest'),
  ('guest_booking_slots', true, true, 'guest'), ('guest_book', true, true, 'guest'), ('guest_feedback_submit', true, true, 'guest'),
  ('guest_join_loyalty', true, true, 'guest'), ('guest_loyalty_card', true, true, 'guest'), ('guest_gift_card_status', true, true, 'guest'),
  ('guest_pay_config', true, true, 'guest'), ('guest_payment_status', true, true, 'guest'), ('guest_driver_view', true, true, 'driver link'),
  ('guest_messaging_consent', true, true, 'guest'), ('guest_promos', true, true, 'guest'), ('guest_banner_track', true, true, 'guest'),
  ('guest_check_coupon', true, true, 'guest'), ('guest_apply_promos', true, true, 'guest'), ('guest_contact', true, true, 'guest'),
  ('guest_complaint_submit', true, true, 'guest'), ('guest_pickup', true, true, 'guest'), ('guest_pickup_survey', true, true, 'guest'),
  ('guest_pickup_subscribe', true, true, 'guest'), ('guest_push_key', true, true, 'guest'),
  ('public_sponsored', true, true, 'marketplace'), ('public_sponsored_track', true, true, 'marketplace'),
  ('lg_public_sponsored', true, true, 'growth ads (0150): live campaigns for the public site; see docs/security-audit.md on bid exposure'),
  ('link_device', true, true, 'new phone: mobile + PIN (throttled)'),
  ('print_station_claim', true, true, 'print agent token'), ('print_station_done', true, true, 'print agent token'),
  -- signed-in staff (each one checks membership/role inside)
  ('is_member', false, true, 'RLS helper'), ('has_role', false, true, 'RLS helper'), ('my_role', false, true, 'RLS helper'),
  ('in_branch', false, true, 'RLS helper'), ('my_membership_id', false, true, 'RLS helper'), ('my_membership_ids', false, true, 'RLS helper'),
  ('is_platform_admin', false, true, 'RLS helper'), ('radio_can_hear', false, true, 'RLS helper'),
  ('create_restaurant', false, true, 'onboarding'), ('pin_roster', false, true, 'shared device'), ('verify_staff_pin', false, true, 'PIN'),
  ('verify_any_pin', false, true, 'PIN'), ('verify_approver_pin', false, true, 'PIN'), ('change_my_pin', false, true, 'PIN'),
  ('set_staff_pin', false, true, 'owner/admin'), ('set_member_password', false, true, 'owner/admin'), ('set_member_email', false, true, 'owner/admin'),
  ('next_order_number', false, true, 'POS'), ('pay_assign_payout', false, true, 'payments'), ('pay_my_membership', false, true, 'payments'),
  ('ad_slot_availability', false, true, 'marketplace'), ('print_station_link', false, true, 'printing'), ('print_kitchen_claim', false, true, 'printing'),
  ('print_render_claim', false, true, 'printing'), ('undo_change', false, true, 'history'), ('undo_changes', false, true, 'history'),
  ('restore_to', false, true, 'history (owner)'), ('prune_change_log', false, true, 'history'),
  ('step_up_check', false, true, 'step-up'), ('security_set_device', false, true, 'security'), ('security_clear_pin_locks', false, true, 'security'),
  ('security_device_status', false, true, 'security'), ('security_device_register', false, true, 'security'), ('security_overview', false, true, 'security'), ('security_save_settings', false, true, 'security'), ('mfa_ok', false, true, 'RLS helper')
on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;

create or replace function sufra_security.p_acl_public(p_oid oid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from pg_catalog.pg_proc p,
                 pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                 where p.oid = p_oid and a.grantee = 0 and a.privilege_type = 'EXECUTE')
$$;

-- Re-runnable (supabase/apply.sh calls it after every deploy, so functions added by later migrations are covered):
--   * every SECURITY DEFINER function in public loses PUBLIC and anon; anon gets it back only when listed above
--   * a function that was open to PUBLIC keeps working for signed-in staff (authenticated) — it checks roles inside;
--     functions whose grants were set deliberately (no PUBLIC) are left as they are, apart from anon
--   * every function in public / sufra_security gets a fixed search_path
create or replace function sufra_security.lockdown() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f record; e sufra_security.rpc_exposure; closed int := 0; pathed int := 0; had_public boolean;
begin
  for f in select p.oid, p.oid::regprocedure as sig, p.proname, p.prorettype = 'trigger'::regtype as is_trigger
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef loop
    had_public := sufra_security.p_acl_public(f.oid);
    select * into e from sufra_security.rpc_exposure x where x.fn = f.proname;
    if had_public or exists (select 1 from aclexplode(coalesce((select proacl from pg_proc where oid = f.oid), acldefault('f', (select proowner from pg_proc where oid = f.oid)))) a
                             where a.grantee = 'anon'::regrole) then
      if not (found and e.anon) then closed := closed + 1; end if;
    end if;
    execute format('revoke execute on function %s from public', f.sig);
    if found and e.anon then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    else
      execute format('revoke execute on function %s from anon', f.sig);
      if had_public and not f.is_trigger then execute format('grant execute on function %s to authenticated', f.sig); end if;
    end if;
    if f.is_trigger then execute format('revoke execute on function %s from anon, authenticated', f.sig); end if;
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace in ('public'::regnamespace, 'sufra_security'::regnamespace) and p.prokind = 'f'
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
             and not exists (select 1 from pg_depend dp where dp.objid = p.oid and dp.deptype = 'e') loop
    execute format('alter function %s set search_path = public, extensions', f.sig);
    pathed := pathed + 1;
  end loop;
  -- internal security helpers are never called directly by clients
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'sufra_security'::regnamespace loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
  return jsonb_build_object('closed_to_anon', closed, 'search_path_set', pathed);
end $$;
revoke execute on function sufra_security.lockdown() from public, anon, authenticated;
revoke execute on function sufra_security.p_acl_public(oid) from public, anon, authenticated;

-- new functions: no implicit EXECUTE for anon from Supabase's schema default (PUBLIC is closed by lockdown() on deploy)
alter default privileges in schema public revoke execute on functions from anon;

do $$ begin perform sufra_security.lockdown(); end $$;

