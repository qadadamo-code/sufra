-- Security checks for migrations 0120_security_core.sql + 0121_audit_chain.sql (run by supabase/tests/security.sh on a
-- throwaway local Postgres with the Supabase stand-ins + seed). Every block proves one control is enforced by the
-- database itself, not by the UI. Rows: docs/security-audit.md · docs/spec/security.md.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;
create or replace function pg_temp.dev(d text) returns void language sql as $$
  select set_config('request.headers', case when d is null then '' else jsonb_build_object('x-sufra-device', d, 'x-real-ip', '198.51.100.7')::text end, false) $$;
create or replace function pg_temp.aal(a text) returns void language sql as $$
  select set_config('request.jwt.claims', case when a is null then '' else jsonb_build_object('aal', a)::text end, false) $$;
-- device + acting person (actor token, 0170) in the request headers
create or replace function pg_temp.hdr(d text, tok text) returns void language sql as $$
  select set_config('request.headers', jsonb_strip_nulls(jsonb_build_object('x-sufra-device', d, 'x-real-ip', '198.51.100.7', 'x-sufra-actor', tok))::text, false) $$;
create or replace function pg_temp.claims(c jsonb) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce(c::text, ''), false) $$;

-- ─── 1. function exposure (advisors: anon/authenticated security definer executable, search_path mutable) ───
do $$ declare bad text; begin
  select string_agg(p.oid::regprocedure::text, ', ') into bad
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and not exists (select 1 from sufra_security.rpc_exposure x where x.fn = p.proname and x.anon);
  assert bad is null, 'definer functions callable without signing in: ' || coalesce(bad, '');
  select string_agg(p.oid::regprocedure::text, ', ') into bad
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where p.pronamespace = 'public'::regnamespace and p.prosecdef and a.grantee = 0;
  assert bad is null, 'definer functions open to PUBLIC: ' || coalesce(bad, '');
  select string_agg(p.oid::regprocedure::text, ', ') into bad
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'sufra_security'::regnamespace) and p.prokind = 'f'
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  assert bad is null, 'functions without a fixed search_path: ' || coalesce(bad, '');
  select string_agg(p.oid::regprocedure::text, ', ') into bad
    from pg_proc p where p.pronamespace = 'sufra_security'::regnamespace
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  assert bad is null, 'internal security helpers callable by clients: ' || coalesce(bad, '');
  select string_agg(c.relname, ', ') into bad from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity;
  assert bad is null, 'tables without RLS: ' || coalesce(bad, '');
  -- the vetted guest RPCs still work for anon
  assert has_function_privilege('anon', 'public.guest_menu(text,text)', 'execute'), 'guest menu stays public';
  assert has_function_privilege('anon', 'public.link_device(text,text)', 'execute'), 'device linking stays public';
  assert has_function_privilege('authenticated', 'public.pin_roster(uuid)', 'execute'), 'staff RPCs stay for staff';
end $$;
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform public.pin_roster((select '00000000-0000-4000-8000-000000000000'::uuid)); raise exception 'anon called pin_roster';
  exception when insufficient_privilege then null; end;
  begin perform public.set_member_password('00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000', 'x'); raise exception 'anon called set_member_password';
  exception when insufficient_privilege then null; end;
  begin perform public.undo_change(1); raise exception 'anon called undo_change';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.pin_attempts; raise exception 'anon read pin_attempts';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.audit_chain; raise exception 'anon read audit_chain';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ─── 2. PIN brute force: per device, exponential, a success does not launder misses ───
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.dev('dev-shared-pos-1') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); i int; locked boolean := false; secs int; begin
  assert public.verify_any_pin(rid, '4000') ->> 'role' = 'cashier', 'right PIN signs in';
  for i in 1..10 loop
    assert public.verify_any_pin(rid, (990000 + i)::text) is null, 'wrong PIN answers null';
  end loop;
  begin perform public.verify_any_pin(rid, '4000');
  exception when raise_exception then
    assert sqlerrm = 'pin_locked', 'locked: ' || sqlerrm;
    get stacked diagnostics secs = pg_exception_detail;
    locked := true;
  end;
  assert locked, 'the 11th try on this device is refused, even with a right PIN (no laundering)';
  assert secs between 1 and 31, 'first back-off is ~30 s, got ' || secs;
end $$;
reset role;
-- after the wait, misses keep counting for 24 h and the wait doubles every 10 more misses (exponential, capped at 1 h)
update public.pin_attempts set at = at - interval '31 seconds';
insert into public.pin_attempts (at, kind, ok, restaurant_id, device_id)
select clock_timestamp() - interval '40 seconds', 'signin', false, (select id from public.restaurants where slug = 'sufra-zamalek'), 'dev-shared-pos-1'
  from generate_series(1, 9);
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); secs int; begin
  assert public.verify_any_pin(rid, '980001') is null, 'the 20th miss is answered (the 30 s wait is over)';
  begin perform public.verify_any_pin(rid, '4000'); raise exception 'not locked after 20 misses';
  exception when raise_exception then
    if sqlerrm <> 'pin_locked' then raise; end if;
    get stacked diagnostics secs = pg_exception_detail;
  end;
  assert secs between 31 and 61, 'second back-off is ~60 s, got ' || secs;
end $$;
reset role;
-- a manager can clear the lock for a disrupted shared POS
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  perform public.security_clear_pin_locks(rid);
end $$;
reset role;
-- clearing removes the device's misses (the session marker stays)
do $$ begin assert (select count(*) from public.pin_attempts where not ok) = 0, 'cleared'; end $$;
-- cashier cannot read the attempt log; owner can
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ begin assert (select count(*) from public.pin_attempts) > 0, 'owner reads the attempt log'; end $$;
reset role;
delete from public.pin_attempts;

do $$ begin
  assert sufra_security.backoff(9, 10, interval '1 hour') = interval '0', 'no wait under the threshold';
  assert sufra_security.backoff(40, 10, interval '1 hour') = interval '4 minutes', '30 s × 2^3';
  assert sufra_security.backoff(500, 10, interval '1 hour') = interval '1 hour', 'capped at 1 h';
end $$;

