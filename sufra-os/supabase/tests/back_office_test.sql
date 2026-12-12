-- Back office (migration 0133): RLS, the blind count and the period lock. Run after rls_test.sql by run.sh.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

-- ─── anon sees nothing and cannot count ───
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform 1 from public.bo_drawer_sessions limit 1; raise exception 'anon read drawers!';
  exception when insufficient_privilege then null; end;
  begin perform public.bo_submit_count('00000000-0000-4000-8000-000000000000', '{}'); raise exception 'anon can count!';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ─── manager: opens a drawer, moves cash, blind count ───
select pg_temp.act((select user_id from public.memberships where email = 'manager@sufra.demo')) \g /dev/null
set role authenticated;
do $$
declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
        bid uuid := (select id from public.branches where restaurant_id = rid order by created_at limit 1);
        me uuid := (select id from public.memberships where restaurant_id = rid and email = 'manager@sufra.demo');
        sid uuid; r jsonb;
begin
  -- the expected cash cannot be planted at opening
  begin insert into public.bo_drawer_sessions (restaurant_id, branch_id, device_id, member_id, float_amount, expected) values (rid, bid, 'pos-x', me, 100000, 1);
    raise exception 'expected planted!';
  exception when insufficient_privilege or check_violation then null; end;
  insert into public.bo_drawer_sessions (restaurant_id, branch_id, device_id, member_id, float_amount) values (rid, bid, 'pos-test', me, 100000) returning id into sid;
  insert into public.bo_cash_moves (restaurant_id, session_id, kind, amount, member_id) values (rid, sid, 'sale', 500000, me);
  insert into public.bo_cash_moves (restaurant_id, session_id, kind, amount, member_id, reason) values (rid, sid, 'pay_out', 15000, me, 'supplier');
  insert into public.bo_cash_moves (restaurant_id, session_id, kind, amount, member_id) values (rid, sid, 'drop', 300000, me);
  begin insert into public.bo_cash_moves (restaurant_id, session_id, kind, amount, member_id) values (rid, sid, 'pay_out', 100, me);
    raise exception 'pay-out without a reason!';
  exception when check_violation then null; end;
  -- one open drawer per device
  begin insert into public.bo_drawer_sessions (restaurant_id, branch_id, device_id, member_id) values (rid, bid, 'pos-test', me);
    raise exception 'two open drawers on one device!';
  exception when unique_violation then null; end;
  -- the count columns are not writable directly
  begin update public.bo_drawer_sessions set expected = 0 where id = sid; raise exception 'expected writable!';
  exception when insufficient_privilege then null; end;
  r := public.bo_submit_count(sid, '{"20000": 14, "5000": 1, "100": 5}');
  assert (r->>'expected')::bigint = 285000, 'expected = 1000 + 5000 − 150 − 3000 EGP';
  assert (r->>'counted')::bigint = 285500, 'counted';
  assert (r->>'diff')::bigint = 500, 'over 5 EGP';
  assert (select state from public.bo_drawer_sessions where id = sid) = 'counted', 'counted state';
  begin perform public.bo_submit_count(sid, '{}'); raise exception 'counted twice!';
  exception when raise_exception then if sqlerrm <> 'already_counted' then raise; end if; end;
  -- settings: management writes
  insert into public.bo_settings (restaurant_id, key, scope, scope_id, value) values (rid, 'cash.tolerance', 'branch', bid::text, '1000');
end $$;
reset role;

