-- Loyalty & Growth checks (0150_loyalty_growth.sql). Run by supabase/tests/loyalty_growth_run.sh after all migrations + seed.sql.
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

-- structure: RLS on, definer functions pinned to an empty search_path, anon has no table access
do $$ begin
  if not (select relrowsecurity from pg_class where oid = 'public.lg_docs'::regclass) then raise exception 'RLS off on lg_docs'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.lg_ad_events'::regclass) then raise exception 'RLS off on lg_ad_events'; end if;
  if has_table_privilege('anon', 'public.lg_docs', 'select') or has_table_privilege('anon', 'public.lg_docs', 'insert') then raise exception 'anon can touch lg_docs'; end if;
  if has_table_privilege('anon', 'public.lg_ad_events', 'insert') or has_table_privilege('authenticated', 'public.lg_ad_events', 'insert') then raise exception 'clients can write ad events'; end if;
  if exists (select 1 from pg_proc where proname in ('lg_member_balance','lg_docs_guard','lg_public_sponsored','lg_record_ad_event') and (not prosecdef or array_to_string(proconfig, ',') not in ('search_path=""', 'search_path='))) then
    raise exception 'lg_* definer functions must pin search_path to empty';
  end if;
  if has_function_privilege('anon', 'public.lg_member_balance(uuid, text)', 'execute') then raise exception 'anon can read balances'; end if;
  if has_function_privilege('anon', 'public.lg_record_ad_event(text, text, text)', 'execute') then raise exception 'anon can record ad events directly'; end if;
end $$;

-- fixtures (as the migration owner)
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek');
  other uuid := (select id from public.restaurants where slug <> 'sufra-zamalek' order by slug limit 1);
  today text := (now() at time zone 'Africa/Cairo')::date::text;
  later text := ((now() at time zone 'Africa/Cairo')::date + 30)::text;
begin
  insert into public.lg_docs (restaurant_id, kind, key, customer_id, data) values
    (rid, 'txn', 'pt-1', 'mem-1', jsonb_build_object('id','pt-1','kind','earn','wallet','restaurant','points',35,'checkId','chk-1','rule','spend','customerId','mem-1')),
    (rid, 'txn', 'pt-2', 'mem-1', jsonb_build_object('id','pt-2','kind','earn','wallet','network','points',10,'checkId','chk-1','rule','spend','customerId','mem-1')),
    (rid, 'txn', 'pt-3', 'mem-1', jsonb_build_object('id','pt-3','kind','earn','wallet','restaurant','points',20,'checkId','chk-2','rule','spend','customerId','mem-1','lockedUntil', (now() + interval '1 day')::text));
  insert into public.lg_docs (restaurant_id, kind, key, status, data) values
    (rid, 'ad', 'ad-a', 'pending_review', jsonb_build_object('id','ad-a','status','pending_review','slug','sufra-zamalek','placement','search_top','bidModel','cpc','bid',300000,'dailyBudget',15000000,'startsOn',today,'endsOn',later,'creative',jsonb_build_object('headline',jsonb_build_object('ar','مشويات طازة','en','Fresh grills')),'targeting','{}'::jsonb));
  if other is not null then
    insert into public.lg_docs (restaurant_id, kind, key, customer_id, data) values (other, 'txn', 'pt-o', 'mem-o', jsonb_build_object('kind','earn','wallet','restaurant','points',99,'customerId','mem-o'));
  end if;
  -- one earn per check / wallet / rule
  begin
    insert into public.lg_docs (restaurant_id, kind, key, customer_id, data) values (rid, 'txn', 'pt-dup', 'mem-1', jsonb_build_object('kind','earn','wallet','restaurant','points',35,'checkId','chk-1','rule','spend'));
    raise exception 'double earn accepted';
  exception when unique_violation then null; end;
  -- status column must mirror data.status for ads
  begin
    insert into public.lg_docs (restaurant_id, kind, key, status, data) values (rid, 'ad', 'ad-bad', 'draft', '{"status":"live"}');
    raise exception 'ad status mismatch accepted';
  exception when invalid_parameter_value then null; end;
end $$;

-- anon: nothing but the public sponsored feed
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform 1 from public.lg_docs limit 1; raise exception 'anon read lg_docs!'; exception when insufficient_privilege then null; end;
  begin perform public.lg_member_balance(gen_random_uuid(), 'x'); raise exception 'anon balance!'; exception when insufficient_privilege then null; end;
  assert (select count(*) from public.lg_public_sponsored('search_top')) = 0, 'pending ad must not be public';
end $$;
reset role;