-- ─── 3. one targeted person: 5 misses lock that person only, for minutes ───
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.dev('dev-shared-pos-2') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  cashier uuid := (select id from public.memberships where restaurant_id = rid and name = 'سارة حسني');
  other uuid := (select id from public.memberships where restaurant_id = rid and name = 'مصطفى عادل'); i int; begin
  for i in 1..5 loop assert public.verify_staff_pin(rid, cashier, '0001') is null, 'miss'; end loop;
  begin perform public.verify_staff_pin(rid, cashier, '4000'); raise exception 'targeted person not locked';
  exception when raise_exception then if sqlerrm <> 'pin_locked' then raise; end if; end;
  assert public.verify_staff_pin(rid, other, '4100') ->> 'role' = 'cashier', 'others still sign in';
  -- the change-PIN oracle is closed: another person's PIN can't be probed through change_my_pin
  begin perform public.change_my_pin(rid, (select id from public.memberships where restaurant_id = rid and name = 'نورهان علي'), '1234', '482913'); raise exception 'change_my_pin probed another person';
  exception when insufficient_privilege then if sqlerrm <> 'pin_verify_first' then raise; end if; end;
end $$;
reset role;
delete from public.pin_attempts;

-- ─── 4. device linking (anonymous): per phone number, not one global switch for everybody ───
select pg_temp.act(null) \g /dev/null
select pg_temp.dev('dev-new-phone-1') \g /dev/null
set role anon;
do $$ declare i int; r jsonb; begin
  for i in 1..5 loop
    assert (public.link_device('01005550104', (770000 + i)::text) ->> 'ok')::boolean = false, 'wrong PIN';
  end loop;
  begin perform public.link_device('01005550104', '4000'); raise exception 'phone not locked';
  exception when raise_exception then if sqlerrm <> 'link_locked' then raise; end if; end;
  -- another employee is not locked out by someone else's misses (was: 5 misses locked linking for everyone)
  perform pg_temp.dev('dev-new-phone-2');
  r := public.link_device('01005550105', '4100');
  assert (r ->> 'ok')::boolean, 'another phone still links';
end $$;
reset role;
delete from public.pin_attempts;

-- ─── 5. step-up: "approved by X" only when X is the caller or X typed the PIN for it ───
insert into auth.users (id, email) values ('22222222-2222-4222-8222-222222222222', 'cashier-device@test');
update public.memberships set user_id = '22222222-2222-4222-8222-222222222222' where name = 'سارة حسني'
   and restaurant_id = (select id from public.restaurants where slug = 'sufra-zamalek');
select set_config('sufra.t_mgr', (select m.id from public.memberships m join public.restaurants r on r.id = m.restaurant_id where r.slug = 'sufra-zamalek' and m.role = 'manager')::text, false) \g /dev/null
select set_config('sufra.t_me', (select m.id from public.memberships m join public.restaurants r on r.id = m.restaurant_id where r.slug = 'sufra-zamalek' and m.name = 'سارة حسني')::text, false) \g /dev/null
select pg_temp.act('22222222-2222-4222-8222-222222222222') \g /dev/null
select pg_temp.dev('dev-cashier-1') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  mgr uuid := current_setting('sufra.t_mgr')::uuid;
  me uuid := current_setting('sufra.t_me')::uuid;
  chk uuid := (select id from public.checks where restaurant_id = rid and status = 'open' and discount_approved_by is null limit 1);
  req uuid; begin
  assert chk is not null and mgr is not null and me is not null, 'fixtures';
  begin update public.checks set discount_approved_by = mgr where id = chk; raise exception 'forged discount approval';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- forged remote approval: the cashier answers her own request as the manager
  insert into public.staff_requests (restaurant_id, kind, member_id, status, amount, data, created_by)
  values (rid, 'approval', me, 'pending', 0, jsonb_build_object('action', 'discount'), me) returning id into req;
  begin update public.staff_requests set status = 'approved', data = data || jsonb_build_object('approvedBy', jsonb_build_object('id', mgr, 'name', 'x', 'role', 'manager')) where id = req;
    raise exception 'forged remote approval';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- inserting an approval that is already approved is refused too
  begin insert into public.staff_requests (restaurant_id, kind, member_id, status, amount, data, created_by)
        values (rid, 'approval', me, 'approved', 0, jsonb_build_object('approvedBy', jsonb_build_object('id', mgr)), me);
    raise exception 'pre-approved request accepted';
  exception when insufficient_privilege then null; end;
  -- the manager types the PIN on this device: a short grant, then the write goes through
  assert public.verify_approver_pin(rid, '3000', array[mgr]) ->> 'grant_id' is not null, 'grant issued';
  update public.checks set discount_approved_by = mgr where id = chk;
  assert (select discount_approved_by from public.checks where id = chk) = mgr, 'approved write accepted';
  update public.checks set discount_approved_by = null where id = chk;
  -- a wrong approver PIN issues nothing
  assert public.verify_approver_pin(rid, '3999', array[mgr]) is null, 'wrong approver PIN';
end $$;
reset role;
delete from public.step_up_grants;
-- the manager answers from his own phone (remote approval). Being signed in with the manager's account is not enough
-- any more (0170: anyone at a device signed in with that account could approve); he is the acting person once his PIN
-- (or a fresh password) gave the device an actor token. Then: accepted, and the requester gets the grant.
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.dev('dev-manager-phone') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  mgr uuid := (select id from public.memberships where restaurant_id = rid and role = 'manager');
  req uuid := (select id from public.staff_requests where restaurant_id = rid and kind = 'approval' and status = 'pending' order by created_at desc limit 1); begin
  begin update public.staff_requests set status = 'approved', data = data || jsonb_build_object('approvedBy', jsonb_build_object('id', mgr, 'name', 'm', 'role', 'manager')) where id = req;
    raise exception 'approved by the account, not the person';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  perform set_config('sufra.t_tok', public.verify_staff_pin(rid, mgr, '3000') ->> 'actor_token', false);
end $$;
reset role;
select pg_temp.hdr('dev-manager-phone', current_setting('sufra.t_tok')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  mgr uuid := (select id from public.memberships where restaurant_id = rid and role = 'manager');
  req uuid := (select id from public.staff_requests where restaurant_id = rid and kind = 'approval' and status = 'pending' order by created_at desc limit 1); begin
  update public.staff_requests set status = 'approved', data = data || jsonb_build_object('approvedBy', jsonb_build_object('id', mgr, 'name', 'm', 'role', 'manager')) where id = req;
  assert (select status from public.staff_requests where id = req) = 'approved', 'remote approval by the manager';
end $$;
reset role;
select pg_temp.dev(null) \g /dev/null
do $$ begin
  assert (select count(*) from public.step_up_grants where for_uid = '22222222-2222-4222-8222-222222222222' and via = 'remote') = 1, 'requester got the grant';
  assert (select for_actor from public.step_up_grants where via = 'remote') = current_setting('sufra.t_me')::uuid and (select device_id from public.step_up_grants where via = 'remote') is null,
    'the remote grant is for the person who asked, on any of her devices';
end $$;

-- ─── 6. history never stores secrets; undo can't bypass RLS on people/settings ───
do $$ begin
  assert not exists (select 1 from public.change_log where before ? 'pin_hash' or after ? 'pin_hash' or before ? 'secret_hash' or after ? 'secret_hash'),
    'change_log holds PIN/device secret hashes';
end $$;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  w uuid := (select id from public.memberships where restaurant_id = rid and name = 'أحمد سمير'); begin
  perform public.set_staff_pin(rid, w, '583920');
  update public.memberships set role = 'cashier' where id = w;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.change_log where before ? 'pin_hash' or after ? 'pin_hash'), 'new PIN leaked into change_log';
  assert exists (select 1 from public.change_log where table_name = 'memberships' and after ? '_secret_changed'), 'PIN change is journaled as a flag';
