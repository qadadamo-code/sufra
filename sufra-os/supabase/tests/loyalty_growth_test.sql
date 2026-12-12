-- Loyalty & Growth checks (0150_loyalty_growth.sql). Run by supabase/tests/loyalty_growth_run.sh after all migrations + seed.sql.
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

-- structure: RLS on, definer functions pinned to an empty search_path, anon has no table access
do $$ declare t text; begin
  foreach t in array array['lg_settings','lg_points_txns','lg_member_tiers','lg_cards','lg_stamp_states','lg_gift_ledger','lg_corporate_orders','lg_campaigns','lg_campaign_sends','lg_ad_campaigns','lg_ad_daily','lg_network_members','lg_settlements'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS off on %', t; end if;
    if has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'insert') then raise exception 'anon can touch %', t; end if;
  end loop;
  if exists (select 1 from pg_proc where proname in ('lg_member_balance','lg_ad_status_guard','lg_public_sponsored') and (not prosecdef or array_to_string(proconfig, ',') not in ('search_path=""', 'search_path='))) then
    raise exception 'lg_* definer functions must pin search_path to empty';
  end if;
  if has_function_privilege('anon', 'public.lg_member_balance(uuid, uuid)', 'execute') then raise exception 'anon can read balances'; end if;
end $$;

-- fixtures (as the migration owner)
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  other uuid := (select id from public.restaurants where slug <> 'sufra-zamalek' order by slug limit 1);
  c uuid := (select id from public.customers where restaurant_id = (select id from public.restaurants where slug = 'sufra-zamalek') limit 1);
  oc uuid;
begin
  insert into public.lg_points_txns (restaurant_id, customer_id, kind, wallet, points, spend, check_id, rule) values
    (rid, c, 'earn', 'restaurant', 35, 35000000, 'chk-1', 'spend'),
    (rid, c, 'earn', 'network', 10, 35000000, 'chk-1', 'spend');
  insert into public.lg_points_txns (restaurant_id, customer_id, kind, wallet, points, spend, check_id, rule, locked_until) values
    (rid, c, 'earn', 'restaurant', 20, 20000000, 'chk-2', 'spend', now() + interval '1 day');
  insert into public.lg_ad_campaigns (restaurant_id, placement, bid_model, bid, daily_budget, total_budget, starts_on, ends_on, status, creative)
    values (rid, 'search_top', 'cpc', 300000, 15000000, 300000000, current_date, current_date + 30, 'pending_review', '{"headline":{"ar":"مشويات طازة","en":"Fresh grills"}}');
  if other is not null then
    insert into public.customers (restaurant_id, phone, name) values (other, '01099990000', 'Other guest') returning id into oc;
    insert into public.lg_points_txns (restaurant_id, customer_id, kind, wallet, points) values (other, oc, 'earn', 'restaurant', 99);
    insert into public.lg_ad_campaigns (restaurant_id, placement, bid_model, bid, daily_budget, total_budget, starts_on, ends_on, status)
      values (other, 'home_banner', 'cpc', 300000, 15000000, 300000000, current_date - 1, current_date + 5, 'live');
  end if;
  -- one earn per check / wallet / rule
  begin
    insert into public.lg_points_txns (restaurant_id, customer_id, kind, wallet, points, check_id, rule) values (rid, c, 'earn', 'restaurant', 35, 'chk-1', 'spend');
    raise exception 'double earn accepted';
  exception when unique_violation then null; end;
end $$;

-- anon: nothing but the public sponsored feed
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform 1 from public.lg_points_txns limit 1; raise exception 'anon read points!'; exception when insufficient_privilege then null; end;
  begin perform public.lg_member_balance(gen_random_uuid(), gen_random_uuid()); raise exception 'anon balance!'; exception when insufficient_privilege then null; end;
  assert (select count(*) from public.lg_public_sponsored('search_top')) = 0, 'pending ad must not be public';
end $$;
reset role;

-- owner: own restaurant only; balance excludes locked points; cannot approve its own ad; cannot rewrite the ledger
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); c uuid; a uuid; ok boolean := false; begin
  assert (select count(*) from public.lg_points_txns where restaurant_id <> rid and not public.is_member(restaurant_id)) = 0, 'owner sees only own points';
  select customer_id into c from public.lg_points_txns where restaurant_id = rid and check_id = 'chk-1' limit 1;
  assert (select available from public.lg_member_balance(rid, c) where wallet = 'restaurant') = 35, 'available excludes locked';
  assert (select pending from public.lg_member_balance(rid, c) where wallet = 'restaurant') = 20, 'pending = locked';
  update public.lg_points_txns set points = 9999 where restaurant_id = rid;
  assert (select max(points) from public.lg_points_txns where restaurant_id = rid) < 9999, 'ledger is append-only';
  delete from public.lg_points_txns where restaurant_id = rid;
  assert (select count(*) from public.lg_points_txns where restaurant_id = rid) >= 3, 'ledger rows cannot be deleted';
  select id into a from public.lg_ad_campaigns where restaurant_id = rid and status = 'pending_review' limit 1;
  begin update public.lg_ad_campaigns set status = 'approved' where id = a; exception when insufficient_privilege then ok := true; end;
  assert ok, 'owner approved own ad';
  ok := false;
  begin update public.lg_ad_campaigns set status = 'live' where id = a; exception when insufficient_privilege then ok := true; end;
  assert ok, 'owner put an unapproved ad live';
  ok := false;
  begin perform public.lg_member_balance((select id from public.restaurants where slug <> 'sufra-zamalek' and not public.is_member(id) limit 1), c); exception when insufficient_privilege then ok := true; when others then ok := true; end;
  assert ok, 'balance of a foreign restaurant';
end $$;
reset role;

-- accountant: no points adjustments
select pg_temp.act((select user_id from public.memberships where email = 'accountant@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); c uuid := (select id from public.customers where restaurant_id = rid limit 1); begin
  begin
    insert into public.lg_points_txns (restaurant_id, customer_id, kind, wallet, points) values (rid, c, 'adjust', 'restaurant', 500);
    raise exception 'accountant adjusted points';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- platform admin: approves; approved ad goes live and becomes public
select pg_temp.act((select user_id from public.memberships where email = 'platform@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare a uuid; begin
  assert public.is_platform_admin(), 'platform admin';
  select id into a from public.lg_ad_campaigns where status = 'pending_review' limit 1;
  update public.lg_ad_campaigns set status = 'approved', review = '{"by":"platform"}' where id = a;
  assert (select status from public.lg_ad_campaigns where id = a) = 'approved', 'platform approves';
  update public.lg_ad_campaigns set status = 'live' where id = a;
  assert (select count(*) from public.lg_public_sponsored('search_top')) = 1, 'live ad is public';
end $$;
reset role;
select 'LOYALTY_GROWTH_TESTS_PASSED';
