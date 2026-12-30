-- 0174 — flood gate for the public (anon) API. Before PostgREST runs any request it calls sufra_gate.pre_request()
-- (pgrst.db_pre_request). For anonymous calls to the guest RPCs that write something or can be guessed at (orders,
-- promo codes on an order, waiter calls, bookings, device PIN linking…) it counts hits per client address in fixed
-- windows (public.rate_hit, 0170) and answers 429 once a limit is passed. Addresses are stored hashed, never raw.
-- Limits are per address per restaurant-wide window and generous: a busy venue whose guests share one Wi-Fi must not
-- be blocked; a script sending hundreds of fake orders or trying coupon codes is.
-- Staff (authenticated) and the server (service_role) are never counted here.

create schema if not exists sufra_gate;
revoke all on schema sufra_gate from public;
grant usage on schema sufra_gate to anon, authenticated, service_role;

create table if not exists sufra_gate.limits (
  fn        text primary key,           -- RPC name as in /rest/v1/rpc/<fn>
  max_hits  int  not null check (max_hits > 0),
  window_s  int  not null check (window_s between 10 and 86400)
);
alter table sufra_gate.limits enable row level security;
revoke all on sufra_gate.limits from public, anon, authenticated;

insert into sufra_gate.limits (fn, max_hits, window_s) values
  ('guest_place_order',        30, 600),
  ('guest_place_order_v2',     30, 600),
  ('guest_place_order_v3',     30, 600),
  ('guest_apply_promos',       30, 600),
  ('guest_join_loyalty',       15, 600),
  ('guest_messaging_consent',  20, 600),
  ('guest_call_waiter',        40, 600),
  ('guest_call_waiter_item',   40, 600),
  ('guest_book',               15, 600),
  ('guest_waitlist_join',      15, 600),
  ('guest_complaint_submit',   10, 600),
  ('guest_feedback_submit',    20, 600),
  ('guest_pickup_survey',      20, 600),
  ('guest_pickup_subscribe',   30, 600),
  ('guest_voice_log',          60, 600),
  ('guest_banner_track',      300, 600),
  ('guest_menu_hit',          600, 600),
  ('public_sponsored_track',  300, 600),
  ('link_device',              10, 600),
  ('print_station_claim',      20, 600)
on conflict (fn) do update set max_hits = excluded.max_hits, window_s = excluded.window_s;

create or replace function sufra_gate.pre_request() returns void
language plpgsql security definer set search_path = '' as $$
declare
  path text := coalesce(current_setting('request.path', true), '');
  v_fn text; lim sufra_gate.limits; h json; ip text; r jsonb;
begin
  if coalesce(current_setting('request.jwt.claims', true)::json ->> 'role', 'anon') <> 'anon' then return; end if;
  if path !~ '^/rpc/' then return; end if;
  -- read-only calls (stable functions, GET) cannot write the counter; they change nothing, so they are not counted
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  v_fn := lower(substr(path, 6));
  select * into lim from sufra_gate.limits l where l.fn = v_fn;
  if not found then return; end if;
  h := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip := coalesce(nullif(h ->> 'cf-connecting-ip', ''), nullif(trim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''), nullif(h ->> 'x-real-ip', ''));
  if ip is null then return; end if;
  r := public.rate_hit('gate:' || v_fn || ':' || encode(extensions.digest(ip, 'sha256'), 'hex'), lim.max_hits, lim.window_s);
  if not (r ->> 'ok')::boolean then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'rate_limited', 'message', 'Too many requests, try again shortly')::text,
      detail  = json_build_object('status', 429, 'headers', json_build_object('Retry-After', (r ->> 'retry_after')))::text;
  end if;
end $$;
revoke all on function sufra_gate.pre_request() from public;
grant execute on function sufra_gate.pre_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'sufra_gate.pre_request';
notify pgrst, 'reload config';

-- guest_place_order (v1) is not called by the apps any more (the guest page uses v3, table/voice orders v2):
-- close it so nobody can go around the newer checks.
do $$ begin
  if to_regclass('sufra_security.rpc_exposure') is not null then
    update sufra_security.rpc_exposure set anon = false, note = 'retired guest order (v1): apps use v2/v3 (0174)' where fn = 'guest_place_order';
    perform sufra_security.lockdown();
  end if;
end $$;