end $$;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare cid bigint := (select id from public.change_log where table_name = 'memberships' and after ->> 'role' = 'cashier' order by id desc limit 1); begin
  assert cid is not null, 'fixture: role change journaled';
  begin perform public.undo_change(cid); raise exception 'manager undid a membership change';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- weak / sequential PINs are refused
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  w uuid := (select id from public.memberships where restaurant_id = rid and name = 'أحمد سمير'); begin
  begin perform public.set_staff_pin(rid, w, '123456'); raise exception 'weak PIN accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.set_staff_pin(rid, w, '777777'); raise exception 'repeated PIN accepted';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- ─── 7. cross-restaurant account takeover is closed ───
insert into auth.users (id, email) values ('33333333-3333-4333-8333-333333333333', 'other-owner@test');
select pg_temp.act('33333333-3333-4333-8333-333333333333') \g /dev/null
select set_config('sufra.test_other_rid', public.create_restaurant('other-place', '{"ar":"مكان تاني","en":"Other place"}'::jsonb, 'Other owner')::text, false) \g /dev/null
reset role;
do $$ declare orid uuid := (select id from public.restaurants where slug = 'other-place'); begin
  assert orid is not null, 'fixture: other restaurant';
end $$;
select set_config('sufra.t_victim', (select user_id from public.memberships where email = 'manager@sufra.demo' limit 1)::text, false) \g /dev/null
select set_config('sufra.t_zm', (select id from public.restaurants where slug = 'sufra-zamalek')::text, false) \g /dev/null
set role authenticated;
do $$ declare orid uuid := (select id from public.restaurants where slug = 'other-place');
  victim uuid := current_setting('sufra.t_victim')::uuid; begin
  assert orid is not null and victim is not null, 'fixtures';
  -- 7a: pointing a membership at somebody else's login
  begin insert into public.memberships (restaurant_id, user_id, name, role) values (orid, victim, 'victim', 'manager');
    raise exception 'client attached another login';
  exception when insufficient_privilege then null; end;
  -- tenant isolation: nothing of Zamalek is visible
  assert (select count(*) from public.orders where restaurant_id = current_setting('sufra.t_zm')::uuid) = 0, 'other owner sees Zamalek orders';
  assert (select count(*) from public.memberships where restaurant_id = current_setting('sufra.t_zm')::uuid) = 0, 'other owner sees Zamalek people';
  assert (select count(*) from public.restaurants where id = current_setting('sufra.t_zm')::uuid) = 0, 'other owner sees Zamalek';
  assert (select count(*) from public.audit_chain) = (select count(*) from public.audit_chain where restaurant_id = orid), 'other owner sees foreign audit rows';
  assert (select count(*) from public.security_devices) = 0, 'other owner sees foreign devices';
  begin perform public.verify_any_pin(current_setting('sufra.t_zm')::uuid, '1000'); raise exception 'cross-tenant PIN check';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- 7b: the manager also works at the other place (attached by the server); its owner may not reset his password
insert into public.memberships (restaurant_id, user_id, name, role)
select id, (select user_id from public.memberships where email = 'manager@sufra.demo' limit 1), 'shared manager', 'manager' from public.restaurants where slug = 'other-place';
set role authenticated;
do $$ declare orid uuid := (select id from public.restaurants where slug = 'other-place');
  mid uuid := (select id from public.memberships where restaurant_id = orid and name = 'shared manager'); begin
  begin perform public.set_member_password(orid, mid, 'a-new-password-1'); raise exception 'reset a shared account';
  exception when insufficient_privilege then if sqlerrm <> 'account_shared' then raise; end if; end;
  begin perform public.set_member_email(orid, mid, 'attacker@test.example'); raise exception 'changed a shared account email';
  exception when insufficient_privilege then if sqlerrm <> 'account_shared' then raise; end if; end;
end $$;
reset role;

-- ─── 8. MFA: a TOTP-enrolled owner needs an aal2 session for owner actions ───
create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text);
insert into auth.mfa_factors (user_id, status) select user_id, 'verified' from public.memberships where email = 'owner@sufra.demo' limit 1;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
select pg_temp.aal('aal1') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  w uuid := (select id from public.memberships where restaurant_id = rid and name = 'يوسف محمود'); n int; begin
  assert not public.mfa_ok(rid), 'aal1 is not enough';
  begin perform public.set_staff_pin(rid, w, '615273'); raise exception 'PIN set without MFA';
  exception when insufficient_privilege then if sqlerrm <> 'mfa_required' then raise; end if; end;
  update public.settings set auto_lock_minutes = 7 where restaurant_id = rid;
  get diagnostics n = row_count;
  assert n = 0, 'settings changed at aal1';
  update public.memberships set name = name where id = w;
  get diagnostics n = row_count;
  assert n = 0, 'people changed at aal1';
end $$;
reset role;
select pg_temp.aal('aal2') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  w uuid := (select id from public.memberships where restaurant_id = rid and name = 'يوسف محمود'); n int; begin
  assert public.mfa_ok(rid), 'aal2 passes';
  perform public.set_staff_pin(rid, w, '615273');
  update public.settings set auto_lock_minutes = 7 where restaurant_id = rid;
  get diagnostics n = row_count;
  assert n = 1, 'settings change at aal2';
end $$;
reset role;
select pg_temp.aal(null) \g /dev/null
delete from auth.mfa_factors;

