-- Checks for 0111_market.sql (السوق): anon locked out, supplier self-registration stays pending, PINs are write-only
-- with lockout, suppliers see only matching RFQs and only their own bids (rank only), sealed bids hidden from the
-- restaurant until the deadline, chefs cannot buy, guards keep money / verification out of the supplier's hands,
-- events are append-only. Run by tests/market_run.sh.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into auth.users (id, email) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'admin@sufra.test'), ('eeeeeeee-0000-4000-8000-0000000000a2', 'owner@rest.test'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'chef@rest.test'), ('eeeeeeee-0000-4000-8000-0000000000b1', 'sup1@s.test'),
  ('eeeeeeee-0000-4000-8000-0000000000b2', 'sup2@s.test'), ('eeeeeeee-0000-4000-8000-0000000000b3', 'new@s.test');
insert into public.platform_admins (user_id) values ('eeeeeeee-0000-4000-8000-0000000000a1');
insert into public.restaurants (id, slug, name) values ('eeeeeeee-0000-4000-8000-000000000001', 'market-test', '{"ar":"مطعم","en":"R"}');
insert into public.memberships (restaurant_id, user_id, name, role) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000a2', 'Owner', 'owner'),
  ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000a3', 'Chef', 'chef');
-- two verified suppliers (service role: no auth.uid()): S1 delivers in Maadi, S2 in Giza only
insert into public.market_suppliers (id, name, status, categories, zone, depot) values
  ('eeeeeeee-0000-4000-8000-0000000000c1', '{"ar":"وادي"}', 'verified', '["poultry","produce"]', '{"areas":["maadi"],"radiusKm":20}', '{"lat":29.96,"lng":31.25}'),
  ('eeeeeeee-0000-4000-8000-0000000000c2', '{"ar":"الجيزة"}', 'verified', '["poultry"]', '{"areas":["giza"],"radiusKm":10}', '{"lat":30.01,"lng":31.21}');
insert into public.market_supplier_users (id, supplier_id, name, email, role, user_id, pin_hash) values
  ('eeeeeeee-0000-4000-8000-0000000000d1', 'eeeeeeee-0000-4000-8000-0000000000c1', 'S1', 'sup1@s.test', 'owner', 'eeeeeeee-0000-4000-8000-0000000000b1',
   'sha256:' || encode(extensions.digest('sufra-os:supplier-pin:eeeeeeee-0000-4000-8000-0000000000d1:1111', 'sha256'), 'hex')),
  ('eeeeeeee-0000-4000-8000-0000000000d2', 'eeeeeeee-0000-4000-8000-0000000000c2', 'S2', 'sup2@s.test', 'owner', 'eeeeeeee-0000-4000-8000-0000000000b2', null);
insert into public.market_products (supplier_id, category, key, name, active) values
  ('eeeeeeee-0000-4000-8000-0000000000c1', 'poultry', 'chicken-breast', '{"ar":"صدور"}', true),
  ('eeeeeeee-0000-4000-8000-0000000000c1', 'poultry', 'hidden', '{"ar":"مخفي"}', false);

do $$ begin
  if exists (select 1 from public.market_supplier_users where pin_hash is not null) then raise exception 'pin_hash kept in the row'; end if;
  if (select count(*) from public.market_supplier_pins) <> 1 then raise exception 'pin not stored'; end if;
  if (select hash from public.market_supplier_pins) not like '$2%' then raise exception 'pin not bcrypt'; end if;
  if (select count(*) from public.market_settings) <> 1 then raise exception 'settings row missing'; end if;
end $$;

