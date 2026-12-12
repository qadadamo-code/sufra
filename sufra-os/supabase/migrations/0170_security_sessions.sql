-- Sufra security, part 3 (2026-12-12): who is acting on a shared device, sessions, a global rate limiter, the owner's
-- permission matrix on the server, and never-sent bill deletes. Evidence: docs/security-audit.md · rules: docs/SECURITY.md.
--
--   1. Global rate limiter: public.rate_hit() — one counter per key and window, shared by every server instance
--      (api/_lib/ai-waiter.ts, sufra-web/api/ads-event.ts through sufra-web/src/lib/global-ratelimit.ts). Service role only.
--   2. Permission matrix: the owner's saved matrix (bo_docs kind 'matrix', 0133) overrides the built-in one on the
--      server too, for the actions the database enforces (voids, comps, discounts, refunds, drawer). The owner keeps
--      everything; unknown keys are ignored; no record = the built-in matrix (kept equal to src/auth/permissions.ts by
--      src/auth/enforcementMatrix.test.ts).
--   3. Actor tokens: a PIN (or a fresh password) sign-in on a device returns a short-lived random token bound to that
--      login, that device and that person. The app sends it as x-sufra-actor. The database, not the screen, decides
--      who is acting: voids after the kitchen saw the item, comps / discounts over the limit, price cuts below the menu,
--      refunds and drawer moves need an actor with the permission, or a manager's PIN grant issued to that same actor
--      on that same device. "Signed in with the manager's account" no longer means "is the manager".
--   4. Step-up grants are bound to the actor (for_actor) and the device; the old "approver is the signed-in account"
--      shortcut is gone (it let anyone at a manager-signed device approve as the manager).
--   5. Offline: writes queued without a valid token / approval are not lost and not trusted — the device flags them
--      (security_unverified) and the owner approves or rejects each one.
--   6. Sessions: owners/admins list sign-in sessions and sign out a session, a person or a device; revoked sessions
--      lose their actor tokens at once and their refresh token (auth.sessions) when the platform allows it.
--   7. Never-sent bill deletes (0115): tightened to unfired, unpaid, permission-checked rows, and chained.

-- ───────────────────────── 1. global rate limiter ─────────────────────────
create table if not exists sufra_security.rate_buckets (
  key          text not null,
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (key, window_start)
);
alter table sufra_security.rate_buckets enable row level security;
revoke all on sufra_security.rate_buckets from public, anon, authenticated;

-- fixed window: {ok, remaining, retry_after}. Keys are hashed by the caller (no raw IPs stored).
create or replace function public.rate_hit(p_key text, p_limit int, p_window_s int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w int := greatest(1, least(coalesce(p_window_s, 60), 86400));
  lim int := greatest(1, least(coalesce(p_limit, 60), 1000000));
  k text := left(coalesce(p_key, ''), 200);
  ws timestamptz; n int;
begin
  if k = '' then raise exception 'bad key' using errcode = '22023'; end if;
  ws := to_timestamp(floor(extract(epoch from clock_timestamp()) / w) * w);
  insert into sufra_security.rate_buckets as b (key, window_start, hits) values (k, ws, 1)
  on conflict (key, window_start) do update set hits = b.hits + 1
  returning b.hits into n;
  if random() < 0.01 then
    delete from sufra_security.rate_buckets where window_start < clock_timestamp() - interval '1 day';
  end if;
  return jsonb_build_object('ok', n <= lim, 'remaining', greatest(0, lim - n),
    'retry_after', case when n <= lim then 0 else greatest(1, ceil(extract(epoch from (ws + make_interval(secs => w) - clock_timestamp())))::int) end);
end $$;
revoke execute on function public.rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int) to service_role;

-- ───────────────────────── 2. permission matrix on the server ─────────────────────────
-- the keys the database enforces, and who has them in the built-in matrix (src/auth/permissions.ts MATRIX)
create or replace function sufra_security.builtin_perms() returns jsonb
language sql immutable set search_path = '' as $$
  select $builtin${
    "owner": ["orders.edit", "orders.void", "orders.comp", "orders.discount", "payments.take", "payments.refund", "drawer.open", "checks.reopen", "delivery.dispatch"],
    "admin": ["orders.edit", "orders.void", "orders.comp", "orders.discount", "payments.take", "payments.refund", "drawer.open", "checks.reopen", "delivery.dispatch"],
    "manager": ["orders.edit", "orders.void", "orders.comp", "orders.discount", "payments.take", "payments.refund", "drawer.open", "checks.reopen", "delivery.dispatch"],
    "cashier": ["orders.edit", "orders.discount", "payments.take", "drawer.open", "delivery.dispatch"],
    "waiter": ["orders.edit"],
    "chef": [], "kitchen": [], "delivery": [], "accountant": []
  }$builtin$::jsonb
$$;

create or replace function sufra_security.server_perm_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['orders.edit', 'orders.void', 'orders.comp', 'orders.discount', 'payments.take', 'payments.refund', 'drawer.open', 'checks.reopen', 'delivery.dispatch']
$$;