-- ─── 9. device approval ───
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
update public.settings set security = jsonb_build_object('deviceApproval', 'required') where restaurant_id = (select id from public.restaurants where slug = 'sufra-zamalek');
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.dev('dev-unknown-tablet') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  assert public.security_device_register(rid, 'Bar tablet') = 'pending', 'new device waits';
  begin perform public.verify_any_pin(rid, '4100'); raise exception 'unapproved device signed in';
  exception when raise_exception then if sqlerrm <> 'device_pending' then raise; end if; end;
  begin perform public.security_set_device(rid, 'dev-unknown-tablet', 'active'); raise exception 'manager approved a device';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  perform public.security_set_device(rid, 'dev-unknown-tablet', 'active');
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  assert public.verify_any_pin(rid, '4100') ->> 'role' = 'cashier', 'approved device signs in';
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  perform public.security_set_device(rid, 'dev-unknown-tablet', 'blocked');
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  begin perform public.verify_any_pin(rid, '4100'); raise exception 'blocked device signed in';
  exception when raise_exception then if sqlerrm <> 'device_blocked' then raise; end if; end;
  assert (select count(*) from public.pin_roster(rid)) = 0, 'blocked device gets no roster';
end $$;
reset role;
-- 9b: the settings RPC keeps only known keys, clamps numbers, and is owner/admin only
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); r jsonb; begin
  begin perform public.security_save_settings(rid, '{"deviceApproval": "maybe"}'); raise exception 'bad value saved';
  exception when invalid_parameter_value then null; end;
  r := public.security_save_settings(rid, '{"stepUpTtlMin": 9999, "evil": 1, "mfaRequired": true}');
  assert (r->>'stepUpTtlMin')::int = 240 and not r ? 'evil' and (r->>'mfaRequired')::boolean, 'settings clamped: ' || r::text;
  -- once two-step sign-in is required, an aal1 owner session can't change security any more
  begin perform public.security_save_settings(rid, '{"mfaRequired": false}'); raise exception 'aal1 owner turned MFA off';
  exception when insufficient_privilege then if sqlerrm <> 'mfa_required' then raise; end if; end;
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  begin perform public.security_save_settings(rid, '{"deviceApproval": "off"}'); raise exception 'manager changed security settings';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.settings set security = '{}'::jsonb;

-- ─── 10. tamper-evident audit chain ───
select pg_temp.act(null) \g /dev/null
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); v jsonb; begin
  assert (select count(*) from public.audit_chain where restaurant_id = rid) > 0, 'sensitive writes are chained';
  assert exists (select 1 from public.audit_chain where restaurant_id = rid and table_name = 'checks' and summary ? 'discount_approved_by'), 'discount approvals chained';
  assert exists (select 1 from public.audit_chain where restaurant_id = rid and table_name = 'memberships' and summary ->> 'pin_hash_changed' = 'true'), 'PIN change chained as a flag';
  assert not exists (select 1 from public.audit_chain where summary::text like '%$2a$%' or summary::text like '%$2b$%'), 'a bcrypt hash reached the chain';
  v := public.audit_chain_verify(rid);
  assert (v ->> 'ok')::boolean, 'chain verifies: ' || v::text;
end $$;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  begin update public.audit_chain set summary = '{}' where restaurant_id = rid; raise exception 'audit row edited';
  exception when insufficient_privilege then null; end;
  begin delete from public.audit_chain where restaurant_id = rid; raise exception 'audit row deleted';
  exception when insufficient_privilege then null; end;
  assert (public.audit_chain_verify(rid) ->> 'ok')::boolean, 'owner verifies';
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ begin
  begin perform public.audit_chain_verify((select id from public.restaurants where slug = 'sufra-zamalek')); raise exception 'manager verified the chain';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.audit_chain) = 0, 'manager reads the chain';
end $$;
reset role;
-- even the table owner can't edit it while the guard is on; a superuser who switches the guard off is caught by verify
do $$ begin
  begin update public.audit_chain set summary = '{}' where seq = 1; raise exception 'owner edited the chain';
  exception when insufficient_privilege then null; end;
end $$;
alter table public.audit_chain disable trigger audit_chain_no_update;
update public.audit_chain set summary = summary || '{"amount": 1}'
 where restaurant_id = (select id from public.restaurants where slug = 'sufra-zamalek') and seq = 2;
alter table public.audit_chain enable trigger audit_chain_no_update;
select pg_temp.act(null) \g /dev/null
do $$ declare v jsonb := public.audit_chain_verify((select id from public.restaurants where slug = 'sufra-zamalek')); begin
  assert not (v ->> 'ok')::boolean and (v ->> 'broken_at')::int = 2, 'tampering detected at seq 2: ' || v::text;
end $$;

-- ─── 11. shared device (0170): the actor token, not the signed-in account, decides who is acting ───
-- fixtures (as the table owner): a fired line, an open shift, the people
select set_config('sufra.t_rid', (select id from public.restaurants where slug = 'sufra-zamalek')::text, false) \g /dev/null
select set_config('sufra.t_mgr', (select id from public.memberships where restaurant_id = current_setting('sufra.t_rid')::uuid and role = 'manager')::text, false) \g /dev/null
select set_config('sufra.t_cash', (select id from public.memberships where restaurant_id = current_setting('sufra.t_rid')::uuid and name = 'سارة حسني')::text, false) \g /dev/null
select set_config('sufra.t_line', (select i.id from public.order_items i join public.orders o on o.id = i.order_id where i.restaurant_id = current_setting('sufra.t_rid')::uuid and i.status in ('sent', 'preparing', 'ready') and o.source in ('waiter', 'phone') order by i.id limit 1)::text, false) \g /dev/null
select set_config('sufra.t_line2', (select i.id from public.order_items i join public.orders o on o.id = i.order_id where i.restaurant_id = current_setting('sufra.t_rid')::uuid and i.status in ('sent', 'preparing', 'ready') and o.source in ('waiter', 'phone') order by i.id offset 1 limit 1)::text, false) \g /dev/null
update public.order_items set fired_at = coalesce(fired_at, now()), discount = 0 where id in (current_setting('sufra.t_line')::uuid, current_setting('sufra.t_line2')::uuid);
insert into public.shifts (restaurant_id, branch_id, device, opened_by, status)
select r.id, (select b.id from public.branches b where b.restaurant_id = r.id order by b.is_default desc limit 1), 'TILL-T1', current_setting('sufra.t_cash')::uuid, 'open'
  from public.restaurants r where r.id = current_setting('sufra.t_rid')::uuid;
select set_config('sufra.t_shift', (select id from public.shifts where device = 'TILL-T1')::text, false) \g /dev/null
select set_config('sufra.t_chk', (select c.id from public.checks c where c.restaurant_id = current_setting('sufra.t_rid')::uuid order by c.id limit 1)::text, false) \g /dev/null
delete from public.pin_attempts;

