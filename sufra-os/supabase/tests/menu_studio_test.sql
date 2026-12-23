-- 0171_menu_studio.sql: menu_views counters (RLS, no anon table access), guest_menu_hit validation, menu_stats grants.
do $$
declare
  rid uuid; slug text; cat text; itm text; n int;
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
  raise notice 'menu_studio: ok';
end $$;