-- what a role may do here: the owner keeps everything; a role in the saved matrix gets exactly its saved keys (only
-- known keys count); a role missing from it, or no saved matrix, gets the built-in keys; platform roles get nothing
create or replace function sufra_security.role_perms(p_rid uuid, p_role text) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare stored jsonb;
begin
  if p_role is null or not (sufra_security.builtin_perms() ? p_role) then return '{}'; end if;
  if p_role = 'owner' then return sufra_security.server_perm_keys(); end if;
  select d.data -> 'matrix' -> p_role into stored from public.bo_docs d
   where d.restaurant_id = p_rid and d.kind = 'matrix' and d.code = 'roles' and d.status = 'active'
   order by d.updated_at desc limit 1;
  if stored is null or jsonb_typeof(stored) <> 'array' then
    return array(select jsonb_array_elements_text(sufra_security.builtin_perms() -> p_role));
  end if;
  return array(select distinct k from jsonb_array_elements(stored) e, lateral (select e #>> '{}' as k) x
                where jsonb_typeof(e) = 'string' and k = any(sufra_security.server_perm_keys()));
end $$;

create or replace function sufra_security.role_can(p_rid uuid, p_role text, p_perm text) returns boolean
language sql stable set search_path = '' as $$
  select p_perm = any(sufra_security.role_perms(p_rid, p_role))
$$;

-- the saved matrix for every member's app (the bo_docs row itself is owner/admin only): roles and keys only
create or replace function public.permission_matrix(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m jsonb; out jsonb := '{}'::jsonb; r text;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select d.data -> 'matrix' into m from public.bo_docs d
   where d.restaurant_id = p_restaurant_id and d.kind = 'matrix' and d.code = 'roles' and d.status = 'active'
   order by d.updated_at desc limit 1;
  if m is null or jsonb_typeof(m) <> 'object' then return null; end if;
  for r in select k from jsonb_object_keys(m) k where sufra_security.builtin_perms() ? k and jsonb_typeof(m -> k) = 'array' loop
    out := out || jsonb_build_object(r, (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(m -> r) e where jsonb_typeof(e) = 'string'));
  end loop;
  return out;
end $$;

-- the matrix document itself joins the tamper-evident chain (who granted what, when); other back-office documents
-- (backups, imports) are large and stay out of it
create or replace function sufra_security.chain_matrix() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  if r ->> 'kind' <> 'matrix' then return null; end if;
  perform sufra_security.chain_append((r ->> 'restaurant_id')::uuid, 'bo_docs', r ->> 'id', left(tg_op, 1),
    jsonb_build_object('kind', 'matrix', 'code', r ->> 'code', 'status', r ->> 'status', 'matrix', r -> 'data' -> 'matrix',
                       '_before', case when tg_op = 'UPDATE' then to_jsonb(old) -> 'data' -> 'matrix' end));
  return null;
end $$;
drop trigger if exists zz_bo_docs_matrix_chain on public.bo_docs;
create trigger zz_bo_docs_matrix_chain after insert or update or delete on public.bo_docs
  for each row execute function sufra_security.chain_matrix();

-- ───────────────────────── 3. actor tokens ─────────────────────────
create table if not exists public.actor_sessions (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  uid           uuid not null,
  session_id    text,
  device_id     text,
  token_hash    text not null unique,
  via           text not null check (via in ('pin', 'password')),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid
);
create index if not exists actor_sessions_member on public.actor_sessions (restaurant_id, membership_id, expires_at);
create index if not exists actor_sessions_device on public.actor_sessions (restaurant_id, device_id);
create index if not exists actor_sessions_session on public.actor_sessions (session_id);
alter table public.actor_sessions enable row level security;
revoke all on public.actor_sessions from anon, authenticated;
grant select (id, restaurant_id, membership_id, uid, session_id, device_id, via, created_at, expires_at, last_used_at, revoked_at, revoked_by)
  on public.actor_sessions to authenticated;
drop policy if exists actor_sessions_select on public.actor_sessions;
create policy actor_sessions_select on public.actor_sessions for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin}'));

create table if not exists public.security_session_revocations (
  session_id    text primary key,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  uid           uuid,
  revoked_by    uuid,
  revoked_at    timestamptz not null default now()
);
alter table public.security_session_revocations enable row level security;
revoke all on public.security_session_revocations from anon, authenticated;
grant select on public.security_session_revocations to authenticated;
drop policy if exists security_session_revocations_select on public.security_session_revocations;
create policy security_session_revocations_select on public.security_session_revocations for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin}'));