-- the till is signed in with the MANAGER's account; nobody has typed a PIN yet
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.hdr('dev-shared-till', null) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; line uuid := current_setting('sufra.t_line')::uuid; r jsonb; begin
  begin update public.order_items set status = 'void', void_reason = 'x', voided_by = current_setting('sufra.t_mgr')::uuid where id = line;
    raise exception 'void with the account alone';
  exception when insufficient_privilege then if sqlerrm <> 'actor_required' then raise; end if; end;
  begin insert into public.payments (restaurant_id, branch_id, check_id, method, amount, status)
        select rid, c.branch_id, c.id, 'cash', -1000, 'refunded' from public.checks c where c.id = current_setting('sufra.t_chk')::uuid;
    raise exception 'refund with the account alone';
  exception when insufficient_privilege then if sqlerrm <> 'actor_required' then raise; end if; end;
  -- ordinary writes are untouched
  update public.order_items set notes = 'no onions' where id = line;
  -- the cashier types her PIN: a token for her, on this device, under this login
  r := public.verify_any_pin(rid, '4000');
  assert r ->> 'role' = 'cashier' and r ->> 'actor_token' ~ '^[0-9a-f]{64}$' and (r ->> 'actor_expires')::timestamptz > now() + interval '11 hours', 'PIN sign-in returns a token: ' || r::text;
  perform set_config('sufra.t_tok', r ->> 'actor_token', false);
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.actor_sessions where token_hash = current_setting('sufra.t_tok')) and exists (select 1 from public.actor_sessions where token_hash = encode(extensions.digest(current_setting('sufra.t_tok'), 'sha256'), 'hex')), 'only the hash is stored';
  assert not has_column_privilege('authenticated', 'public.actor_sessions', 'token_hash', 'select'), 'token hashes are not readable by clients';
end $$;
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tok')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; line uuid := current_setting('sufra.t_line')::uuid;
  mgr uuid := current_setting('sufra.t_mgr')::uuid; me uuid := current_setting('sufra.t_cash')::uuid; sh uuid := current_setting('sufra.t_shift')::uuid;
  bid uuid := (select branch_id from public.shifts where id = current_setting('sufra.t_shift')::uuid); up bigint; begin
  assert public.current_actor(rid) ->> 'role' = 'cashier', 'the server knows the cashier is acting';
  -- 11a. void after the kitchen saw it: the cashier can't, even on the manager's account, even writing the manager's id
  begin update public.order_items set status = 'void', void_reason = 'x', voided_by = mgr where id = line; raise exception 'cashier voided a fired line';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- 11b. comps / discounts: within the limit yes, over it no
  select unit_price into up from public.order_items where id = line;
  update public.order_items set discount = floor(up * qty * 0.05) where id = line;
  begin update public.order_items set discount = up * qty where id = line; raise exception 'cashier comped a line';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- 11c. price override below the menu price
  begin update public.order_items set unit_price = 1 where id = line; raise exception 'cashier cut a price';
  exception when insufficient_privilege then if sqlerrm <> 'price_override' then raise; end if; end;
  -- 11d. refunds
  begin insert into public.payments (restaurant_id, branch_id, check_id, method, amount, status, taken_by)
        select rid, c.branch_id, c.id, 'cash', -1000, 'refunded', me from public.checks c where c.id = current_setting('sufra.t_chk')::uuid;
    raise exception 'cashier refunded';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- 11e. cash: paid-in as herself yes; as somebody else no; a no-sale open "approved by" the manager without his PIN no
  insert into public.cash_movements (restaurant_id, branch_id, shift_id, kind, amount, reason, actor_id) values (rid, bid, sh, 'in', 5000, 'float top-up', me);
  begin insert into public.cash_movements (restaurant_id, branch_id, shift_id, kind, amount, reason, actor_id) values (rid, bid, sh, 'out', 5000, 'x', mgr);
    raise exception 'cash move recorded as someone else';
  exception when insufficient_privilege then if sqlerrm <> 'actor_mismatch' then raise; end if; end;
  begin insert into public.cash_movements (restaurant_id, branch_id, shift_id, kind, amount, reason, actor_id, approved_by) values (rid, bid, sh, 'no_sale', 0, 'x', me, mgr);
    raise exception 'forged no-sale approval';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  -- 11f. the manager types his PIN on this till: a grant for HER, here; now the same writes go through
  assert public.verify_approver_pin(rid, '3000', array[mgr]) ->> 'grant_id' is not null, 'grant';
  assert (select for_actor from public.step_up_grants order by created_at desc limit 1) = me, 'the grant is bound to the acting cashier';
  update public.order_items set status = 'void', void_reason = 'guest left', voided_by = mgr where id = line;
  insert into public.payments (restaurant_id, branch_id, check_id, method, amount, status, taken_by)
  select rid, c.branch_id, c.id, 'cash', -1000, 'refunded', me from public.checks c where c.id = current_setting('sufra.t_chk')::uuid;
  insert into public.cash_movements (restaurant_id, branch_id, shift_id, kind, amount, reason, actor_id, approved_by) values (rid, bid, sh, 'no_sale', 0, 'change for a note', me, mgr);
  update public.order_items set discount = unit_price * qty where id = current_setting('sufra.t_line2')::uuid;
end $$;
reset role;
-- the token works on this device only
select pg_temp.hdr('dev-another-tablet', current_setting('sufra.t_tok')) \g /dev/null
set role authenticated;
do $$ begin
  assert public.current_actor(current_setting('sufra.t_rid')::uuid) is null, 'token replayed from another device';
  begin update public.order_items set status = 'void', voided_by = current_setting('sufra.t_mgr')::uuid where id = current_setting('sufra.t_line2')::uuid; raise exception 'void from another device';
  exception when insufficient_privilege then if sqlerrm <> 'actor_required' then raise; end if; end;
end $$;
reset role;
-- a grant issued to the cashier is not a grant for whoever signs in next on the till
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tok')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; r jsonb; begin
  r := public.verify_any_pin(rid, '4100');   -- another cashier takes the till
  perform set_config('sufra.t_tok2', r ->> 'actor_token', false);
  assert public.current_actor(rid) is null, 'the previous person''s token ended when the next one signed in';
end $$;
reset role;
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tok2')) \g /dev/null
set role authenticated;
do $$ begin
  begin update public.order_items set status = 'void', voided_by = current_setting('sufra.t_mgr')::uuid where id = current_setting('sufra.t_line2')::uuid; raise exception 'used the previous cashier''s grant';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  perform public.actor_end(current_setting('sufra.t_rid')::uuid);
  assert public.current_actor(current_setting('sufra.t_rid')::uuid) is null, 'lock ends the token';
end $$;
reset role;

