-- 0118_logistics checks on plain Postgres (after stubs + all migrations; self-contained fixture, no seed needed):
--   su postgres -c "bash supabase/tests/logistics_run.sh"
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

-- users: a restaurant manager (A), a waiter (A), another restaurant's owner (B), two carriers' office staff, a supplier, Sufra staff
insert into auth.users (id, email) values
  ('1a000000-0000-4000-8000-0000000000a1', 'mgr@lgx.test'), ('1a000000-0000-4000-8000-0000000000a2', 'waiter@lgx.test'),
  ('1a000000-0000-4000-8000-0000000000a3', 'ownerb@lgx.test'), ('1a000000-0000-4000-8000-0000000000a4', 'nile@lgx.test'),
  ('1a000000-0000-4000-8000-0000000000a5', 'sahm@lgx.test'), ('1a000000-0000-4000-8000-0000000000a6', 'supplier@lgx.test'),
  ('1a000000-0000-4000-8000-0000000000a7', 'sufra@lgx.test'), ('1a000000-0000-4000-8000-0000000000a8', 'driver@lgx.test');
insert into restaurants (id, slug, name, phone) values
  ('1a000000-0000-4000-8000-000000000001', 'lgx-a', '{"ar":"مطعم أ","en":"A"}', '0222222222'),
  ('1a000000-0000-4000-8000-000000000002', 'lgx-b', '{"ar":"مطعم ب","en":"B"}', '0222222223');
insert into memberships (id, restaurant_id, user_id, name, role) values
  ('1a000000-0000-4000-8000-0000000000b1', '1a000000-0000-4000-8000-000000000001', '1a000000-0000-4000-8000-0000000000a1', 'Manager', 'manager'),
  ('1a000000-0000-4000-8000-0000000000b2', '1a000000-0000-4000-8000-000000000001', '1a000000-0000-4000-8000-0000000000a2', 'Waiter', 'waiter'),
  ('1a000000-0000-4000-8000-0000000000b3', '1a000000-0000-4000-8000-000000000002', '1a000000-0000-4000-8000-0000000000a3', 'Owner B', 'owner'),
  -- a carrier login inside restaurant A's workspace (the demo's PIN 3300) must NOT see A's other rows
  ('1a000000-0000-4000-8000-0000000000b4', '1a000000-0000-4000-8000-000000000001', '1a000000-0000-4000-8000-0000000000a4', 'Nile office', 'carrier');
insert into platform_admins (user_id) values ('1a000000-0000-4000-8000-0000000000a7');

-- parties: carriers Nile (c1) and Sahm (c2), a supplier (s1)
insert into lgx_party_members (party_id, user_id, party_kind, role) values
  ('1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-0000000000a4', 'carrier', 'office'),
  ('1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-0000000000a8', 'carrier', 'driver'),
  ('1a000000-0000-4000-8000-0000000000c2', '1a000000-0000-4000-8000-0000000000a5', 'carrier', 'office'),
  ('1a000000-0000-4000-8000-0000000000f1', '1a000000-0000-4000-8000-0000000000a6', 'supplier', 'office');