create or replace function public.jwt_session_id() returns text
language plpgsql stable set search_path = '' as $$
begin
  return nullif(left((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id'), 64), '');
exception when others then
  return null;
end $$;

-- the device remembers which sign-in session it runs under (session list → device)
alter table public.security_devices add column if not exists last_session_id text;
create or replace function sufra_security.device_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and new.last_uid is not distinct from auth.uid() then
    new.last_session_id := coalesce(public.jwt_session_id(), new.last_session_id);
  end if;
  return new;
end $$;
drop trigger if exists security_devices_session on public.security_devices;
create trigger security_devices_session before insert or update on public.security_devices
  for each row execute function sufra_security.device_session();

-- issue a token for a person on this device and login (one live token per login + device: the previous one ends)
create or replace function sufra_security.issue_actor(p_rid uuid, p_member uuid, p_via text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare tok text := encode(extensions.gen_random_bytes(32), 'hex');
  hrs int := least(72, greatest(1, coalesce(nullif(sufra_security.setting(p_rid, 'maxSessionHours'), '')::int, 12)));
  exp timestamptz := now() + make_interval(hours => hrs);
begin
  if auth.uid() is null or p_member is null then return '{}'::jsonb; end if;
  update public.actor_sessions set revoked_at = now()
   where restaurant_id = p_rid and uid = auth.uid() and device_id is not distinct from public.req_device()
     and revoked_at is null and expires_at > now();
  insert into public.actor_sessions (restaurant_id, membership_id, uid, session_id, device_id, token_hash, via, expires_at)
  values (p_rid, p_member, auth.uid(), public.jwt_session_id(), public.req_device(), encode(extensions.digest(tok, 'sha256'), 'hex'), p_via, exp);
  return jsonb_build_object('actor_token', tok, 'actor_expires', exp);
end $$;

-- who is acting: the membership behind a valid x-sufra-actor token for this login, device and restaurant
create or replace function sufra_security.actor_id(p_rid uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare t text := public.req_header('x-sufra-actor'); a uuid;
begin
  if t is null or t !~ '^[0-9a-f]{64}$' or auth.uid() is null or p_rid is null then return null; end if;
  select s.membership_id into a
    from public.actor_sessions s
    join public.memberships m on m.id = s.membership_id and m.restaurant_id = s.restaurant_id and m.active
   where s.token_hash = encode(extensions.digest(t, 'sha256'), 'hex')
     and s.restaurant_id = p_rid and s.uid = auth.uid()
     and s.device_id is not distinct from public.req_device()
     and s.revoked_at is null and s.expires_at > now()
     and (s.session_id is null or not exists (select 1 from public.security_session_revocations r where r.session_id = s.session_id));
  return a;
end $$;

create or replace function sufra_security.actor_role(p_rid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role::text from public.memberships m where m.id = sufra_security.actor_id(p_rid)
$$;

-- the app asks "who am I on this device?" (also refreshes last_used_at)
create or replace function public.current_actor(p_restaurant_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a uuid := sufra_security.actor_id(p_restaurant_id); m public.memberships;
begin
  if a is null then return null; end if;
  update public.actor_sessions set last_used_at = now()
   where token_hash = encode(extensions.digest(public.req_header('x-sufra-actor'), 'sha256'), 'hex');
  select * into m from public.memberships where id = a;
  return jsonb_build_object('id', m.id, 'role', m.role, 'name', m.name);
end $$;

-- an email sign-in becomes the actor only right after the password was typed (10 minutes): a device left signed in
-- with the manager's account does not turn whoever stands there into the manager
create or replace function public.actor_from_password(p_restaurant_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare claims jsonb; fresh boolean := false; m public.memberships;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then claims := null; end;
  if claims is not null and jsonb_typeof(claims -> 'amr') = 'array' then
    select exists (select 1 from jsonb_array_elements(claims -> 'amr') e
                    where e ->> 'method' in ('password', 'otp', 'totp', 'magiclink', 'recovery')
                      and (e ->> 'timestamp') ~ '^\d+$' and (e ->> 'timestamp')::bigint >= extract(epoch from now())::bigint - 600)
      into fresh;
  end if;
  if not fresh then raise exception 'reauth_required' using errcode = '42501'; end if;
  select * into m from public.memberships where restaurant_id = p_restaurant_id and user_id = auth.uid() and active limit 1;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  perform sufra_security.device_check(p_restaurant_id, m.id);
  return jsonb_build_object('id', m.id, 'role', m.role, 'name', m.name) || sufra_security.issue_actor(p_restaurant_id, m.id, 'password');
end $$;

-- lock / sign out: the token of this device ends now
create or replace function public.actor_end(p_restaurant_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t text := public.req_header('x-sufra-actor');
begin
  if auth.uid() is null or t is null then return; end if;
  update public.actor_sessions set revoked_at = now(), revoked_by = auth.uid()
   where token_hash = encode(extensions.digest(t, 'sha256'), 'hex') and uid = auth.uid() and restaurant_id = p_restaurant_id and revoked_at is null;
end $$;

-- the PIN sign-ins now also return the actor token (same signatures and shapes as 0120, plus actor_token/actor_expires)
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
  return sufra_security.member_json(m) || sufra_security.issue_actor(p_restaurant_id, m.id, 'pin');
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
  return sufra_security.member_json(hit) || sufra_security.issue_actor(p_restaurant_id, hit.id, 'pin');
end $$;

-- ───────────────────────── 4. step-up grants bound to the actor and the device ─────────────────────────
alter table public.step_up_grants add column if not exists for_actor uuid references public.memberships (id) on delete cascade;
alter table public.step_up_grants alter column max_uses set default 20;

create or replace function sufra_security.issue_step_up(p_rid uuid, p_approver uuid, p_for uuid, p_via text, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare gid uuid; ttl int := coalesce(nullif(sufra_security.setting(p_rid, 'stepUpTtlMin'), '')::int, 15); who uuid; dev text;
begin
  if p_for is null then return null; end if;
  if not exists (select 1 from public.memberships m where m.id = p_approver and m.restaurant_id = p_rid and m.active and m.role in ('owner', 'admin', 'manager')) then
    return null;
  end if;
  if p_via = 'remote' then
    -- answered from the approver's phone: the grant is for the person who asked, on whichever device of that login
    select coalesce(nullif(r.data ->> 'byId', '')::uuid, r.member_id) into who from public.staff_requests r where r.id = p_request;
    dev := null;
  else
    who := sufra_security.actor_id(p_rid);
    dev := public.req_device();
  end if;
  insert into public.step_up_grants (restaurant_id, approver_id, for_uid, for_actor, device_id, via, request_id, expires_at)
  values (p_rid, p_approver, p_for, who, dev, p_via, p_request, now() + make_interval(mins => greatest(1, least(ttl, 240))))
  returning id into gid;
  return gid;
end $$;

-- may this write say "approved by p_approver"? yes when p_approver is the acting person (actor token), or p_approver
-- granted it to this login + actor + device a few minutes ago. Signing in with the approver's account is not enough.
create or replace function public.step_up_ok(p_rid uuid, p_approver uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare gid uuid; a uuid;
begin
  if p_approver is null or auth.uid() is null then return true; end if;
  a := sufra_security.actor_id(p_rid);
  if a is not null and a = p_approver then return true; end if;
  select g.id into gid from public.step_up_grants g
   where g.restaurant_id = p_rid and g.approver_id = p_approver and g.for_uid = auth.uid()
     and g.for_actor is not distinct from a
     and (g.device_id is null or g.device_id = public.req_device())
     and g.expires_at > now() and g.uses < g.max_uses
   order by g.created_at desc limit 1 for update;
  if gid is null then return false; end if;
  update public.step_up_grants set uses = uses + 1 where id = gid;
  return true;
end $$;

-- a write with no approver column (line discount, refund, price cut): any live grant for this actor from someone
-- allowed to do it; returns the approver (or null) and uses the grant once
create or replace function sufra_security.take_grant(p_rid uuid, p_perm text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g record; a uuid := sufra_security.actor_id(p_rid);
begin
  if auth.uid() is null then return null; end if;
  select x.id, x.approver_id into g from public.step_up_grants x
    join public.memberships m on m.id = x.approver_id and m.active
   where x.restaurant_id = p_rid and x.for_uid = auth.uid() and x.for_actor is not distinct from a
     and (x.device_id is null or x.device_id = public.req_device())
     and x.expires_at > now() and x.uses < x.max_uses
     and (p_perm is null or sufra_security.role_can(p_rid, m.role::text, p_perm))
   order by x.created_at desc limit 1 for update of x;
  if g.id is null then return null; end if;
  update public.step_up_grants set uses = uses + 1 where id = g.id;
  return g.approver_id;
end $$;

-- "approved by X" for an action needing p_perm: X may do it and X is the actor or granted it
create or replace function sufra_security.approved_by_ok(p_rid uuid, p_approver uuid, p_perm text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  if p_approver is null then return false; end if;
  select m.role into r from public.memberships m where m.id = p_approver and m.restaurant_id = p_rid and m.active;
  if r is null or not sufra_security.role_can(p_rid, r, p_perm) then return false; end if;
  return public.step_up_ok(p_rid, p_approver);
end $$;

-- ───────────────────────── 3b. the sensitive writes ─────────────────────────
-- the lowest price a line may carry without a manager: the menu price at any level / channel / branch, minus the
-- item's own discount (open-price items are typed by the cashier, so they have no floor)
create or replace function sufra_security.price_floor(p_item uuid) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare j jsonb; ps bigint[] := '{}'; v jsonb; k text; d bigint;
begin
  select to_jsonb(m) into j from public.menu_items m where m.id = p_item;
  if j is null or coalesce((j ->> 'open_price')::boolean, false) then return 0; end if;
  foreach k in array array['price', 'price2', 'price3'] loop
    if (j ->> k) ~ '^\d+$' then ps := ps || (j ->> k)::bigint; end if;
  end loop;
  foreach k in array array['channel_prices', 'branch_prices'] loop
    if jsonb_typeof(j -> k) = 'object' then
      for v in select e.value from jsonb_each(j -> k) e loop
        if jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric > 0 then ps := ps || (v #>> '{}')::numeric::bigint; end if;
      end loop;
    end if;
  end loop;
  d := case when (j ->> 'discount') ~ '^\d+$' then (j ->> 'discount')::bigint else 0 end;
  return greatest(0, coalesce((select min(x) from unnest(ps) x), 0) - d);
end $$;

-- the checks behind sensitive client writes (called by the invoker trigger below for direct client writes only)
create or replace function public.sensitive_guard(p_table text, p_op text, p_old jsonb, p_new jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rid uuid := coalesce(p_new ->> 'restaurant_id', p_old ->> 'restaurant_id')::uuid;
  a uuid; arole text; o jsonb; floor_ bigint; gross numeric; pct numeric; lim numeric;
  voiding boolean := false; disc_up boolean := false; price_cut boolean := false; refund boolean := false;
begin
  if auth.uid() is null or rid is null then return; end if;
  if p_table = 'order_items' then
    voiding := p_op = 'UPDATE' and p_new ->> 'status' = 'void' and p_old ->> 'status' is distinct from 'void';
    disc_up := coalesce((p_new ->> 'discount')::bigint, 0) > coalesce((p_old ->> 'discount')::bigint, 0);
    if p_op = 'INSERT' or (p_new ->> 'unit_price')::bigint < (p_old ->> 'unit_price')::bigint then
      floor_ := sufra_security.price_floor((p_new ->> 'item_id')::uuid);
      price_cut := (p_new ->> 'unit_price')::bigint < floor_;
    end if;
    if not (voiding or disc_up or price_cut) then return; end if;
  elsif p_table = 'payments' then
    refund := (p_op = 'INSERT' and (p_new ->> 'status' = 'refunded' or (p_new ->> 'amount')::bigint < 0))
           or (p_op = 'UPDATE' and p_new ->> 'status' = 'refunded' and p_old ->> 'status' is distinct from 'refunded');
    if not refund then return; end if;
  elsif p_table = 'cash_movements' then
    if p_op <> 'INSERT' then return; end if;
  else
    return;
  end if;

  a := sufra_security.actor_id(rid);
  if a is null then raise exception 'actor_required' using errcode = '42501', detail = p_table; end if;
  select m.role into arole from public.memberships m where m.id = a;

  if p_table = 'order_items' then
    if voiding then
      if (p_old ->> 'fired_at') is null and p_old ->> 'status' = 'new' then
        -- never reached the kitchen: removing it is part of taking the order
        if not sufra_security.role_can(rid, arole, 'orders.edit') then raise exception 'step_up_required' using errcode = '42501', detail = 'void'; end if;
      elsif not (sufra_security.role_can(rid, arole, 'orders.void')
                 or sufra_security.approved_by_ok(rid, nullif(p_new ->> 'voided_by', '')::uuid, 'orders.void')
                 or (sufra_security.role_can(rid, arole, 'delivery.dispatch')
                     and exists (select 1 from public.orders x where x.id = (p_new ->> 'order_id')::uuid and x.source in ('online', 'aggregator', 'qr')))
                 or sufra_security.take_grant(rid, 'orders.void') is not null) then
        raise exception 'step_up_required' using errcode = '42501', detail = 'void after send';
      end if;
    end if;
    if disc_up then
      gross := greatest(1, coalesce((p_new ->> 'unit_price')::numeric, 0) * coalesce((p_new ->> 'qty')::numeric, 1));
      pct := 100 * (p_new ->> 'discount')::numeric / gross;
      select s.discount_approval_pct into lim from public.settings s where s.restaurant_id = rid;
      if not (sufra_security.role_can(rid, arole, 'orders.comp')
              or (sufra_security.role_can(rid, arole, 'orders.discount') and pct <= coalesce(lim, 10))
              or sufra_security.take_grant(rid, case when pct >= 100 then 'orders.comp' else 'orders.discount' end) is not null) then
        raise exception 'step_up_required' using errcode = '42501', detail = 'discount';
      end if;
    end if;
    if price_cut and not (arole in ('owner', 'admin', 'manager') or sufra_security.take_grant(rid, 'orders.comp') is not null) then
      raise exception 'price_override' using errcode = '42501', detail = 'below the menu price';
    end if;
    return;
  end if;

  if p_table = 'payments' then
    if not (sufra_security.role_can(rid, arole, 'payments.refund') or sufra_security.take_grant(rid, 'payments.refund') is not null) then
      raise exception 'step_up_required' using errcode = '42501', detail = 'refund';
    end if;
    return;
  end if;

  -- cash_movements: recorded as the acting person; no-sale opens need a manager; in/out need the drawer permission
  if p_new ->> 'actor_id' is not null and (p_new ->> 'actor_id')::uuid <> a then
    raise exception 'actor_mismatch' using errcode = '42501', detail = 'cash_movements.actor_id';
  end if;
  if p_new ->> 'kind' = 'no_sale' then
    if not (arole in ('owner', 'admin', 'manager')
            or sufra_security.approved_by_ok(rid, nullif(p_new ->> 'approved_by', '')::uuid, 'drawer.open')
               and (select m.role from public.memberships m where m.id = (p_new ->> 'approved_by')::uuid) in ('owner', 'admin', 'manager')) then
      raise exception 'step_up_required' using errcode = '42501', detail = 'no_sale';
    end if;
  elsif not (sufra_security.role_can(rid, arole, 'drawer.open')
             or sufra_security.approved_by_ok(rid, nullif(p_new ->> 'approved_by', '')::uuid, 'drawer.open')) then
    raise exception 'step_up_required' using errcode = '42501', detail = 'cash move';
  end if;
end $$;

-- invoker on purpose: current_user is 'authenticated' only for a direct client write (server RPCs, the payment API
-- and migrations run as other roles and are checked where they are written)
create or replace function sufra_security.guard_sensitive() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user::text <> 'authenticated' then return new; end if;
  perform public.sensitive_guard(tg_table_name, tg_op, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
drop trigger if exists order_items_sensitive on public.order_items;
create trigger order_items_sensitive before insert or update on public.order_items
  for each row execute function sufra_security.guard_sensitive();
drop trigger if exists payments_sensitive on public.payments;
create trigger payments_sensitive before insert or update on public.payments
  for each row execute function sufra_security.guard_sensitive();
drop trigger if exists cash_movements_sensitive on public.cash_movements;
create trigger cash_movements_sensitive before insert on public.cash_movements
  for each row execute function sufra_security.guard_sensitive();

-- the chain records the acting person (actor token) rather than the account the device signed in with
create or replace function sufra_security.chain_append(p_rid uuid, p_table text, p_row text, p_op text, p_summary jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare prev text; n bigint; mem uuid; ts timestamptz := clock_timestamp(); entry jsonb;
begin
  if p_rid is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit_chain:' || p_rid::text, 0));
  select c.seq, c.hash into n, prev from public.audit_chain c where c.restaurant_id = p_rid order by c.seq desc limit 1;
  n := coalesce(n, 0) + 1;
  prev := coalesce(prev, repeat('0', 64));
  if auth.uid() is not null then
    mem := sufra_security.actor_id(p_rid);
    if mem is null then
      select m.id into mem from public.memberships m where m.restaurant_id = p_rid and m.user_id = auth.uid() and m.active limit 1;
    end if;
  end if;
  entry := jsonb_build_object('rid', p_rid, 'seq', n, 'at', to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                              'table', p_table, 'row', p_row, 'op', p_op, 'uid', auth.uid(), 'member', mem,
                              'device', public.req_device(), 'summary', coalesce(p_summary, '{}'::jsonb));
  insert into public.audit_chain (restaurant_id, seq, at, table_name, row_id, op, actor_uid, actor_membership, device_id, summary, prev_hash, hash)
  values (p_rid, n, ts, p_table, p_row, p_op, auth.uid(), mem, public.req_device(), coalesce(p_summary, '{}'::jsonb), prev,
          encode(extensions.digest(prev || entry::text, 'sha256'), 'hex'));
end $$;

-- ───────────────────────── 5. offline writes that could not be verified ─────────────────────────
create table if not exists public.security_unverified (
  id               bigint generated always as identity primary key,
  restaurant_id    uuid not null references public.restaurants (id) on delete cascade,
  table_name       text not null check (table_name in ('order_items', 'payments', 'cash_movements', 'checks')),
  op               text not null check (op in ('insert', 'update', 'delete')),
  row_id           uuid,
  data             jsonb not null default '{}',
  reason           text not null default '',
  actor_membership uuid,
  uid              uuid,
  device_id        text,
  queued_at        timestamptz,
  flagged_at       timestamptz not null default now(),
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by       uuid,
  decided_at       timestamptz,
  error            text
);
create index if not exists security_unverified_open on public.security_unverified (restaurant_id, status, flagged_at desc);
alter table public.security_unverified enable row level security;
revoke all on public.security_unverified from anon, authenticated;
grant select on public.security_unverified to authenticated;
drop policy if exists security_unverified_select on public.security_unverified;
create policy security_unverified_select on public.security_unverified for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin}'));

-- the device hands over a queued write the server refused (no valid token / no approval); nothing is applied
create or replace function public.security_flag_unverified(p_restaurant_id uuid, p_table text, p_op text, p_row_id uuid, p_data jsonb,
                                                           p_reason text, p_queued_at timestamptz default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare id_ bigint;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_table not in ('order_items', 'payments', 'cash_movements', 'checks') or p_op not in ('insert', 'update', 'delete') then
    raise exception 'bad write' using errcode = '22023';
  end if;
  if octet_length(coalesce(p_data, '{}')::text) > 32768 then raise exception 'too big' using errcode = '22023'; end if;
  if (select count(*) from public.security_unverified u where u.restaurant_id = p_restaurant_id and u.status = 'pending') >= 1000 then
    raise exception 'too many pending' using errcode = '54000';
  end if;
  insert into public.security_unverified (restaurant_id, table_name, op, row_id, data, reason, actor_membership, uid, device_id, queued_at)
  values (p_restaurant_id, p_table, p_op, p_row_id, coalesce(p_data, '{}') - 'restaurant_id', left(coalesce(p_reason, ''), 200),
          sufra_security.actor_id(p_restaurant_id), auth.uid(), public.req_device(), p_queued_at)
  returning id into id_;
  return id_;
end $$;

-- owner/admin decide: approve applies the write as it was queued (into this restaurant only), reject drops it
create or replace function public.security_resolve_unverified(p_restaurant_id uuid, p_id bigint, p_approve boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare u public.security_unverified; cols text; d jsonb;
begin
  if not public.has_role(p_restaurant_id, '{owner,admin}') or not public.mfa_ok(p_restaurant_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into u from public.security_unverified x where x.id = p_id and x.restaurant_id = p_restaurant_id and x.status = 'pending' for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if not p_approve then
    update public.security_unverified set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = p_id;
    return 'rejected';
  end if;
  d := u.data || jsonb_build_object('restaurant_id', p_restaurant_id);
  select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = u.table_name and c.is_generated = 'NEVER' and d ? c.column_name
     and (u.op = 'insert' or c.column_name not in ('id', 'restaurant_id'));
  if u.op = 'insert' then
    execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) on conflict (id) do nothing', u.table_name, cols) using d;
  elsif u.op = 'update' then
    if cols is not null then
      execute format('update public.%1$I t set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1)) where t.id = $2 and t.restaurant_id = $3', u.table_name, cols)
        using d, u.row_id, p_restaurant_id;
    end if;
  else
    execute format('delete from public.%I t where t.id = $1 and t.restaurant_id = $2', u.table_name) using u.row_id, p_restaurant_id;
  end if;
  update public.security_unverified set status = 'approved', decided_by = auth.uid(), decided_at = now() where id = p_id;
  return 'approved';
end $$;
insert into sufra_security.audited (table_name, watch, note) values
  ('security_unverified', array['status', 'table_name', 'op', 'row_id', 'reason'], 'offline writes flagged and decided'),
  ('security_session_revocations', null, 'remote sign-outs')
on conflict (table_name) do nothing;

-- ───────────────────────── 6. sessions: list and remote sign-out ─────────────────────────
-- Supabase keeps sign-ins in auth.sessions (refresh tokens hang off them). Deleting a row ends the refresh; the access
-- token in hand lives until it expires (about an hour), so the session is also listed as revoked: its actor tokens stop
-- at once and the device is told to sign out (security_device_status.sessionRevoked).
create or replace function sufra_security.kill_session(p_rid uuid, p_session text, p_uid uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare gone boolean := false;
begin
  if p_session is null then return false; end if;
  insert into public.security_session_revocations (session_id, restaurant_id, uid, revoked_by) values (p_session, p_rid, p_uid, auth.uid())
  on conflict (session_id) do nothing;
  update public.actor_sessions set revoked_at = now(), revoked_by = auth.uid() where session_id = p_session and revoked_at is null;
  if to_regclass('auth.sessions') is not null then
    begin
      execute 'delete from auth.sessions where id::text = $1 and ($2::uuid is null or user_id = $2)' using p_session, p_uid;
      gone := found;
    exception when insufficient_privilege then
      gone := false;
    end;
  end if;
  return gone;
end $$;

-- a login that also works at another restaurant is never signed out from here (that would reach into the other place)
create or replace function sufra_security.login_shared(p_rid uuid, p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.user_id = p_uid and m.restaurant_id <> p_rid)
$$;

create or replace function sufra_security.require_security_admin(p_rid uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_rid, '{owner,admin}') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not public.mfa_ok(p_rid) then raise exception 'mfa_required' using errcode = '42501'; end if;
end $$;

create or replace function public.security_sessions(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb := '[]'::jsonb; r record; j jsonb;
begin
  perform sufra_security.require_security_admin(p_restaurant_id);
  if to_regclass('auth.sessions') is null then return out; end if;
  for r in execute 'select to_jsonb(s) as j from auth.sessions s
                     where s.user_id in (select m.user_id from public.memberships m where m.restaurant_id = $1 and m.user_id is not null)
                     order by coalesce(s.updated_at, s.created_at) desc limit 300' using p_restaurant_id loop
    j := r.j;
    out := out || jsonb_build_array(jsonb_build_object(
      'id', j ->> 'id', 'userId', j ->> 'user_id',
      'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'role', m.role) order by m.name), '[]'::jsonb)
                    from public.memberships m where m.restaurant_id = p_restaurant_id and m.user_id = (j ->> 'user_id')::uuid),
      'createdAt', j ->> 'created_at', 'lastActiveAt', coalesce(j ->> 'refreshed_at', j ->> 'updated_at', j ->> 'created_at'),
      'userAgent', left(j ->> 'user_agent', 200), 'ip', j ->> 'ip', 'aal', j ->> 'aal', 'notAfter', j ->> 'not_after',
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('deviceId', d.device_id, 'label', d.label, 'status', d.status)), '[]'::jsonb)
                    from public.security_devices d where d.restaurant_id = p_restaurant_id and d.last_session_id = j ->> 'id'),
      'actors', (select count(*) from public.actor_sessions a where a.restaurant_id = p_restaurant_id and a.session_id = j ->> 'id' and a.revoked_at is null and a.expires_at > now()),
      'current', (j ->> 'id') = public.jwt_session_id(),
      'shared', sufra_security.login_shared(p_restaurant_id, (j ->> 'user_id')::uuid),
      'revoked', exists (select 1 from public.security_session_revocations v where v.session_id = j ->> 'id')));
  end loop;
  return out;
end $$;

create or replace function public.security_revoke_session(p_restaurant_id uuid, p_session_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid; tgt_owner boolean;
begin
  perform sufra_security.require_security_admin(p_restaurant_id);
  if to_regclass('auth.sessions') is null then raise exception 'not found' using errcode = 'P0002'; end if;
  execute 'select s.user_id from auth.sessions s where s.id::text = $1' into u using p_session_id;
  if u is null or not exists (select 1 from public.memberships m where m.restaurant_id = p_restaurant_id and m.user_id = u) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select bool_or(m.role = 'owner') into tgt_owner from public.memberships m where m.restaurant_id = p_restaurant_id and m.user_id = u;
  if tgt_owner and not public.has_role(p_restaurant_id, '{owner}') then raise exception 'not allowed' using errcode = '42501'; end if;
  if sufra_security.login_shared(p_restaurant_id, u) then raise exception 'account_shared' using errcode = '42501'; end if;
  return jsonb_build_object('signedOut', sufra_security.kill_session(p_restaurant_id, p_session_id, u));
end $$;

-- a person: every actor token here ends; the login's sessions end too unless the login is shared with another place
create or replace function public.security_revoke_member_sessions(p_restaurant_id uuid, p_membership_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; n int := 0; s text; tokens int;
begin
  perform sufra_security.require_security_admin(p_restaurant_id);
  select * into m from public.memberships x where x.id = p_membership_id and x.restaurant_id = p_restaurant_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if m.role = 'owner' and not public.has_role(p_restaurant_id, '{owner}') then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.actor_sessions set revoked_at = now(), revoked_by = auth.uid()
   where restaurant_id = p_restaurant_id and membership_id = p_membership_id and revoked_at is null;
  get diagnostics tokens = row_count;
  if m.user_id is null or sufra_security.login_shared(p_restaurant_id, m.user_id) then
    return jsonb_build_object('tokens', tokens, 'sessions', 0, 'shared', m.user_id is not null);
  end if;
  if to_regclass('auth.sessions') is not null then
    for s in execute 'select s.id::text from auth.sessions s where s.user_id = $1' using m.user_id loop
      perform sufra_security.kill_session(p_restaurant_id, s, m.user_id);
      n := n + 1;
    end loop;
  end if;
  return jsonb_build_object('tokens', tokens, 'sessions', n, 'shared', false);
end $$;

-- a device: its actor tokens end, it is blocked when asked, and its sign-in session ends unless the login is shared
create or replace function public.security_revoke_device(p_restaurant_id uuid, p_device_id text, p_block boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.security_devices; tokens int; gone boolean := false; shared boolean := false;
begin
  perform sufra_security.require_security_admin(p_restaurant_id);
  select * into d from public.security_devices x where x.restaurant_id = p_restaurant_id and x.device_id = p_device_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  update public.actor_sessions set revoked_at = now(), revoked_by = auth.uid()
   where restaurant_id = p_restaurant_id and device_id = p_device_id and revoked_at is null;
  get diagnostics tokens = row_count;
  if p_block then
    update public.security_devices set status = 'blocked', decided_by = auth.uid(), decided_at = now()
     where restaurant_id = p_restaurant_id and device_id = p_device_id;
  end if;
  if d.last_session_id is not null and d.last_uid is not null then
    shared := sufra_security.login_shared(p_restaurant_id, d.last_uid);
    if not shared then gone := sufra_security.kill_session(p_restaurant_id, d.last_session_id, d.last_uid); end if;
  end if;
  return jsonb_build_object('tokens', tokens, 'signedOut', gone, 'shared', shared, 'blocked', p_block);
end $$;

-- the open offline-flag list for the security page
create or replace function public.security_unverified_list(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sufra_security.require_security_admin(p_restaurant_id);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'table', u.table_name, 'op', u.op, 'rowId', u.row_id, 'data', u.data,
            'reason', u.reason, 'actor', (select m.name from public.memberships m where m.id = u.actor_membership), 'deviceId', u.device_id,
            'queuedAt', u.queued_at, 'flaggedAt', u.flagged_at) order by u.flagged_at desc), '[]'::jsonb)
            from (select * from public.security_unverified x where x.restaurant_id = p_restaurant_id and x.status = 'pending' order by x.flagged_at desc limit 200) u);
end $$;

-- the device's own state, now also "your session was signed out remotely"
create or replace function public.security_device_status(p_restaurant_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text;
begin
  if not public.is_member(p_restaurant_id) then return null; end if;
  select d.status into st from public.security_devices d where d.restaurant_id = p_restaurant_id and d.device_id = public.req_device();
  return jsonb_build_object('device', public.req_device(), 'status', coalesce(st, 'new'),
    'approvalRequired', coalesce(sufra_security.setting(p_restaurant_id, 'deviceApproval'), 'off') = 'required',
    'sessionRevoked', exists (select 1 from public.security_session_revocations r where r.session_id = public.jwt_session_id()),
    'actor', sufra_security.actor_id(p_restaurant_id),
    'mfa', jsonb_build_object('aal', public.current_aal(), 'enrolled', sufra_security.user_has_mfa(auth.uid()),
                              'required', coalesce(sufra_security.setting(p_restaurant_id, 'mfaRequired'), 'false') = 'true'));
end $$;

-- ───────────────────────── 7. never-sent bill deletes (0115), tightened ─────────────────────────
-- may the acting person (or, without a token, the signed-in account) do p_perm here? Used by policies.
create or replace function public.my_can(p_restaurant_id uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r text := sufra_security.actor_role(p_restaurant_id);
begin
  if r is null then
    select m.role into r from public.memberships m where m.restaurant_id = p_restaurant_id and m.user_id = auth.uid() and m.active
     order by case m.role when 'owner' then 0 when 'admin' then 1 when 'manager' then 2 else 3 end limit 1;
  end if;
  return sufra_security.role_can(p_restaurant_id, r, p_perm);
end $$;

-- an order: still open/void, every line still 'new' and never fired, and its bill has nothing paid
drop policy if exists orders_delete_unsent on public.orders;
create policy orders_delete_unsent on public.orders for delete to authenticated
  using (
    public.my_can(restaurant_id, 'orders.edit')
    and public.in_branch(restaurant_id, branch_id)
    and status in ('open', 'void')
    and not exists (select 1 from public.order_items i where i.order_id = orders.id and (i.status <> 'new' or i.fired_at is not null))
    and not exists (select 1 from public.checks c where c.id = orders.check_id and c.paid <> 0)
    and not exists (select 1 from public.payments p where p.check_id = orders.check_id)
  );

-- a bill: nothing paid, no payment row, no order left on it, never sent anywhere
drop policy if exists checks_delete_unsent on public.checks;
create policy checks_delete_unsent on public.checks for delete to authenticated
  using (
    public.my_can(restaurant_id, 'orders.edit')
    and public.in_branch(restaurant_id, branch_id)
    and paid = 0
    and status in ('open', 'void')
    and not exists (select 1 from public.orders o where o.check_id = checks.id)
    and not exists (select 1 from public.payments p where p.check_id = checks.id)
    and not exists (select 1 from public.receipts r where r.check_id = checks.id)
  );

-- the older broad delete policies (0001: managers delete any order, owners/admins any check) judged the signed-in
-- account; on a till signed in with the manager's account that let anyone delete sent or paid bills. Whatever the
-- permissive policies say, a bill that reached the kitchen or took money is deleted only by an acting person (actor
-- token) allowed to void.
create or replace function public.actor_can(p_restaurant_id uuid, p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(sufra_security.role_can(p_restaurant_id, sufra_security.actor_role(p_restaurant_id), p_perm), false)
$$;
drop policy if exists orders_delete_guard on public.orders;
create policy orders_delete_guard on public.orders as restrictive for delete to authenticated
  using (
    public.actor_can(restaurant_id, 'orders.void')
    or (status in ('open', 'void')
        and not exists (select 1 from public.order_items i where i.order_id = orders.id and (i.status <> 'new' or i.fired_at is not null))
        and not exists (select 1 from public.checks c where c.id = orders.check_id and c.paid <> 0)
        and not exists (select 1 from public.payments p where p.check_id = orders.check_id))
  );
drop policy if exists checks_delete_guard on public.checks;
create policy checks_delete_guard on public.checks as restrictive for delete to authenticated
  using (
    public.actor_can(restaurant_id, 'orders.void')
    or (paid = 0 and status in ('open', 'void')
        and not exists (select 1 from public.payments p where p.check_id = checks.id)
        and not exists (select 1 from public.receipts r where r.check_id = checks.id))
  );

-- deleted orders are chained (checks are chained already: 0121 watches every delete of an audited table)
create or replace function sufra_security.chain_order_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform sufra_security.chain_append(old.restaurant_id, 'orders', old.id::text, 'D',
    jsonb_build_object('id', old.id, 'branch_id', old.branch_id, 'number', old.number, 'status', old.status, 'check_id', old.check_id,
                       'source', old.source, 'mode', old.mode));
  return null;
end $$;
drop trigger if exists zz_orders_delete_chain on public.orders;
create trigger zz_orders_delete_chain after delete on public.orders
  for each row execute function sufra_security.chain_order_delete();

-- ───────────────────────── exposure ─────────────────────────
insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
  ('rate_hit', false, false, 'service role only (server rate limiter)'),
  ('permission_matrix', false, true, 'members: the owner''s saved permission matrix'),
  ('current_actor', false, true, 'actor token'), ('actor_from_password', false, true, 'actor token'), ('actor_end', false, true, 'actor token'),
  ('sensitive_guard', false, true, 'called by the sensitive-write trigger'), ('jwt_session_id', false, true, 'helper'),
  ('my_can', false, true, 'RLS helper'), ('actor_can', false, true, 'RLS helper'),
  ('security_flag_unverified', false, true, 'offline writes'), ('security_resolve_unverified', false, true, 'security'),
  ('security_unverified_list', false, true, 'security'), ('security_sessions', false, true, 'security'),
  ('security_revoke_session', false, true, 'security'), ('security_revoke_member_sessions', false, true, 'security'),
  ('security_revoke_device', false, true, 'security')
on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;

do $$
declare f text;
begin
  foreach f in array array['public.permission_matrix(uuid)', 'public.current_actor(uuid)', 'public.actor_from_password(uuid)', 'public.actor_end(uuid)',
                           'public.sensitive_guard(text,text,jsonb,jsonb)', 'public.my_can(uuid,text)', 'public.actor_can(uuid,text)',
                           'public.security_flag_unverified(uuid,text,text,uuid,jsonb,text,timestamptz)', 'public.security_resolve_unverified(uuid,bigint,boolean)',
                           'public.security_unverified_list(uuid)', 'public.security_sessions(uuid)', 'public.security_revoke_session(uuid,text)',
                           'public.security_revoke_member_sessions(uuid,uuid)', 'public.security_revoke_device(uuid,text,boolean)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
revoke execute on function public.jwt_session_id() from public, anon;
grant execute on function public.jwt_session_id() to authenticated, service_role;

do $$ begin perform sufra_security.lockdown(); perform sufra_security.attach_chain(); end $$;