-- ─── anon: nothing ───
set role anon;
do $$ declare ok boolean := false; begin
  begin perform 1 from public.market_suppliers; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon reads suppliers'; end if;
  ok := false;
  begin perform public.market_supplier_pin_ok('eeeeeeee-0000-4000-8000-0000000000d1', '1111'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon runs pin check'; end if;
  ok := false;
  begin perform public.market_bid_rank('eeeeeeee-0000-4000-8000-0000000000f1'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon runs bid rank'; end if;
end $$;
reset role;

-- ─── restaurant owner: browses verified catalogue, writes RFQs and prefs ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  if (select count(*) from public.market_suppliers) <> 2 then raise exception 'owner cannot browse suppliers'; end if;
  if (select count(*) from public.market_products) <> 1 then raise exception 'inactive product visible'; end if;
  if exists (select 1 from public.market_supplier_users) then raise exception 'restaurant sees supplier staff'; end if;
  begin perform 1 from public.market_supplier_pins; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'pins readable'; end if;
  insert into public.market_rfqs (id, restaurant_id, title, area, point, lines, visibility, mode, deadline) values
    ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'فراخ', 'maadi', '{"lat":29.96,"lng":31.26}',
     '[{"id":"l1","category":"poultry","qty":10}]', 'zone', 'sealed', now() + interval '1 day'),
    ('eeeeeeee-0000-4000-8000-0000000000f2', 'eeeeeeee-0000-4000-8000-000000000001', 'خضار', 'maadi', '{"lat":29.96,"lng":31.26}',
     '[{"id":"l1","category":"produce","qty":5}]', 'all', 'open', now() + interval '1 day');
  insert into public.market_prefs (restaurant_id, "values") values ('eeeeeeee-0000-4000-8000-000000000001', '{"a":1}');
  insert into public.branch_purchase_rules (restaurant_id, branch_id, cutoff) values ('eeeeeeee-0000-4000-8000-000000000001', 'b1', '13:00');
  ok := false;
  begin update public.market_settings set collection_bp = 0; exception when insufficient_privilege then ok := true; end;
  if (select collection_bp from public.market_settings) <> 250 then raise exception 'restaurant changed platform settings'; end if;
end $$;
reset role;

-- ─── chef: reads, cannot buy ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  if (select count(*) from public.market_rfqs) <> 2 then raise exception 'chef cannot read RFQs'; end if;
  begin insert into public.market_rfqs (restaurant_id, title) values ('eeeeeeee-0000-4000-8000-000000000001', 'x'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'chef created an RFQ'; end if;
  ok := false;
  begin insert into public.market_orders (restaurant_id, supplier_id, status) values ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000c1', 'placed');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'chef placed an order without approval'; end if;
  -- with an approval chain the chef's request goes in (status placed, needs approval)
  insert into public.market_orders (restaurant_id, supplier_id, status, approval) values
    ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000c1', 'placed', '{"needed":true,"steps":[]}');
end $$;
reset role;

-- ─── supplier 1: sees both RFQs (zone maadi + all), bids, sees only own bid + rank ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000b1') \g /dev/null
set role authenticated;
do $$ begin
  if (select count(*) from public.market_rfqs) <> 2 then raise exception 'S1 should see 2 RFQs, sees %', (select count(*) from public.market_rfqs); end if;
  if exists (select 1 from public.market_prefs) or exists (select 1 from public.branch_purchase_rules) then raise exception 'supplier reads restaurant settings'; end if;
  if (select count(*) from public.market_products) <> 2 then raise exception 'S1 cannot see its own inactive product'; end if;
  insert into public.market_bids (rfq_id, restaurant_id, supplier_id, lines, status, counter) values
    ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000c1',
     '[{"lineId":"l1","price":100,"qty":10}]', 'won', '{"note":"self"}');
  if (select status from public.market_bids) <> 'submitted' or (select counter from public.market_bids) is not null then raise exception 'bid guard'; end if;
  update public.market_suppliers set status = 'verified', featured = true, plan = 'distributor', phone = '0100' where id = 'eeeeeeee-0000-4000-8000-0000000000c1';
  if (select featured from public.market_suppliers where id = 'eeeeeeee-0000-4000-8000-0000000000c1') then raise exception 'supplier featured itself'; end if;
  if (select phone from public.market_suppliers where id = 'eeeeeeee-0000-4000-8000-0000000000c1') <> '0100' then raise exception 'supplier cannot edit its profile'; end if;
  if public.market_supplier_pin_ok('eeeeeeee-0000-4000-8000-0000000000d1', '1111') is not true then raise exception 'right pin refused'; end if;
  if public.market_supplier_pin_ok('eeeeeeee-0000-4000-8000-0000000000d2', '1111') then raise exception 'pin check for another user'; end if;
  -- the supplier sees the chef's order and confirms it, but cannot mark it paid or change totals
  update public.market_orders set status = 'confirmed', totals = '{"total":1}', payment = '{"status":"paid"}';
  if (select status from public.market_orders) <> 'confirmed' then raise exception 'supplier cannot confirm'; end if;
  if (select payment ->> 'status' from public.market_orders) is not null then raise exception 'supplier changed payment'; end if;
  update public.market_orders set status = 'paid';
  if (select status from public.market_orders) <> 'confirmed' then raise exception 'supplier marked paid'; end if;
  insert into public.market_events (supplier_id, entity, entity_id, action, side) values ('eeeeeeee-0000-4000-8000-0000000000c1', 'order', 'x', 'confirm', 'supplier');
end $$;
do $$ declare n int; begin
  update public.market_events set action = 'tampered';
  get diagnostics n = row_count;
  raise exception 'events updatable (% rows)', n;
exception when insufficient_privilege then null;
end $$;
-- wrong PIN five times locks
do $$ declare i int; ok boolean := false; begin
  for i in 1..5 loop perform public.market_supplier_pin_ok('eeeeeeee-0000-4000-8000-0000000000d1', '0000'); end loop;
  begin perform public.market_supplier_pin_ok('eeeeeeee-0000-4000-8000-0000000000d1', '1111'); exception when raise_exception then ok := true; end;
  if not ok then raise exception 'no lockout after 5 misses'; end if;
end $$;
reset role;

-- ─── supplier 2 (Giza): sees only the "all" RFQ, never S1's bid, gets a rank ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000b2') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  if (select count(*) from public.market_rfqs) <> 0 then
    -- S2 sells poultry only; the "all" RFQ is produce → nothing matches
    raise exception 'S2 sees RFQs it does not match: %', (select count(*) from public.market_rfqs);
  end if;
  if exists (select 1 from public.market_bids) then raise exception 'S2 sees another bid'; end if;
  if exists (select 1 from public.market_orders) then raise exception 'S2 sees S1 orders'; end if;
  begin insert into public.market_bids (rfq_id, restaurant_id, supplier_id, lines) values
    ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000c2', '[]');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'S2 bid on an RFQ outside its zone'; end if;