-- ─── Sufra staff: the directory, terms, settings, shipments for both restaurants and both carriers, money ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a7') \g /dev/null
set role authenticated;
insert into lgx_docs (id, restaurant_id, kind, code, name, carrier_id, supplier_id, buyer_id, status, amount, data) values
  ('1a000000-0000-4000-8000-0000000000c1', null, 'carrier', 'NILE', 'النيل', null, null, null, 'active', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000c2', null, 'carrier', 'SAHM', 'سهم', null, null, null, 'active', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000c3', null, 'carrier', 'OLD', 'موقوفة', null, null, null, 'suspended', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000d0', null, 'settings', '', 'settings', null, null, null, 'active', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000d1', null, 'zone', 'CAI', 'القاهرة', null, null, null, 'active', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000d2', null, 'terms', 'T-2', 'شروط سفرة', null, null, null, 'published', 0, '{}'),
  ('1a000000-0000-4000-8000-0000000000d3', null, 'terms', 'T-1', 'شروط قديمة', null, null, null, 'retired', 0, '{}'),
  -- shipments: A via Nile (from s1), A via Sahm, B via Nile
  ('1a000000-0000-4000-8000-0000000000e1', '1a000000-0000-4000-8000-000000000001', 'shipment', 'SH-1', 'A/Nile', '1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-0000000000f1', '1a000000-0000-4000-8000-000000000001', 'booked', 25000000, '{}'),
  ('1a000000-0000-4000-8000-0000000000e2', '1a000000-0000-4000-8000-000000000001', 'shipment', 'SH-2', 'A/Sahm', '1a000000-0000-4000-8000-0000000000c2', null, '1a000000-0000-4000-8000-000000000001', 'in_transit', 18000000, '{}'),
  ('1a000000-0000-4000-8000-0000000000e3', '1a000000-0000-4000-8000-000000000002', 'shipment', 'SH-3', 'B/Nile', '1a000000-0000-4000-8000-0000000000c1', null, '1a000000-0000-4000-8000-000000000002', 'booked', 30000000, '{}'),
  ('1a000000-0000-4000-8000-0000000000e4', '1a000000-0000-4000-8000-000000000001', 'entry', 'EN-1', 'penalty', '1a000000-0000-4000-8000-0000000000c2', null, '1a000000-0000-4000-8000-000000000001', 'open', 500000, '{}');
do $$ declare n int; begin
  select count(*) into n from lgx_docs; assert n = 11, format('platform sees %s', n);
end $$;
reset role;

-- ─── carrier Nile (office): only Nile's shipments + the public directory; cannot move money or standing ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 2, format('nile sees %s shipments', n);
  select count(*) into n from lgx_docs where kind = 'shipment' and carrier_id <> '1a000000-0000-4000-8000-0000000000c1';
  assert n = 0, 'nile sees another carrier''s shipment';
  select count(*) into n from lgx_docs where kind = 'entry'; assert n = 0, 'nile sees Sahm''s penalty';
  select count(*) into n from lgx_docs where kind = 'carrier'; assert n = 2, format('directory shows %s carriers (suspended hidden)', n);
  select count(*) into n from lgx_docs where kind = 'terms'; assert n = 1, 'retired terms visible';
  -- moves its own shipment
  update lgx_docs set status = 'at_pickup' where id = '1a000000-0000-4000-8000-0000000000e1';
  get diagnostics n = row_count; assert n = 1, 'nile could not move its shipment';
  -- cannot touch Sahm's (invisible → 0 rows)
  update lgx_docs set status = 'delivered' where id = '1a000000-0000-4000-8000-0000000000e2';
  get diagnostics n = row_count; assert n = 0, 'nile moved Sahm''s shipment';
  begin
    update lgx_docs set amount = 99000000 where id = '1a000000-0000-4000-8000-0000000000e1';
    raise exception 'carrier repriced a booking';
  exception when insufficient_privilege then null; end;
  begin
    update lgx_docs set carrier_id = '1a000000-0000-4000-8000-0000000000c2' where id = '1a000000-0000-4000-8000-0000000000e1';
    raise exception 'carrier re-pointed a shipment';
  exception when insufficient_privilege then null; end;
  begin
    insert into lgx_docs (kind, carrier_id, buyer_id, name, amount) values ('entry', '1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-000000000001', 'credit', 1);
    raise exception 'carrier wrote a money entry';
  exception when insufficient_privilege then null; end;
  begin
    insert into lgx_docs (kind, name, status) values ('terms', 'fake platform terms', 'published');
    raise exception 'carrier wrote platform terms';
  exception when insufficient_privilege then null; end;
  -- its own terms version and a backhaul offer are fine
  insert into lgx_docs (kind, carrier_id, name, status) values ('terms', '1a000000-0000-4000-8000-0000000000c1', 'شروط النيل', 'draft');
  insert into lgx_docs (kind, carrier_id, name, status) values ('backhaul', '1a000000-0000-4000-8000-0000000000c1', 'رجوع فاضي', 'open');
  -- edits its profile but not its standing
  update lgx_docs set data = '{"phone":"0100"}' where id = '1a000000-0000-4000-8000-0000000000c1';
  get diagnostics n = row_count; assert n = 1, 'nile could not edit its profile';
  begin
    update lgx_docs set status = 'active' where id = '1a000000-0000-4000-8000-0000000000c1' and status = 'active';
    update lgx_docs set status = 'probation' where id = '1a000000-0000-4000-8000-0000000000c1';
    raise exception 'carrier changed its own standing';
  exception when insufficient_privilege then null; end;
  begin
    delete from lgx_docs where id = '1a000000-0000-4000-8000-0000000000e1';
    get diagnostics n = row_count; assert n = 0, 'carrier deleted a shipment';
  end;
  -- not restaurant A's staff despite the 'carrier' membership there: the manager's booking-only rows stay hidden
  select count(*) into n from lgx_party_members; assert n = 2, format('nile roster shows %s', n);
end $$;
reset role;

-- ─── carrier Sahm: the mirror image ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a5') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind in ('shipment', 'entry'); assert n = 2, format('sahm sees %s', n);
  select count(*) into n from lgx_docs where kind = 'backhaul'; assert n = 0, 'sahm sees Nile''s backhaul';
  select count(*) into n from lgx_docs where kind = 'terms' and status = 'draft'; assert n = 0, 'sahm sees Nile''s draft terms';
end $$;
reset role;

-- ─── restaurant A's manager: A's shipments (both carriers) and A's money, never B's; books and closes ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 2, format('A sees %s shipments', n);
  select count(*) into n from lgx_docs where buyer_id = '1a000000-0000-4000-8000-000000000002'; assert n = 0, 'A sees B''s rows';
  select count(*) into n from lgx_docs where kind = 'entry'; assert n = 1, 'A misses its penalty credit';
  insert into lgx_docs (restaurant_id, kind, code, name, buyer_id, status) values
    ('1a000000-0000-4000-8000-000000000001', 'shipment', 'SH-9', 'draft', '1a000000-0000-4000-8000-000000000001', 'draft');
  update lgx_docs set status = 'closed' where id = '1a000000-0000-4000-8000-0000000000e2';
  get diagnostics n = row_count; assert n = 1, 'A could not close its shipment';
  begin
    insert into lgx_docs (restaurant_id, kind, name, buyer_id) values ('1a000000-0000-4000-8000-000000000001', 'shipment', 'for B', '1a000000-0000-4000-8000-000000000002');
    raise exception 'A booked for B';
  exception when insufficient_privilege then null; end;
  begin
    insert into lgx_docs (restaurant_id, kind, name, amount) values ('1a000000-0000-4000-8000-000000000001', 'statement', 'self credit', 1);
    raise exception 'restaurant wrote a statement';
  exception when insufficient_privilege then null; end;
  begin
    update lgx_docs set status = 'suspended' where id = '1a000000-0000-4000-8000-0000000000c2';
    get diagnostics n = row_count; assert n = 0, 'restaurant suspended a carrier';
  end;
end $$;
reset role;

-- ─── a waiter of A: reads A's deliveries, cannot book ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 3, format('waiter sees %s', n);
  begin
    insert into lgx_docs (restaurant_id, kind, name, buyer_id) values ('1a000000-0000-4000-8000-000000000001', 'shipment', 'x', '1a000000-0000-4000-8000-000000000001');
    raise exception 'waiter booked';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ─── restaurant B: only its own; the supplier: only its own ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 1, format('B sees %s', n);
end $$;
reset role;
select pg_temp.act('1a000000-0000-4000-8000-0000000000a6') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 1, format('supplier sees %s', n);
end $$;
reset role;

-- ─── the platform: suspends and deletes ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a7') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  update lgx_docs set status = 'suspended' where id = '1a000000-0000-4000-8000-0000000000c2';
  get diagnostics n = row_count; assert n = 1, 'platform could not suspend';
end $$;
reset role;

-- ─── drivers: only their own jobs + open offers; the office sees everything of its carrier ───
select pg_temp.act('1a000000-0000-4000-8000-0000000000a7') \g /dev/null
set role authenticated;
insert into lgx_docs (id, restaurant_id, kind, code, name, carrier_id, buyer_id, status, amount, data) values
  ('1a000000-0000-4000-8000-0000000000e5', '1a000000-0000-4000-8000-000000000002', 'shipment', 'SH-5', 'offer', '1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-000000000002', 'booked', 1000, '{"driver":null}'),
  ('1a000000-0000-4000-8000-0000000000e6', '1a000000-0000-4000-8000-000000000002', 'shipment', 'SH-6', 'mine', '1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-000000000002', 'in_transit', 1000, '{"driver":{"userId":"1a000000-0000-4000-8000-0000000000a8","name":"Driver"}}'),
  ('1a000000-0000-4000-8000-0000000000e7', '1a000000-0000-4000-8000-000000000002', 'shipment', 'SH-7', 'colleague', '1a000000-0000-4000-8000-0000000000c1', '1a000000-0000-4000-8000-000000000002', 'in_transit', 1000, '{"driver":{"userId":"1a000000-0000-4000-8000-0000000000a4","name":"Office"}}');
reset role;
select pg_temp.act('1a000000-0000-4000-8000-0000000000a8') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  -- e3 (booked, unassigned) and e5 are open offers, e6 is theirs; e1 (at pickup, unassigned) and e7 (a colleague's) are not
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 3, format('driver sees %s shipments', n);
  select count(*) into n from lgx_docs where id in ('1a000000-0000-4000-8000-0000000000e1', '1a000000-0000-4000-8000-0000000000e7');
  assert n = 0, 'driver sees a job that is not theirs';
  select count(*) into n from lgx_docs where kind in ('entry', 'backhaul', 'statement'); assert n = 0, 'driver sees money / backhaul';
  select count(*) into n from lgx_docs where id = '1a000000-0000-4000-8000-0000000000c1'; assert n = 1, 'driver cannot see its carrier';
  -- moves its own job
  update lgx_docs set status = 'at_dropoff' where id = '1a000000-0000-4000-8000-0000000000e6';
  get diagnostics n = row_count; assert n = 1, 'driver could not move its job';
  -- takes an open offer (assigns itself)
  update lgx_docs set status = 'assigned', data = '{"driver":{"userId":"1a000000-0000-4000-8000-0000000000a8"}}' where id = '1a000000-0000-4000-8000-0000000000e5';
  get diagnostics n = row_count; assert n = 1, 'driver could not take an open offer';
  -- a colleague's job is invisible
  update lgx_docs set status = 'delivered' where id = '1a000000-0000-4000-8000-0000000000e7';
  get diagnostics n = row_count; assert n = 0, 'driver moved a colleague''s job';
  -- cannot hand its job to someone else, nor reprice, nor write office rows
  begin
    update lgx_docs set data = '{"driver":{"userId":"1a000000-0000-4000-8000-0000000000a4"}}' where id = '1a000000-0000-4000-8000-0000000000e6';
    raise exception 'driver handed its job away';
  exception when insufficient_privilege then null; end;
  begin
    update lgx_docs set amount = 5 where id = '1a000000-0000-4000-8000-0000000000e6';
    raise exception 'driver repriced';
  exception when insufficient_privilege then null; end;
  begin
    insert into lgx_docs (kind, carrier_id, name, status) values ('backhaul', '1a000000-0000-4000-8000-0000000000c1', 'x', 'open');
    raise exception 'driver wrote a backhaul offer';
  exception when insufficient_privilege then null; end;
  begin
    update lgx_docs set data = '{"phone":"x"}' where id = '1a000000-0000-4000-8000-0000000000c1';
    get diagnostics n = row_count; assert n = 0, 'driver edited the carrier profile';
  end;
end $$;
reset role;
select pg_temp.act('1a000000-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment'; assert n = 5, format('nile office sees %s shipments', n);
end $$;
reset role;

-- ─── market orders → shipments through lgx_create_market_shipment (supplier users of 0111) ───
insert into auth.users (id, email) values
  ('1a000000-0000-4000-8000-0000000000a9', 'msupp1@lgx.test'), ('1a000000-0000-4000-8000-0000000000aa', 'msupp2@lgx.test');
insert into market_suppliers (id, name, slug, status) values
  ('1a000000-0000-4000-8000-0000000000f8', '{"ar":"مورد الخضار","en":"Veg supplier"}', 'lgx-veg', 'verified'),
  ('1a000000-0000-4000-8000-0000000000f9', '{"ar":"مورد اللحوم","en":"Meat supplier"}', 'lgx-meat', 'verified');
insert into market_supplier_users (supplier_id, name, email, role, user_id) values
  ('1a000000-0000-4000-8000-0000000000f8', 'Veg', 'msupp1@lgx.test', 'warehouse', '1a000000-0000-4000-8000-0000000000a9'),
  ('1a000000-0000-4000-8000-0000000000f9', 'Meat', 'msupp2@lgx.test', 'owner', '1a000000-0000-4000-8000-0000000000aa');
insert into market_orders (id, restaurant_id, number, supplier_id, status, delivery_mode, totals) values
  ('1a000000-0000-4000-8000-0000000000e8', '1a000000-0000-4000-8000-000000000001', 'MO-1', '1a000000-0000-4000-8000-0000000000f8', 'preparing', 'sufra', '{"total":42000000}'),
  ('1a000000-0000-4000-8000-0000000000e9', '1a000000-0000-4000-8000-000000000001', 'MO-2', '1a000000-0000-4000-8000-0000000000f9', 'confirmed', 'sufra', '{"total":10000000}'),
  ('1a000000-0000-4000-8000-0000000000ea', '1a000000-0000-4000-8000-000000000001', 'MO-3', '1a000000-0000-4000-8000-0000000000f8', 'placed', 'sufra', '{"total":5000000}');
select pg_temp.act('1a000000-0000-4000-8000-0000000000a9') \g /dev/null
set role authenticated;
do $$ declare a jsonb; b jsonb; n int; begin
  -- own, dispatchable order: a draft shipment for restaurant A; parties / value from the order, not the caller
  a := public.lgx_create_market_shipment('1a000000-0000-4000-8000-0000000000e8',
         '{"value":1,"supplier":{"id":"someone-else","name":"Veg"},"window":{"from":"2026-12-13T08:00:00Z","to":"2026-12-13T10:00:00Z"},"items":[{"name":"طماطم","qty":20,"unit":"kg"}]}');
  assert a ->> 'kind' = 'shipment' and a ->> 'status' = 'draft', 'not a draft shipment';
  assert a ->> 'restaurant_id' = '1a000000-0000-4000-8000-000000000001' and a ->> 'buyer_id' = '1a000000-0000-4000-8000-000000000001', 'wrong tenant';
  assert a ->> 'supplier_id' = '1a000000-0000-4000-8000-0000000000f8' and a -> 'data' -> 'supplier' ->> 'id' = '1a000000-0000-4000-8000-0000000000f8', 'caller re-pointed the supplier';
  assert (a ->> 'amount')::bigint = 42000000 and a -> 'data' ->> 'sourceId' = '1a000000-0000-4000-8000-0000000000e8', 'value / source not from the order';
  assert a ->> 'date' = '2026-12-13', 'date from the window';
  -- a repeat returns the same shipment
  b := public.lgx_create_market_shipment('1a000000-0000-4000-8000-0000000000e8', '{}');
  assert b ->> 'id' = a ->> 'id', 'duplicate shipment for one order';
  select count(*) into n from lgx_docs where kind = 'shipment' and data ->> 'sourceId' = '1a000000-0000-4000-8000-0000000000e8';
  assert n = 1, format('supplier sees %s shipments for its order', n);
  -- and it can carry on with it (pick a mode / book)
  update lgx_docs set data = data || '{"mode":"carrier"}' where id = (a ->> 'id')::uuid;
  get diagnostics n = row_count; assert n = 1, 'supplier could not update its shipment';
  -- another supplier's order: refused
  begin
    perform public.lgx_create_market_shipment('1a000000-0000-4000-8000-0000000000e9', '{}');
    raise exception 'shipped another supplier''s order';
  exception when insufficient_privilege then null; end;
  -- its own order but not dispatchable yet (placed): refused
  begin
    perform public.lgx_create_market_shipment('1a000000-0000-4000-8000-0000000000ea', '{}');
    raise exception 'shipped an unconfirmed order';
  exception when check_violation then null; end;
  -- still cannot insert into the restaurant's tenant directly
  begin
    insert into lgx_docs (restaurant_id, kind, supplier_id, buyer_id, status) values
      ('1a000000-0000-4000-8000-000000000001', 'shipment', '1a000000-0000-4000-8000-0000000000f9', '1a000000-0000-4000-8000-000000000001', 'draft');
    raise exception 'supplier inserted a shipment for another supplier';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.act('1a000000-0000-4000-8000-0000000000aa') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment' and data ->> 'sourceType' = 'market_order';
  assert n = 0, 'the meat supplier sees the veg supplier''s shipment';
end $$;
reset role;
select pg_temp.act('1a000000-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from lgx_docs where kind = 'shipment' and data ->> 'sourceId' = '1a000000-0000-4000-8000-0000000000e8';
  assert n = 1, 'restaurant A does not see the shipment of its market order';
end $$;
reset role;

-- ─── anon: nothing; helpers not executable ───
set role anon;
do $$ begin
  begin
    perform 1 from public.lgx_docs limit 1;
    raise exception 'anon read lgx_docs';
  exception when insufficient_privilege then null; end;
  begin
    perform public.lgx_is_party('1a000000-0000-4000-8000-0000000000c1');
    raise exception 'anon executed lgx_is_party';
  exception when insufficient_privilege then null; end;
  begin
    perform public.lgx_create_market_shipment('1a000000-0000-4000-8000-0000000000e8', '{}');
    raise exception 'anon created a market shipment';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select bool_and(p.proconfig @> array['search_path=""']) from pg_proc p
          where p.proname in ('lgx_is_party', 'lgx_is_staff', 'lgx_is_manager', 'lgx_is_platform') and p.prosecdef),
    'security definer helpers must pin search_path';
end $$;
