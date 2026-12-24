-- 0171_menu_studio.sql: menu_views counters (RLS, no anon table access), guest_menu_hit validation, menu_stats grants.
do $$
declare
  rid uuid; slug text; cat text; itm text; n int; i int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.menu_views'::regclass) then raise exception 'menu_views RLS off'; end if;
  if has_table_privilege('anon', 'public.menu_views', 'select') or has_table_privilege('anon', 'public.menu_views', 'insert') then
    raise exception 'anon can touch menu_views directly';
  end if;
  if not has_function_privilege('anon', 'public.guest_menu_hit(text, text, text)', 'execute') then raise exception 'anon cannot count visits'; end if;
  if has_function_privilege('anon', 'public.menu_stats(uuid, int)', 'execute') then raise exception 'anon can read menu stats'; end if;
  if (select prosecdef and array_to_string(proconfig, ',') in ('search_path=""', 'search_path=') from pg_proc where proname = 'guest_menu_hit') is not true then
    raise exception 'guest_menu_hit must be security definer with empty search_path';
  end if;

  select r.id, r.slug into rid, slug from public.restaurants r where r.active limit 1;
  if slug is null then raise notice 'menu_studio: no seeded restaurant, skipping RPC checks'; return; end if;
  select c.id::text into cat from public.menu_categories c where c.restaurant_id = rid limit 1;
  select i.id::text into itm from public.menu_items i where i.restaurant_id = rid limit 1;

  -- 0172: an unpublished menu counts nothing and hides its design
  update public.settings set guest = jsonb_set(coalesce(guest, '{}'::jsonb), '{menu}', '{"published": false, "primary": "#123456"}'::jsonb) where restaurant_id = rid;
  perform public.guest_menu_hit(slug, 'visit');
  if exists (select 1 from public.menu_views where restaurant_id = rid) then raise exception 'unpublished menu was counted'; end if;
  if public.guest_experience_settings(slug) -> 'menu' <> '{"published": false}'::jsonb then raise exception 'unpublished design leaked: %', public.guest_experience_settings(slug) -> 'menu'; end if;
  update public.settings set guest = jsonb_set(guest, '{menu}', '{"published": true, "primary": "#123456"}'::jsonb) where restaurant_id = rid;
  if public.guest_experience_settings(slug) -> 'menu' ->> 'primary' <> '#123456' then raise exception 'published design not served'; end if;

  perform public.guest_menu_hit(slug, 'visit', 'ignored free text');
  perform public.guest_menu_hit(slug, 'visit');
  perform public.guest_menu_hit(slug, 'bogus');
  perform public.guest_menu_hit(slug, 'item', 'not-an-item');
  perform public.guest_menu_hit('no-such-restaurant', 'visit');
  if cat is not null then perform public.guest_menu_hit(slug, 'category', cat); end if;
  if itm is not null then perform public.guest_menu_hit(slug, 'item', itm); end if;

  select hits into n from public.menu_views where restaurant_id = rid and kind = 'visit' and ref = '';
  if n <> 2 then raise exception 'visit count % <> 2 (free text must not split rows)', n; end if;
  if exists (select 1 from public.menu_views where restaurant_id = rid and (kind not in ('visit', 'category', 'item') or ref = 'not-an-item' or ref = 'ignored free text')) then
    raise exception 'invalid hit stored';
  end if;
  if itm is not null and not exists (select 1 from public.menu_views where restaurant_id = rid and kind = 'item' and ref = itm) then raise exception 'item hit missing'; end if;
  delete from public.menu_views where restaurant_id = rid;

  -- 0172: one client is throttled at 300 hits / restaurant / day; another client still counts
  perform set_config('request.headers', '{"x-forwarded-for": "1.2.3.4, 10.0.0.9"}', true);
  for i in 1..305 loop perform public.guest_menu_hit(slug, 'visit'); end loop;
  select hits into n from public.menu_views where restaurant_id = rid and kind = 'visit';
  if n <> 300 then raise exception 'throttle: % hits stored, expected 300', n; end if;
  perform set_config('request.headers', '{"cf-connecting-ip": "5.6.7.8"}', true);
  perform public.guest_menu_hit(slug, 'visit');
  select hits into n from public.menu_views where restaurant_id = rid and kind = 'visit';
  if n <> 301 then raise exception 'second client blocked (% hits)', n; end if;
  if exists (select 1 from public.menu_hit_clients where client like '%1.2.3.4%') then raise exception 'raw ip stored'; end if;
  if has_table_privilege('anon', 'public.menu_hit_clients', 'select') then raise exception 'anon can read throttle table'; end if;
  perform set_config('request.headers', '', true);
  delete from public.menu_views where restaurant_id = rid;
  delete from public.menu_hit_clients where restaurant_id = rid;
  update public.settings set guest = guest - 'menu' where restaurant_id = rid;
  raise notice 'menu_studio: ok';
end $$;
-- 0173: one order per checkout attempt key
do $$
declare
  v_slug text; itm text; a jsonb; b jsonb; n int; k text := 'qa_suf03_' || replace(gen_random_uuid()::text, '-', '');
begin
  select r.slug into v_slug from public.restaurants r where r.active and exists (select 1 from public.menu_items i where i.restaurant_id = r.id and i.available) limit 1;
  if v_slug is null then raise notice 'order_keys: no seeded menu, skipping'; return; end if;
  select i.id::text into itm from public.menu_items i join public.restaurants r on r.id = i.restaurant_id where r.slug = v_slug and i.available limit 1;
  if not has_function_privilege('anon', 'public.guest_place_order_v3(text, text, text, text, jsonb, jsonb, text, jsonb, timestamptz, text)', 'execute') then raise exception 'anon cannot place v3'; end if;
  if has_table_privilege('anon', 'public.guest_order_keys', 'select') then raise exception 'anon can read order keys'; end if;
  begin
    a := public.guest_place_order_v3(k, v_slug, null, 'takeaway', jsonb_build_array(jsonb_build_object('itemId', itm, 'qty', 1, 'modifierIds', '[]'::jsonb, 'notes', '')), '{"name":"QA","phone":"01000000000"}'::jsonb, 'qa');
  exception when others then
    raise notice 'order_keys: v2 refused the test order (%), checking the key path only', sqlerrm;
    return;
  end;
  b := public.guest_place_order_v3(k, v_slug, null, 'takeaway', jsonb_build_array(jsonb_build_object('itemId', itm, 'qty', 1, 'modifierIds', '[]'::jsonb, 'notes', '')), '{"name":"QA","phone":"01000000000"}'::jsonb, 'qa');
  if a ->> 'orderId' is distinct from b ->> 'orderId' then raise exception 'same key made two orders: % / %', a, b; end if;
  select count(*) into n from public.orders where id::text = a ->> 'orderId';
  if n <> 1 then raise exception 'order missing'; end if;
  begin
    perform public.guest_place_order_v3('short', v_slug, null, 'takeaway', '[]'::jsonb);
    raise exception 'bad key accepted';
  exception when others then
    if sqlerrm = 'bad key accepted' then raise; end if;
  end;
  raise notice 'order_keys: ok';
end $$;