end $$;
reset role;
-- S2 (Giza, not invited) cannot see the Maadi RFQ: its rank RPC answers nothing (no bidder count leaks)
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000b2') \g /dev/null
set role authenticated;
do $$ begin
  if public.market_bid_rank('eeeeeeee-0000-4000-8000-0000000000f1') <> '{}'::jsonb then raise exception 'rank leaks for an RFQ the supplier cannot see'; end if;
end $$;
reset role;
-- invite S2 → it sees and bids; rank works
update public.market_rfqs set invited = '["eeeeeeee-0000-4000-8000-0000000000c2"]' where id = 'eeeeeeee-0000-4000-8000-0000000000f1';
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000b2') \g /dev/null
set role authenticated;
do $$ begin
  if (select count(*) from public.market_rfqs) <> 1 then raise exception 'invited supplier cannot see the RFQ'; end if;
  insert into public.market_bids (rfq_id, restaurant_id, supplier_id, lines) values
    ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000c2',
     '[{"lineId":"l1","price":90,"qty":10}]');
  if (public.market_bid_rank('eeeeeeee-0000-4000-8000-0000000000f1') ->> 'rank')::int <> 1 then raise exception 'rank wrong'; end if;
  if (public.market_bid_rank('eeeeeeee-0000-4000-8000-0000000000f1') ->> 'bidders')::int <> 2 then raise exception 'bidders wrong'; end if;
  if (select count(*) from public.market_bids) <> 1 then raise exception 'S2 sees S1 bid'; end if;
end $$;
reset role;

-- ─── restaurant: sealed bids hidden until the deadline, then counter / award ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ begin
  if exists (select 1 from public.market_bids) then raise exception 'sealed bids visible before the deadline'; end if;
end $$;
reset role;
update public.market_rfqs set deadline = now() - interval '1 minute' where id = 'eeeeeeee-0000-4000-8000-0000000000f1';
set role authenticated;
do $$ begin
  if (select count(*) from public.market_bids) <> 2 then raise exception 'bids not visible after the deadline'; end if;
  update public.market_bids set status = 'won', lines = '[]' where supplier_id = 'eeeeeeee-0000-4000-8000-0000000000c2';
  if (select status from public.market_bids where supplier_id = 'eeeeeeee-0000-4000-8000-0000000000c2') <> 'won' then raise exception 'cannot award'; end if;
  if (select jsonb_array_length(lines) from public.market_bids where supplier_id = 'eeeeeeee-0000-4000-8000-0000000000c2') <> 1 then raise exception 'restaurant rewrote a bid'; end if;
end $$;
reset role;

-- ─── a new supplier registers: pending, adds itself as first owner, cannot add a second owner for someone else's company ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000b3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  insert into public.market_suppliers (id, name, status, featured) values ('eeeeeeee-0000-4000-8000-0000000000c3', '{"ar":"جديد"}', 'verified', true);
  if (select status from public.market_suppliers where id = 'eeeeeeee-0000-4000-8000-0000000000c3') <> 'pending' then raise exception 'self-verified'; end if;
  insert into public.market_supplier_users (supplier_id, name, email, role, user_id) values
    ('eeeeeeee-0000-4000-8000-0000000000c3', 'New', 'new@s.test', 'owner', 'eeeeeeee-0000-4000-8000-0000000000b3');
  begin insert into public.market_supplier_users (supplier_id, name, email, role, user_id) values
    ('eeeeeeee-0000-4000-8000-0000000000c1', 'Intruder', 'x@s.test', 'owner', 'eeeeeeee-0000-4000-8000-0000000000b3');
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'joined another supplier'; end if;
  if exists (select 1 from public.market_rfqs) then raise exception 'pending supplier sees RFQs'; end if;
end $$;
reset role;

-- ─── platform admin sees everything and verifies ───
select pg_temp.act('eeeeeeee-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
do $$ begin
  update public.market_suppliers set status = 'verified' where id = 'eeeeeeee-0000-4000-8000-0000000000c3';
  if (select status from public.market_suppliers where id = 'eeeeeeee-0000-4000-8000-0000000000c3') <> 'verified' then raise exception 'admin cannot verify'; end if;
  if (select count(*) from public.market_bids) <> 2 or (select count(*) from public.market_orders) <> 1 then raise exception 'admin view incomplete'; end if;
  update public.market_settings set collection_bp = 300;
end $$;
reset role;
select 'market: ok';
