-- Security checks for migrations 0120_security_core.sql + 0121_audit_chain.sql (run by supabase/tests/security.sh on a
-- throwaway local Postgres with the Supabase stand-ins + seed). Every block proves one control is enforced by the
-- database itself, not by the UI. Rows: docs/security-audit.md · docs/spec/security.md.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;
create or replace function pg_temp.dev(d text) returns void language sql as $$
  select set_config('request.headers', case when d is null then '' else jsonb_build_object('x-sufra-device', d, 'x-real-ip', '198.51.100.7')::text end, false) $$;
create or replace function pg_temp.aal(a text) returns void language sql as $$
  select set_config('request.jwt.claims', case when a is null then '' else jsonb_build_object('aal', a)::text end, false) $$;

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
-- the manager answers from his own account (remote approval): accepted, and the requester gets the grant
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  mgr uuid := (select id from public.memberships where restaurant_id = rid and role = 'manager');
  req uuid := (select id from public.staff_requests where restaurant_id = rid and kind = 'approval' and status = 'pending' order by created_at desc limit 1); begin
  update public.staff_requests set status = 'approved', data = data || jsonb_build_object('approvedBy', jsonb_build_object('id', mgr, 'name', 'm', 'role', 'manager')) where id = req;
  assert (select status from public.staff_requests where id = req) = 'approved', 'remote approval by the manager';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.step_up_grants where for_uid = '22222222-2222-4222-8222-222222222222' and via = 'remote') = 1, 'requester got the grant';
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

select 'SECURITY_TESTS_PASSED';