-- ─── 12. the approver is the acting person, not the account ───
select pg_temp.hdr('dev-shared-till', null) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; mgr uuid := current_setting('sufra.t_mgr')::uuid; chk uuid; r jsonb; begin
  select id into chk from public.checks where restaurant_id = rid and status = 'open' and discount_approved_by is null limit 1;
  begin update public.checks set discount_approved_by = mgr where id = chk; raise exception 'the manager''s account approved by itself';
  exception when insufficient_privilege then if sqlerrm <> 'step_up_required' then raise; end if; end;
  r := public.verify_staff_pin(rid, mgr, '3000');
  perform set_config('sufra.t_tokm', r ->> 'actor_token', false);
end $$;
reset role;
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tokm')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; mgr uuid := current_setting('sufra.t_mgr')::uuid; chk uuid; begin
  select id into chk from public.checks where restaurant_id = rid and status = 'open' and discount_approved_by is null limit 1;
  update public.checks set discount_approved_by = mgr where id = chk;
  update public.checks set discount_approved_by = null where id = chk;
  -- the manager acting himself voids a fired line without anyone's PIN
  update public.order_items set status = 'void', void_reason = 'burnt', voided_by = mgr where id = current_setting('sufra.t_line2')::uuid;
end $$;
reset role;

-- ─── 13. a password sign-in is the actor only while it is fresh ───
select pg_temp.hdr('dev-owner-laptop', null) \g /dev/null
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
select pg_temp.claims(jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 30)), 'session_id', 'aaaaaaaa-0000-4000-8000-000000000001')) \g /dev/null
set role authenticated;
do $$ declare r jsonb; begin
  r := public.actor_from_password(current_setting('sufra.t_rid')::uuid);
  assert r ->> 'role' = 'owner' and r ->> 'actor_token' is not null, 'fresh password gives the owner a token';
  assert (select session_id from public.actor_sessions order by id desc limit 1) = 'aaaaaaaa-0000-4000-8000-000000000001', 'token remembers the session';
end $$;
reset role;
select pg_temp.claims(jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 3600)))) \g /dev/null
set role authenticated;
do $$ begin
  begin perform public.actor_from_password(current_setting('sufra.t_rid')::uuid); raise exception 'stale password made an actor';
  exception when insufficient_privilege then if sqlerrm <> 'reauth_required' then raise; end if; end;
end $$;
reset role;
select pg_temp.claims(null) \g /dev/null

-- ─── 14. the owner's permission matrix (bo_docs 'matrix') overrides the built-in one on the server ───
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; begin
  assert not sufra_security.role_can(rid, 'cashier', 'orders.void'), 'built-in: cashier cannot void';
  assert sufra_security.role_can(rid, 'cashier', 'orders.discount'), 'built-in: cashier discounts';
  assert sufra_security.role_perms(rid, 'platform_admin') = '{}', 'platform roles have no restaurant powers';
end $$;
select pg_temp.hdr('dev-owner-laptop', null) \g /dev/null
set role authenticated;
insert into public.bo_docs (restaurant_id, kind, code, data)
select current_setting('sufra.t_rid')::uuid, 'matrix', 'roles', jsonb_build_object('matrix', jsonb_build_object(
  'owner', jsonb_build_array('menu.edit'),
  'cashier', jsonb_build_array('orders.edit', 'orders.void', 'payments.take', 'platform.admin', 'bogus.key', 42),
  'platform_admin', jsonb_build_array('orders.void')));
reset role;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; m jsonb; begin
  assert sufra_security.role_can(rid, 'cashier', 'orders.void'), 'override grants the cashier voids';
  assert not sufra_security.role_can(rid, 'cashier', 'orders.discount'), 'a role in the matrix gets exactly its keys';
  assert sufra_security.role_can(rid, 'waiter', 'orders.edit'), 'a role missing from the matrix keeps the built-in keys';
  assert sufra_security.role_can(rid, 'owner', 'orders.void') and sufra_security.role_can(rid, 'owner', 'payments.refund'), 'the owner keeps everything';
  assert not ('platform.admin' = any(sufra_security.role_perms(rid, 'cashier'))) and not ('bogus.key' = any(sufra_security.role_perms(rid, 'cashier'))), 'unknown / platform keys ignored';
  assert sufra_security.role_perms(rid, 'platform_admin') = '{}', 'the matrix cannot give platform roles restaurant powers';
  assert exists (select 1 from public.audit_chain where table_name = 'bo_docs' and summary ->> 'kind' = 'matrix'), 'matrix change chained';
end $$;
-- members read the sanitized matrix; only the owner may save it
select pg_temp.act('22222222-2222-4222-8222-222222222222') \g /dev/null
set role authenticated;
do $$ declare m jsonb := public.permission_matrix(current_setting('sufra.t_rid')::uuid); n int; begin
  assert m ? 'cashier' and not m ? 'platform_admin' and jsonb_array_length(m -> 'cashier') = 5, 'member reads the matrix (roles + strings only): ' || m::text;
  assert (select count(*) from public.bo_docs where kind = 'matrix') = 0, 'a cashier reads the bo_docs row';
  update public.bo_docs set data = '{}' where kind = 'matrix';
  get diagnostics n = row_count;
  assert n = 0, 'a cashier edited the matrix';
end $$;
reset role;
-- with the override, the cashier voids a fired line by herself
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.hdr('dev-shared-till', null) \g /dev/null
set role authenticated;
do $$ begin perform set_config('sufra.t_tok', public.verify_any_pin(current_setting('sufra.t_rid')::uuid, '4000') ->> 'actor_token', false); end $$;
reset role;
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tok')) \g /dev/null
set role authenticated;
do $$ declare line uuid := (select id from public.order_items where restaurant_id = current_setting('sufra.t_rid')::uuid and status in ('sent', 'preparing', 'ready') and fired_at is not null limit 1); begin
  if line is null then return; end if;
  update public.order_items set status = 'void', void_reason = 'matrix', voided_by = current_setting('sufra.t_cash')::uuid where id = line;
end $$;
reset role;
delete from public.bo_docs where kind = 'matrix';
do $$ begin assert not sufra_security.role_can(current_setting('sufra.t_rid')::uuid, 'cashier', 'orders.void'), 'no record: back to built-in'; end $$;