-- owner: own restaurant only; balance excludes locked points; cannot approve its own ad; ledger is append-only
select pg_temp.act((select user_id from public.memberships where email = 'owner@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); a uuid; ok boolean := false; begin
  assert (select count(*) from public.lg_docs where not public.is_member(restaurant_id)) = 0, 'owner sees only own docs';
  assert (select available from public.lg_member_balance(rid, 'mem-1') where wallet = 'restaurant') = 35, 'available excludes locked';
  assert (select pending from public.lg_member_balance(rid, 'mem-1') where wallet = 'restaurant') = 20, 'pending = locked';
  begin update public.lg_docs set data = data || '{"points": 9999}' where restaurant_id = rid and kind = 'txn'; exception when insufficient_privilege then ok := true; end;
  assert ok, 'points ledger rewritten';
  ok := false;
  begin delete from public.lg_docs where restaurant_id = rid and kind = 'txn'; exception when insufficient_privilege then ok := true; end;
  assert ok, 'points ledger deleted';
  -- normal documents are editable
  insert into public.lg_docs (restaurant_id, kind, key, data) values (rid, 'settings', 'settings', '{"points":{"earnPoints":2}}');
  update public.lg_docs set data = '{"points":{"earnPoints":3}}' where restaurant_id = rid and kind = 'settings';
  assert (select (data->'points'->>'earnPoints')::int from public.lg_docs where restaurant_id = rid and kind = 'settings') = 3, 'settings update';
  select id into a from public.lg_docs where restaurant_id = rid and kind = 'ad' and key = 'ad-a';
  ok := false;
  begin update public.lg_docs set status = 'approved', data = jsonb_set(data, '{status}', '"approved"') where id = a; exception when insufficient_privilege then ok := true; end;
  assert ok, 'owner approved own ad';
  ok := false;
  begin update public.lg_docs set status = 'live', data = jsonb_set(data, '{status}', '"live"') where id = a; exception when insufficient_privilege then ok := true; end;
  assert ok, 'owner put an unapproved ad live';
  ok := false;
  begin insert into public.lg_docs (restaurant_id, kind, key, status, data) values (rid, 'ad', 'ad-live', 'live', '{"status":"live"}'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'owner inserted a live ad';
  ok := false;
  begin perform public.lg_member_balance((select id from public.restaurants where not public.is_member(id) limit 1), 'mem-o'); exception when others then ok := true; end;
  assert ok, 'balance of a foreign restaurant';
end $$;
reset role;

-- accountant: no points adjustments
select pg_temp.act((select user_id from public.memberships where email = 'accountant@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare rid uuid := (select id from public.restaurants where slug = 'sufra-zamalek'); begin
  begin
    insert into public.lg_docs (restaurant_id, kind, key, customer_id, data) values (rid, 'txn', 'pt-adj', 'mem-1', '{"kind":"adjust","wallet":"restaurant","points":500}');
    raise exception 'accountant adjusted points';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- platform admin: approves; approved ad goes live and becomes public; events are recorded server-side only
select pg_temp.act((select user_id from public.memberships where email = 'platform@sufra.demo' limit 1)) \g /dev/null
set role authenticated;
do $$ declare a uuid; begin
  assert public.is_platform_admin(), 'platform admin';
  assert (select count(*) from public.lg_docs where kind = 'txn') = 0 or (select bool_and(public.is_member(restaurant_id)) from public.lg_docs where kind = 'txn'), 'platform admin does not read other restaurants'' points';
  select id into a from public.lg_docs where kind = 'ad' and key = 'ad-a';
  update public.lg_docs set status = 'approved', data = jsonb_set(data, '{status}', '"approved"') where id = a;
  assert (select status from public.lg_docs where id = a) = 'approved', 'platform approves';
  update public.lg_docs set status = 'live', data = jsonb_set(data, '{status}', '"live"') where id = a;
  assert (select count(*) from public.lg_public_sponsored('search_top')) = 1, 'live ad is public';
  -- security: public fields only (no bid, budget, spend, targeting or stats), fixed label, server rank
  assert pg_get_function_result('public.lg_public_sponsored(text,text,text,text)'::regprocedure) !~ '(bid|budget|spent|targeting|impressions|clicks|bookings|starts_on|ends_on)',
    'public feed leaks: ' || pg_get_function_result('public.lg_public_sponsored(text,text,text,text)'::regprocedure);
  assert (select label->>'en' from public.lg_public_sponsored('search_top')) = 'Sponsored', 'label';
  assert (select rank from public.lg_public_sponsored('search_top')) = 1, 'rank';
  assert (select headline->>'en' from public.lg_public_sponsored('search_top')) = 'Fresh grills', 'creative text';
end $$;
reset role;

do $$ begin
  perform public.lg_record_ad_event('ad-a', 'sufra-zamalek', 'impression');
  perform public.lg_record_ad_event('ad-a', 'sufra-zamalek', 'click');
  assert (select impressions + clicks from public.lg_ad_events where ad_id = 'ad-a') = 2, 'events counted';
  begin perform public.lg_record_ad_event('ad-a', 'other-slug', 'click'); raise exception 'event for a wrong slug'; exception when invalid_parameter_value then null; end;
end $$;
select 'LOYALTY_GROWTH_TESTS_PASSED';
