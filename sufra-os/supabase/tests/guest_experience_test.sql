-- 0125_guest_experience.sql: settings.guest column, waitlist table with RLS, public RPC grants + validation.
-- Run after migrations + seed: psql -v ON_ERROR_STOP=1 -f guest_experience_test.sql
do $$
declare
  slug text; r jsonb; ok boolean;
begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'settings' and column_name = 'guest') <> 'jsonb' then
    raise exception 'settings.guest missing or not jsonb';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.booking_waitlist'::regclass) then
    raise exception 'booking_waitlist RLS off';
  end if;
  if has_table_privilege('anon', 'public.booking_waitlist', 'select') or has_table_privilege('anon', 'public.booking_waitlist', 'insert') then
    raise exception 'anon can touch booking_waitlist directly';
  end if;
  if not has_function_privilege('anon', 'public.guest_experience_settings(text)', 'execute') then
    raise exception 'anon cannot read guest settings';
  end if;
  if (select prosecdef and array_to_string(proconfig, ',') in ('search_path=""', 'search_path=') from pg_proc where proname = 'guest_waitlist_join') is not true then
    raise exception 'guest_waitlist_join must be security definer with empty search_path';
  end if;

  select r2.slug into slug from public.restaurants r2 where r2.active limit 1;
  if slug is null then raise notice 'guest_experience: no seeded restaurant, skipping RPC checks'; return; end if;
  r := public.guest_experience_settings(slug);
  if jsonb_typeof(r) <> 'object' then raise exception 'settings not an object'; end if;
  r := public.guest_waitlist_join(slug, current_date + 1, 4, 'Test', '01012345678');
  if not (r->>'ok')::boolean then raise exception 'waitlist join failed'; end if;
  r := public.guest_waitlist_join(slug, current_date + 1, 4, 'Test', '01012345678');
  if not (r->>'repeat')::boolean then raise exception 'duplicate join not detected'; end if;
  ok := false;
  begin
    perform public.guest_waitlist_join(slug, current_date + 1, 4, 'Test', '12345');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'bad phone accepted'; end if;
  delete from public.booking_waitlist where phone = '01012345678';
  raise notice 'guest_experience: ok';
end $$;