-- ─── 15. offline writes that could not be verified are flagged, never applied, and the owner decides ───
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; id1 bigint; id2 bigint; begin
  id1 := public.security_flag_unverified(rid, 'cash_movements', 'insert', '00000000-0000-4000-8000-00000000c001',
    jsonb_build_object('id', '00000000-0000-4000-8000-00000000c001', 'branch_id', (select branch_id from public.shifts where id = current_setting('sufra.t_shift')::uuid),
                       'shift_id', current_setting('sufra.t_shift'), 'kind', 'out', 'amount', 7000, 'reason', 'offline paid-out', 'restaurant_id', gen_random_uuid()),
    'actor_required', now() - interval '2 hours');
  id2 := public.security_flag_unverified(rid, 'order_items', 'update', current_setting('sufra.t_line')::uuid, '{"discount": 1}', 'step_up_required');
  perform set_config('sufra.t_u1', id1::text, false);
  perform set_config('sufra.t_u2', id2::text, false);
  assert not exists (select 1 from public.cash_movements where id = '00000000-0000-4000-8000-00000000c001'), 'flagging applies nothing';
  begin perform public.security_flag_unverified(rid, 'memberships', 'update', null, '{}', 'x'); raise exception 'flagged a people write';
  exception when invalid_parameter_value then null; end;
  begin perform public.security_unverified_list(rid); raise exception 'manager read the offline flags';
  exception when insufficient_privilege then null; end;
  begin perform public.security_resolve_unverified(rid, id1, true); raise exception 'manager approved an offline write';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
select pg_temp.hdr('dev-owner-laptop', null) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; l jsonb := public.security_unverified_list(current_setting('sufra.t_rid')::uuid); begin
  assert jsonb_array_length(l) = 2, 'owner sees both: ' || l::text;
  assert public.security_resolve_unverified(rid, current_setting('sufra.t_u1')::bigint, true) = 'approved', 'approve';
  assert (select restaurant_id from public.cash_movements where id = '00000000-0000-4000-8000-00000000c001') = rid, 'approved write applied, into this restaurant only';
  assert public.security_resolve_unverified(rid, current_setting('sufra.t_u2')::bigint, false) = 'rejected', 'reject';
  assert (select discount from public.order_items where id = current_setting('sufra.t_line')::uuid) <> 1, 'rejected write not applied';
  begin perform public.security_resolve_unverified(rid, current_setting('sufra.t_u2')::bigint, true); raise exception 'decided twice';
  exception when no_data_found then null; end;
end $$;
reset role;

-- ─── 16. sessions: list and remote sign-out (auth.sessions stand-in) ───
create table if not exists auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
  refreshed_at timestamp, user_agent text, ip inet, aal text, not_after timestamptz);
insert into auth.sessions (id, user_id, user_agent, ip, aal) values
  ('bbbbbbbb-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Till browser', '198.51.100.7', 'aal1'),
  ('bbbbbbbb-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'Phone', '198.51.100.8', 'aal1'),
  ('bbbbbbbb-0000-4000-8000-000000000003', (select user_id from public.memberships where email = 'manager@sufra.demo'), 'Manager phone', '198.51.100.9', 'aal1'),
  ('bbbbbbbb-0000-4000-8000-000000000004', '33333333-3333-4333-8333-333333333333', 'Other place', '203.0.113.1', 'aal1');
-- the cashier's own login on her phone, with a token bound to session 2
select pg_temp.act('22222222-2222-4222-8222-222222222222') \g /dev/null
select pg_temp.claims('{"session_id": "bbbbbbbb-0000-4000-8000-000000000002"}') \g /dev/null
select pg_temp.hdr('dev-cashier-phone', null) \g /dev/null
set role authenticated;
do $$ declare r jsonb; begin
  perform public.security_device_register(current_setting('sufra.t_rid')::uuid, 'Sara phone');
  r := public.verify_staff_pin(current_setting('sufra.t_rid')::uuid, current_setting('sufra.t_cash')::uuid, '4000');
  perform set_config('sufra.t_tokp', r ->> 'actor_token', false);
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
select pg_temp.claims(null) \g /dev/null
select pg_temp.hdr('dev-owner-laptop', null) \g /dev/null
set role authenticated;
do $$ declare rid uuid := current_setting('sufra.t_rid')::uuid; l jsonb; x jsonb; begin
  l := public.security_sessions(rid);
  assert jsonb_array_length(l) = 3, 'sessions of this restaurant''s logins only: ' || jsonb_array_length(l);
  select e into x from jsonb_array_elements(l) e where e ->> 'id' = 'bbbbbbbb-0000-4000-8000-000000000002';
  assert x -> 'devices' -> 0 ->> 'deviceId' = 'dev-cashier-phone' and (x ->> 'actors')::int = 1, 'session shows its device and live token: ' || x::text;
  assert (select (e ->> 'shared')::boolean from jsonb_array_elements(l) e where e ->> 'id' = 'bbbbbbbb-0000-4000-8000-000000000003'), 'the manager''s login is shared with another place';
  -- sign out one session: the refresh session goes, its token stops at once
  assert (public.security_revoke_session(rid, 'bbbbbbbb-0000-4000-8000-000000000002') ->> 'signedOut')::boolean, 'session signed out';
  -- a shared login is not signed out from here (it would reach into the other restaurant)
  begin perform public.security_revoke_session(rid, 'bbbbbbbb-0000-4000-8000-000000000003'); raise exception 'signed out a shared login';
  exception when insufficient_privilege then if sqlerrm <> 'account_shared' then raise; end if; end;
  x := public.security_revoke_member_sessions(rid, current_setting('sufra.t_mgr')::uuid);
  assert (x ->> 'shared')::boolean and (x ->> 'sessions')::int = 0, 'shared: only this place''s tokens end: ' || x::text;
  -- a foreign session is not found
  begin perform public.security_revoke_session(rid, 'bbbbbbbb-0000-4000-8000-000000000004'); raise exception 'signed out a foreign session';
  exception when no_data_found then null; end;
  -- a person: all her sessions
  x := public.security_revoke_member_sessions(rid, current_setting('sufra.t_cash')::uuid);
  assert (x ->> 'sessions')::int = 1, 'member signed out everywhere: ' || x::text;
  -- a device: tokens end and it is blocked
  x := public.security_revoke_device(rid, 'dev-shared-till', true);
  assert (x ->> 'blocked')::boolean and (select status from public.security_devices where device_id = 'dev-shared-till') = 'blocked', 'device blocked';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from auth.sessions where user_id = '22222222-2222-4222-8222-222222222222'), 'auth sessions of the cashier deleted';
  assert exists (select 1 from auth.sessions where id = 'bbbbbbbb-0000-4000-8000-000000000003'), 'the shared manager login keeps its session';
  assert exists (select 1 from auth.sessions where id = 'bbbbbbbb-0000-4000-8000-000000000004'), 'the foreign session is untouched';
  assert not exists (select 1 from public.actor_sessions where device_id = 'dev-shared-till' and revoked_at is null), 'device tokens ended';
  assert not exists (select 1 from public.actor_sessions where membership_id = current_setting('sufra.t_mgr')::uuid and revoked_at is null), 'the manager''s tokens here ended';
