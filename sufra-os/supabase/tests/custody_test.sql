-- 0108_cc_docs checks on plain Postgres (after stubs + all migrations; self-contained fixture, no seed needed):
--   su postgres -c "bash supabase/tests/custody_run.sh"
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into auth.users (id, email) values
  ('cccccccc-0000-4000-8000-0000000000a1', 'acc@custody.test'), ('cccccccc-0000-4000-8000-0000000000a2', 'cashier@custody.test'),
  ('cccccccc-0000-4000-8000-0000000000a3', 'waiter@custody.test'), ('cccccccc-0000-4000-8000-0000000000a4', 'outsider@custody.test');
insert into restaurants (id, slug, name, phone) values
  ('cccccccc-0000-4000-8000-000000000001', 'custody-test', '{"ar":"تجربة","en":"Test"}', '0222222222'),
  ('cccccccc-0000-4000-8000-000000000009', 'other-test', '{"ar":"تاني","en":"Other"}', '0222222223');
insert into memberships (id, restaurant_id, user_id, name, role) values
  ('cccccccc-0000-4000-8000-0000000000b1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a1', 'Accountant', 'accountant'),
  ('cccccccc-0000-4000-8000-0000000000b2', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a2', 'Cashier', 'cashier'),
  ('cccccccc-0000-4000-8000-0000000000b3', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a3', 'Waiter', 'waiter'),
  ('cccccccc-0000-4000-8000-0000000000b4', 'cccccccc-0000-4000-8000-000000000009', 'cccccccc-0000-4000-8000-0000000000a4', 'Outsider', 'owner');

-- ─── the accountant: rules, a custody, an asset register ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into cc_docs (id, restaurant_id, kind, name, status, data) values ('cccccccc-0000-4000-8000-0000000000d0', 'cccccccc-0000-4000-8000-000000000001', 'custody-rules', 'قواعد', 'active', '{"settleDays":7}');
insert into cc_docs (id, restaurant_id, kind, code, name, member_id, status, date, amount, data) values
  ('cccccccc-0000-4000-8000-0000000000d1', 'cccccccc-0000-4000-8000-000000000001', 'custody', '1', 'Cashier', 'cccccccc-0000-4000-8000-0000000000b2', 'issued', current_date, 50000000, '{"purpose":"سوق"}'),
  ('cccccccc-0000-4000-8000-0000000000d2', 'cccccccc-0000-4000-8000-000000000001', 'asset-item', '1', 'تابلت', null, 'active', current_date, 650000000, '{"qty":2}'),
  ('cccccccc-0000-4000-8000-0000000000d3', 'cccccccc-0000-4000-8000-000000000001', 'asset-hand', '1', 'تابلت ← Waiter', 'cccccccc-0000-4000-8000-0000000000b3', 'out', current_date, 650000000, '{"qty":1}');
do $$ begin
  begin
    insert into cc_docs (restaurant_id, kind, name, status) values ('cccccccc-0000-4000-8000-000000000001', 'custody-rules', 'تاني', 'active');
    raise exception 'two rules rows accepted';
  exception when unique_violation then null; end;
  begin
    insert into cc_docs (restaurant_id, kind, name) values ('cccccccc-0000-4000-8000-000000000001', 'whatever', 'x');
    raise exception 'unknown kind accepted';
  exception when check_violation then null; end;
end $$;
reset role;

-- ─── the cashier: sees the restaurant's documents, files a claim for themselves, cannot touch the register ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from cc_docs;
  assert n = 4, format('cashier sees %s', n);
  insert into cc_docs (restaurant_id, kind, code, name, member_id, status, date, amount, data)
    values ('cccccccc-0000-4000-8000-000000000001', 'custody-claim', '1', 'Cashier', 'cccccccc-0000-4000-8000-0000000000b2', 'pending', current_date, 12000000, '{"custodyId":"cccccccc-0000-4000-8000-0000000000d1"}');
  -- edits their own pending claim, may cancel it
  update cc_docs set amount = 13000000 where kind = 'custody-claim' and member_id = 'cccccccc-0000-4000-8000-0000000000b2';
  get diagnostics n = row_count; assert n = 1, 'own pending claim not editable';
  -- cannot post it (status posted is for the approver)
  begin
    update cc_docs set status = 'posted' where kind = 'custody-claim';
    raise exception 'cashier posted a claim';
  exception when insufficient_privilege then null; end;
  -- cannot write the register or the rules, cannot issue a custody to themselves as issued
  begin
    insert into cc_docs (restaurant_id, kind, name, status) values ('cccccccc-0000-4000-8000-000000000001', 'asset-item', 'x', 'active');
    raise exception 'cashier wrote the asset register';
  exception when insufficient_privilege then null; end;
  begin
    insert into cc_docs (restaurant_id, kind, name, member_id, status, amount) values ('cccccccc-0000-4000-8000-000000000001', 'custody', 'Cashier', 'cccccccc-0000-4000-8000-0000000000b2', 'issued', 1);
    raise exception 'cashier issued a custody';
  exception when insufficient_privilege then null; end;
  update cc_docs set status = 'settled' where kind = 'custody';
  get diagnostics n = row_count; assert n = 0, 'cashier settled a custody';
  update cc_docs set data = '{"qty":9}' where kind = 'asset-item';
  get diagnostics n = row_count; assert n = 0, 'cashier changed the asset register';
  delete from cc_docs;
  get diagnostics n = row_count; assert n = 0, 'cashier deleted';
end $$;
reset role;

-- ─── the waiter: signs the handover given to them, nothing else ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  update cc_docs set data = data || '{"signature":"data:image/png;base64,AA"}' where kind = 'asset-hand' and member_id = 'cccccccc-0000-4000-8000-0000000000b3';
  get diagnostics n = row_count; assert n = 1, 'waiter could not sign their handover';
  begin
    update cc_docs set status = 'returned' where kind = 'asset-hand';
    raise exception 'waiter marked the handover returned';
  exception when insufficient_privilege then null; end;
  update cc_docs set amount = 1 where kind = 'custody-claim';
  get diagnostics n = row_count; assert n = 0, 'waiter edited someone else''s claim';
end $$;
reset role;

-- ─── another restaurant sees nothing ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from cc_docs;
  assert n = 0, format('outsider sees %s', n);
end $$;
reset role;

-- ─── the accountant posts and deletes; anon gets nothing ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  update cc_docs set status = 'posted' where kind = 'custody-claim';
  get diagnostics n = row_count; assert n = 1, 'accountant could not post';
  delete from cc_docs where kind = 'custody-claim';
  get diagnostics n = row_count; assert n = 0, 'accountant (not a manager) deleted';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.cc_docs; raise exception 'anon read cc_docs';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
