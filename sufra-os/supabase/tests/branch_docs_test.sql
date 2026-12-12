-- Checks for 0114_branch_docs.sql (الفروع والصالة): org / branch scoping, HQ-only org rows, floor staff hall rows,
-- management-only figures, the policy acknowledgement function, anon locked out. Run by tests/branch_docs_run.sh.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into auth.users (id, email) values
  ('cccccccc-0000-4000-8000-0000000000a1', 'owner@br.test'), ('cccccccc-0000-4000-8000-0000000000a2', 'mgr-a@br.test'),
  ('cccccccc-0000-4000-8000-0000000000a3', 'waiter-a@br.test'), ('cccccccc-0000-4000-8000-0000000000a4', 'outsider@br.test');
insert into restaurants (id, slug, name, phone) values
  ('cccccccc-0000-4000-8000-000000000001', 'br-test', '{"ar":"تجربة","en":"Test"}', '0222222222'),
  ('cccccccc-0000-4000-8000-000000000009', 'br-other', '{"ar":"تاني","en":"Other"}', '0222222223');
insert into branches (id, restaurant_id, name, slug, is_default) values
  ('cccccccc-0000-4000-8000-00000000000a', 'cccccccc-0000-4000-8000-000000000001', '{"ar":"أ","en":"A"}', 'a', true),
  ('cccccccc-0000-4000-8000-00000000000b', 'cccccccc-0000-4000-8000-000000000001', '{"ar":"ب","en":"B"}', 'b', false);