end $$;
-- the revoked phone: its token is dead and the app is told to sign out
select pg_temp.act('22222222-2222-4222-8222-222222222222') \g /dev/null
select pg_temp.claims('{"session_id": "bbbbbbbb-0000-4000-8000-000000000002"}') \g /dev/null
select pg_temp.hdr('dev-cashier-phone', current_setting('sufra.t_tokp')) \g /dev/null
set role authenticated;
do $$ declare st jsonb := public.security_device_status(current_setting('sufra.t_rid')::uuid); begin
  assert (st ->> 'sessionRevoked')::boolean and st ->> 'actor' is null, 'revoked session: ' || st::text;
end $$;
reset role;
select pg_temp.claims(null) \g /dev/null
-- a manager may not list or end sessions
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ begin
  begin perform public.security_sessions(current_setting('sufra.t_rid')::uuid); raise exception 'manager listed sessions';
  exception when insufficient_privilege then null; end;
  begin perform public.security_revoke_device(current_setting('sufra.t_rid')::uuid, 'dev-owner-laptop'); raise exception 'manager revoked a device';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.actor_sessions) = 0, 'manager reads actor sessions';
end $$;
reset role;
update public.security_devices set status = 'active' where device_id = 'dev-shared-till';

-- ─── 17. never-sent bill deletes (0115, tightened in 0170) ───
insert into auth.users (id, email) values ('44444444-4444-4444-8444-444444444444', 'kitchen-sec@test');
insert into public.memberships (restaurant_id, user_id, name, role) values (current_setting('sufra.t_rid')::uuid, '44444444-4444-4444-8444-444444444444', 'Kitchen sec', 'kitchen');
create or replace function pg_temp.bill(n int, fired boolean, paid bigint) returns uuid language plpgsql as $$
declare rid uuid := current_setting('sufra.t_rid')::uuid; bid uuid := (select id from public.branches where restaurant_id = rid order by is_default desc limit 1);
  c uuid; o uuid; begin
  insert into public.checks (restaurant_id, branch_id, status, paid) values (rid, bid, 'open', paid) returning id into c;
  insert into public.orders (restaurant_id, branch_id, number, mode, source, status, check_id) values (rid, bid, 9000 + n, 'takeaway', 'pos', 'open', c) returning id into o;
  insert into public.order_items (restaurant_id, order_id, item_id, name, qty, unit_price, status, fired_at)
  select rid, o, m.id, m.name, 1, m.price, 'new', case when fired then now() end from public.menu_items m where m.restaurant_id = rid order by m.id limit 1;
  return o;
end $$;
select set_config('sufra.t_o1', pg_temp.bill(1, false, 0)::text, false) \g /dev/null
select set_config('sufra.t_o2', pg_temp.bill(2, true, 0)::text, false) \g /dev/null
select set_config('sufra.t_o3', pg_temp.bill(3, false, 5000)::text, false) \g /dev/null
select pg_temp.act('44444444-4444-4444-8444-444444444444') \g /dev/null
select pg_temp.hdr('dev-kitchen', null) \g /dev/null
set role authenticated;
do $$ declare n int; begin
  delete from public.orders where id = current_setting('sufra.t_o1')::uuid;
  get diagnostics n = row_count;
  assert n = 0, 'kitchen deleted a bill';
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
select pg_temp.hdr('dev-shared-till', null) \g /dev/null
set role authenticated;
do $$ declare n int; c uuid; begin
  delete from public.orders where id = current_setting('sufra.t_o2')::uuid;
  get diagnostics n = row_count;
  assert n = 0, 'deleted a bill with a line that was fired';
  delete from public.orders where id = current_setting('sufra.t_o3')::uuid;
  get diagnostics n = row_count;
  assert n = 0, 'deleted a bill that was paid';
  select check_id into c from public.orders where id = current_setting('sufra.t_o1')::uuid;
  delete from public.orders where id = current_setting('sufra.t_o1')::uuid;
  get diagnostics n = row_count;
  assert n = 1, 'a never-sent, unpaid bill is deleted';
  delete from public.checks where id = c;
  get diagnostics n = row_count;
  assert n = 1, 'and its empty check';
  perform set_config('sufra.t_c1', c::text, false);
  -- the manager acting himself (actor token) may still delete a sent bill
  perform set_config('sufra.t_tokm', public.verify_staff_pin(current_setting('sufra.t_rid')::uuid, current_setting('sufra.t_mgr')::uuid, '3000') ->> 'actor_token', false);
end $$;
reset role;
select pg_temp.hdr('dev-shared-till', current_setting('sufra.t_tokm')) \g /dev/null
set role authenticated;
do $$ declare n int; begin
  delete from public.orders where id = current_setting('sufra.t_o2')::uuid;
  get diagnostics n = row_count;
  assert n = 1, 'the acting manager deletes a sent bill';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.audit_chain where table_name = 'orders' and op = 'D' and row_id = current_setting('sufra.t_o1')), 'order delete chained';
  assert exists (select 1 from public.audit_chain where table_name = 'checks' and op = 'D' and row_id = current_setting('sufra.t_c1')), 'check delete chained';
end $$;
-- another tenant's owner deletes nothing of ours
select pg_temp.act('33333333-3333-4333-8333-333333333333') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  delete from public.orders where id = current_setting('sufra.t_o3')::uuid;
  get diagnostics n = row_count;
  assert n = 0, 'foreign owner deleted our bill';
end $$;
reset role;

-- ─── 18. global rate limiter (service role only) ───
select pg_temp.act(null) \g /dev/null
set role service_role;
do $$ declare r jsonb; i int; begin
  for i in 1..3 loop r := public.rate_hit('test:k1', 3, 60); assert (r ->> 'ok')::boolean, 'within the limit'; end loop;
  r := public.rate_hit('test:k1', 3, 60);
  assert not (r ->> 'ok')::boolean and (r ->> 'retry_after')::int between 1 and 60, 'over the limit: ' || r::text;
  assert (public.rate_hit('test:k2', 3, 60) ->> 'ok')::boolean, 'keys are separate';
end $$;
reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.rate_hit(text,int,int)', 'execute') and not has_function_privilege('authenticated', 'public.rate_hit(text,int,int)', 'execute'), 'rate_hit is server-only';
  assert not has_table_privilege('authenticated', 'sufra_security.rate_buckets', 'select'), 'buckets are private';
end $$;

select 'SECURITY_TESTS_PASSED';