-- ─── accountant: reads settings but cannot write them; locks a month but cannot unlock it ───
select pg_temp.act((select user_id from public.memberships where email = 'accountant@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); n int; begin
  assert (select count(*) from public.bo_settings where restaurant_id = rid) >= 1, 'accountant reads settings';
  insert into public.bo_settings (restaurant_id, key, scope, scope_id, value) values (rid, 'fin.vatRate', 'org', rid::text, '14');
  raise exception 'accountant wrote a setting!';
exception when insufficient_privilege then null;
end $$;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  insert into public.bo_periods (restaurant_id, month, state) values (rid, '2026-11', 'locked');
  begin update public.bo_periods set state = 'soft_closed' where restaurant_id = rid and month = '2026-11';
    raise exception 'accountant unlocked!';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.bo_drawer_sessions where device_id = 'pos-test') = 1, 'accountant sees branch drawers';
end $$;
reset role;

-- ─── owner unlocks ───
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  update public.bo_periods set state = 'soft_closed' where restaurant_id = rid and month = '2026-11';
  assert (select state from public.bo_periods where restaurant_id = rid and month = '2026-11') = 'soft_closed', 'owner unlocked';
end $$;
reset role;

-- ─── bo_docs: the back-office documents, per kind ───
-- a chef and a cashier on the demo restaurant (staff who sign in, for this test only)
insert into auth.users (id, email) values ('b0b0b0b0-0000-4000-8000-0000000000c1', 'chef@bo.test'), ('b0b0b0b0-0000-4000-8000-0000000000c2', 'cashier@bo.test');
insert into public.memberships (restaurant_id, user_id, name, role)
  select id, 'b0b0b0b0-0000-4000-8000-0000000000c1'::uuid, 'Chef', 'chef'::public.app_role from public.restaurants where slug = 'sufra-zamalek'
  union all select id, 'b0b0b0b0-0000-4000-8000-0000000000c2'::uuid, 'Cashier', 'cashier'::public.app_role from public.restaurants where slug = 'sufra-zamalek';

-- the accountant writes a journal (stamped created_at / updated_at), the owner saves the permission matrix
select pg_temp.act((select user_id from public.memberships where email = 'accountant@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  insert into public.bo_docs (restaurant_id, kind, code, status, date, amount, data) values (rid, 'journal', 'je-test-1', 'posted', current_date, 10000, '{"memo":"test"}');
  assert (select created_at is not null and updated_at is not null from public.bo_docs where restaurant_id = rid and code = 'je-test-1'), 'journal stamped';
  begin insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'matrix', 'roles', '{}'); raise exception 'accountant saved the matrix!';
  exception when insufficient_privilege then null; end;
  begin insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'journal', 'je-test-1', '{}'); raise exception 'duplicate code!';
  exception when unique_violation then null; end;
end $$;
reset role;
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo')) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'matrix', 'roles', '{"matrix":{"accountant":["accounting.view"]}}');
  insert into public.bo_settings (restaurant_id, key, scope, scope_id, value) values (rid, 'fin.vatRate', 'org', rid::text, '14');
  assert (select created_at is not null from public.bo_settings where restaurant_id = rid and key = 'fin.vatRate'), 'setting stamped';
end $$;
reset role;

-- the chef: writes stores documents, never the books; cannot read the journal or the matrix
select pg_temp.act('b0b0b0b0-0000-4000-8000-0000000000c1') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'item', 'it-test', '{"name":{"ar":"صنف"}}');
  assert (select count(*) from public.bo_docs where restaurant_id = rid and kind = 'item' and code = 'it-test') = 1, 'chef reads items';
  assert (select count(*) from public.bo_docs where restaurant_id = rid and kind in ('journal', 'matrix')) = 0, 'chef sees no books, no matrix';
  begin insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'journal', 'je-chef', '{}'); raise exception 'chef wrote a journal!';
  exception when insufficient_privilege then null; end;
  begin insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'template', 'tp-chef', '{}'); raise exception 'chef wrote a template!';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- the cashier: reads the stores and printing documents, writes nothing
select pg_temp.act('b0b0b0b0-0000-4000-8000-0000000000c2') \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  assert (select count(*) from public.bo_docs where restaurant_id = rid and kind = 'item') >= 1, 'cashier reads items';
  assert (select count(*) from public.bo_docs where restaurant_id = rid and kind = 'journal') = 0, 'cashier sees no journal';
  begin insert into public.bo_docs (restaurant_id, kind, code, data) values (rid, 'item', 'it-cashier', '{}'); raise exception 'cashier wrote an item!';
  exception when insufficient_privilege then null; end;
  begin update public.bo_docs set data = '{}' where restaurant_id = rid and code = 'it-test';
    if found then raise exception 'cashier edited an item!'; end if;
  end;
end $$;
reset role;

-- anon: nothing at all
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform 1 from public.bo_docs limit 1; raise exception 'anon read bo_docs!';
  exception when insufficient_privilege then null; end;
  begin perform public.bo_docs_can(gen_random_uuid(), null, 'item', false); raise exception 'anon ran bo_docs_can!';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo back_office_test ok