insert into memberships (id, restaurant_id, user_id, name, role, branch_ids) values
  ('cccccccc-0000-4000-8000-0000000000b1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a1', 'Owner', 'owner', '{}'),
  ('cccccccc-0000-4000-8000-0000000000b2', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a2', 'Mgr A', 'manager', '{cccccccc-0000-4000-8000-00000000000a}'),
  ('cccccccc-0000-4000-8000-0000000000b3', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a3', 'Waiter A', 'waiter', '{cccccccc-0000-4000-8000-00000000000a}'),
  ('cccccccc-0000-4000-8000-0000000000b4', 'cccccccc-0000-4000-8000-000000000009', 'cccccccc-0000-4000-8000-0000000000a4', 'Outsider', 'owner', '{}');

-- ─── the owner writes org rows and both branches' rows ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into public.branch_docs (restaurant_id, kind, code, data) values
  ('cccccccc-0000-4000-8000-000000000001', 'settings', 'settings', '{}'),
  ('cccccccc-0000-4000-8000-000000000001', 'rules', 'rules:org', '{"scope":"org","values":{"discount.maxBp":1000},"locked":["discount.maxBp"]}'),
  ('cccccccc-0000-4000-8000-000000000001', 'policy', 'POL-0001', '{"title":"t","branchIds":[],"acks":{}}');
insert into public.branch_docs (restaurant_id, kind, branch_id, code, data) values
  ('cccccccc-0000-4000-8000-000000000001', 'profile', 'cccccccc-0000-4000-8000-00000000000a', 'profile:a', '{}'),
  ('cccccccc-0000-4000-8000-000000000001', 'profile', 'cccccccc-0000-4000-8000-00000000000b', 'profile:b', '{}'),
  ('cccccccc-0000-4000-8000-000000000001', 'day-stat', 'cccccccc-0000-4000-8000-00000000000a', 'stat:a', '{}'),
  ('cccccccc-0000-4000-8000-000000000001', 'transfer', 'cccccccc-0000-4000-8000-00000000000b', 'TR-0001', '{"fromBranchId":"cccccccc-0000-4000-8000-00000000000a"}');
do $$ declare ok boolean := false; begin
  begin insert into public.branch_docs (restaurant_id, kind, code) values ('cccccccc-0000-4000-8000-000000000001', 'settings', 'again'); exception when unique_violation then ok := true; end;
  if not ok then raise exception 'two settings rows in one restaurant'; end if;
  ok := false;
  begin insert into public.branch_docs (restaurant_id, kind, code) values ('cccccccc-0000-4000-8000-000000000001', 'nonsense', 'x'); exception when check_violation then ok := true; end;
  if not ok then raise exception 'unknown kind accepted'; end if;
end $$;
reset role;

-- ─── manager of branch A: sees A + org + the transfer sent from A, never B's profile; cannot touch org rows ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare ok boolean; begin
  if (select count(*) from public.branch_docs where kind = 'profile') <> 1 then raise exception 'manager A sees another branch profile'; end if;
  if (select count(*) from public.branch_docs where kind = 'transfer') <> 1 then raise exception 'manager A cannot see the transfer sent from A'; end if;
  if (select count(*) from public.branch_docs where kind = 'day-stat') <> 1 then raise exception 'manager cannot read figures of own branch'; end if;
  if (select count(*) from public.branch_docs where kind in ('settings', 'rules', 'policy')) <> 3 then raise exception 'manager cannot read org rows'; end if;
  update public.branch_docs set data = '{"scope":"org","values":{"discount.maxBp":9000}}' where kind = 'rules';
  if (select data -> 'values' ->> 'discount.maxBp' from public.branch_docs where kind = 'rules') <> '1000' then raise exception 'manager unlocked an HQ rule'; end if;
  ok := false;
  begin insert into public.branch_docs (restaurant_id, kind, code) values ('cccccccc-0000-4000-8000-000000000001', 'policy', 'POL-x'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'manager pushed an org policy'; end if;
  ok := false;
  begin insert into public.branch_docs (restaurant_id, kind, branch_id, code) values ('cccccccc-0000-4000-8000-000000000001', 'rules', 'cccccccc-0000-4000-8000-00000000000b', 'rules:b'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'manager A wrote rules of branch B'; end if;
  insert into public.branch_docs (restaurant_id, kind, branch_id, code) values ('cccccccc-0000-4000-8000-000000000001', 'rules', 'cccccccc-0000-4000-8000-00000000000a', 'rules:a');
  update public.branch_docs set status = 'approved' where kind = 'transfer';
  if (select status from public.branch_docs where kind = 'transfer') <> 'approved' then raise exception 'sending manager cannot approve the transfer'; end if;
  -- the policy acknowledgement goes through the function, for A only
  perform public.branch_policy_ack((select id from public.branch_docs where kind = 'policy'), 'cccccccc-0000-4000-8000-00000000000a');
  if not ((select data -> 'acks' from public.branch_docs where kind = 'policy') ? 'cccccccc-0000-4000-8000-00000000000a') then raise exception 'ack not stored'; end if;
  ok := false;
  begin perform public.branch_policy_ack((select id from public.branch_docs where kind = 'policy'), 'cccccccc-0000-4000-8000-00000000000b'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'manager A acknowledged for branch B'; end if;
end $$;
reset role;

-- ─── waiter of A: hall rows of A only; no figures, no rules ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean; begin
  if (select count(*) from public.branch_docs where kind = 'day-stat') <> 0 then raise exception 'waiter reads branch figures'; end if;
  insert into public.branch_docs (restaurant_id, kind, branch_id, code, status, data) values ('cccccccc-0000-4000-8000-000000000001', 'waitlist', 'cccccccc-0000-4000-8000-00000000000a', 'wl:1', 'waiting', '{"name":"Dina","party":3}');
  update public.branch_docs set status = 'notified' where kind = 'waitlist';
  if (select status from public.branch_docs where kind = 'waitlist') <> 'notified' then raise exception 'waiter cannot move a waitlist entry'; end if;
  ok := false;
  begin insert into public.branch_docs (restaurant_id, kind, branch_id, code) values ('cccccccc-0000-4000-8000-000000000001', 'waitlist', 'cccccccc-0000-4000-8000-00000000000b', 'wl:2'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'waiter A wrote the waitlist of branch B'; end if;
  ok := false;
  begin insert into public.branch_docs (restaurant_id, kind, branch_id, code) values ('cccccccc-0000-4000-8000-000000000001', 'rules', 'cccccccc-0000-4000-8000-00000000000a', 'rules:w'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'waiter wrote branch rules'; end if;
  delete from public.branch_docs where kind = 'waitlist';
  if not exists (select 1 from public.branch_docs where kind = 'waitlist') then raise exception 'waiter deleted a row'; end if;
  ok := false;
  begin perform public.branch_policy_ack((select id from public.branch_docs where kind = 'policy'), 'cccccccc-0000-4000-8000-00000000000a'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'waiter acknowledged a policy'; end if;
end $$;
reset role;

-- ─── 0116: with «تعديل الفرع محتاج موافقة» on, a manager's branch rule is only a request; HQ applies it ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
update public.branch_docs set data = '{"rules":{"overrideNeedsApproval":true}}' where kind = 'settings';
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin update public.branch_docs set data = '{"scope":"branch","values":{"discount.maxBp":500}}' where code = 'rules:a'; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'manager changed a live branch rule without approval'; end if;
  insert into public.branch_docs (restaurant_id, kind, branch_id, code, status, data) values
    ('cccccccc-0000-4000-8000-000000000001', 'rules', 'cccccccc-0000-4000-8000-00000000000a', 'rules:a:pending', 'pending', '{"scope":"branch","values":{"discount.maxBp":500}}');
  ok := false;
  begin update public.branch_docs set status = 'active' where code = 'rules:a:pending'; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'manager approved his own request'; end if;
  update public.branch_docs set status = 'cancelled' where code = 'rules:a:pending';
  update public.branch_docs set status = 'pending' where code = 'rules:a:pending';
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
update public.branch_docs set data = '{"scope":"branch","values":{"discount.maxBp":500}}' where code = 'rules:a';
update public.branch_docs set status = 'approved' where code = 'rules:a:pending';
do $$ begin
  if (select data -> 'values' ->> 'discount.maxBp' from public.branch_docs where code = 'rules:a') <> '500' then raise exception 'HQ could not apply the request'; end if;
end $$;
update public.branch_docs set data = '{}' where kind = 'settings';
reset role;

-- ─── 0119: budget spend from Market orders: any member of the order's branch, amount from the order, once per order ───
insert into public.market_suppliers (id) values ('cccccccc-0000-4000-8000-0000000000f1');
insert into public.market_orders (id, restaurant_id, supplier_id, branch_id, totals) values
  ('cccccccc-0000-4000-8000-0000000000e1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-00000000000a', '{"total":150000000}'),
  ('cccccccc-0000-4000-8000-0000000000e2', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-00000000000b', '{"total":5}');
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; r jsonb; begin
  r := public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e1', false, 'produce');
  if r ->> 'status' <> 'spent' or (r ->> 'amount')::bigint <> 150000000 then raise exception 'spend not recorded from the order: %', r; end if;
  perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e1');
  begin perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e2'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'waiter of A recorded a spend on a branch B order'; end if;
  ok := false;
  begin perform public.branch_budget_spend('expense', 'cccccccc-0000-4000-8000-0000000000e1'); exception when invalid_parameter_value then ok := true; end;
  if not ok then raise exception 'unknown spend source accepted'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.branch_docs where kind = 'budget' and code like 'spend:%') <> 1 then raise exception 'spend recorded twice'; end if;
  if (select data ->> 'category' from public.branch_docs where code like 'spend:%') <> 'produce' then raise exception 'spend category lost'; end if;
end $$;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare r jsonb; begin
  r := public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e1', true);
  if r ->> 'status' <> 'reversed' then raise exception 'cancel did not reverse the spend'; end if;
  r := public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e1');
  if r ->> 'status' <> 'reversed' then raise exception 'a reversed spend counted again'; end if;
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e1'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'another restaurant recorded a spend'; end if;
end $$;
reset role;

-- ─── 0122: the order's supplier reverses its own rejected / cancelled order (only that); amount adjustments ───
insert into auth.users (id, email) values ('cccccccc-0000-4000-8000-0000000000a5', 'sup1@br.test'), ('cccccccc-0000-4000-8000-0000000000a6', 'sup2@br.test');
insert into public.market_suppliers (id) values ('cccccccc-0000-4000-8000-0000000000f2');
insert into public.market_supplier_users (supplier_id, user_id, email, role) values
  ('cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-0000000000a5', 'sup1@br.test', 'sales'),
  ('cccccccc-0000-4000-8000-0000000000f2', 'cccccccc-0000-4000-8000-0000000000a6', 'sup2@br.test', 'owner');
insert into public.market_orders (id, restaurant_id, supplier_id, branch_id, status, totals) values
  ('cccccccc-0000-4000-8000-0000000000e3', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-00000000000a', 'placed', '{"total":1000}'),
  ('cccccccc-0000-4000-8000-0000000000e4', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-00000000000a', 'placed', '{"total":2000}'),
  ('cccccccc-0000-4000-8000-0000000000e5', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-00000000000a', 'delivered', '{"total":3000}');
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ begin
  perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e3');
  perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e4');
  perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e5');
end $$;
reset role;
update public.market_orders set status = 'rejected' where id = 'cccccccc-0000-4000-8000-0000000000e4';
-- the other supplier: not its order
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a6') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e4', true); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'a supplier reversed another supplier''s order'; end if;
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a5') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; r jsonb; begin
  begin perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e3', true); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'the supplier reversed an order that is still live'; end if;
  ok := false;
  begin perform public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e4', false); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'the supplier recorded a spend'; end if;
  ok := false;
  begin perform public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e5', 'x', -1); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'the supplier adjusted a spend'; end if;
  r := public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e4', true);
  if r ->> 'status' <> 'reversed' then raise exception 'the supplier could not reverse its rejected order: %', r; end if;
  r := public.branch_budget_spend('market_order', 'cccccccc-0000-4000-8000-0000000000e4', true);
  if r ->> 'status' <> 'reversed' then raise exception 'a second supplier reversal changed the row'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.audit_log where action = 'branches.budget.spend.reverse' and actor_id is null and data ->> 'by' = 'supplier'
        and data ->> 'source' = 'cccccccc-0000-4000-8000-0000000000e4') <> 1 then raise exception 'supplier reversal not audited once'; end if;
  if (select status from public.branch_docs where code = 'spend:market_order:cccccccc-0000-4000-8000-0000000000e3') <> 'spent' then raise exception 'live order lost its spend'; end if;
end $$;
-- adjustments: a member of the branch, negative only, once per id, never below zero, reversed rows untouched
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; r jsonb; begin
  r := public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e5', 'dispute:1', -1200);
  if (r ->> 'amount')::bigint <> 1800 or (r -> 'data' ->> 'amount')::bigint <> 1800 then raise exception 'adjustment not applied: %', r; end if;
  r := public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e5', 'dispute:1', -1200);
  if (r ->> 'amount')::bigint <> 1800 then raise exception 'adjustment applied twice'; end if;
  r := public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e5', 'dispute:2', -99999);
  if (r ->> 'amount')::bigint <> 0 or (r -> 'data' -> 'adjustments' ->> 'dispute:2')::bigint <> -1800 then raise exception 'adjustment went below zero: %', r; end if;
  begin perform public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e3', 'up', 10); exception when invalid_parameter_value then ok := true; end;
  if not ok then raise exception 'a positive adjustment was accepted'; end if;
  r := public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e4', 'dispute:3', -100);
  if r ->> 'status' <> 'reversed' or (r ->> 'amount')::bigint <> 2000 then raise exception 'a reversed spend was adjusted: %', r; end if;
  ok := false;
  begin perform public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e2', 'dispute:4', -1); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'waiter of A adjusted a branch B spend'; end if;
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.branch_budget_spend_adjust('market_order', 'cccccccc-0000-4000-8000-0000000000e5', 'dispute:5', -1); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'another restaurant adjusted a spend'; end if;
end $$;
reset role;

-- ─── another restaurant sees nothing ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ begin
  if (select count(*) from public.branch_docs) <> 0 then raise exception 'cross-tenant read'; end if;
end $$;
reset role;

-- ─── anon has nothing, not even the function ───
set role anon;
do $$ declare ok boolean := false; begin
  begin perform count(*) from public.branch_docs; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon can read branch_docs'; end if;
  ok := false;
  begin perform public.branch_policy_ack(gen_random_uuid(), gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon can call branch_policy_ack'; end if;
  ok := false;
  begin perform public.branch_budget_spend('market_order', gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon can call branch_budget_spend'; end if;
  ok := false;
  begin perform public.branch_budget_spend_adjust('market_order', gen_random_uuid(), 'x', -1); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon can call branch_budget_spend_adjust'; end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('branch_policy_ack', 'branch_budget_spend', 'branch_budget_spend_adjust', 'branch_rules_guard') and not coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=""%') then
    raise exception 'a branch_docs function has no empty search_path';
  end if;
end $$;
\echo BRANCH_DOCS_DB_TESTS_PASSED
