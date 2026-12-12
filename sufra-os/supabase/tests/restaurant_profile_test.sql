-- 0115_restaurant_profile.sql: the profile column exists and is jsonb; the per-device day-close index exists;
-- the unsent-bill delete policies exist. Run after migrations: psql -v ON_ERROR_STOP=1 -f restaurant_profile_test.sql
do $$
begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'settings' and column_name = 'profile') <> 'jsonb' then
    raise exception 'settings.profile missing or not jsonb';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'staff_requests_dayclose_device') then
    raise exception 'staff_requests_dayclose_device missing';
  end if;
  if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'staff_requests_dayclose') then
    raise exception 'old branch-wide dayclose index still there';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'orders' and policyname = 'orders_delete_unsent') then
    raise exception 'orders_delete_unsent missing';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'checks' and policyname = 'checks_delete_unsent') then
    raise exception 'checks_delete_unsent missing';
  end if;
  raise notice 'restaurant_profile: ok';
end $$;
