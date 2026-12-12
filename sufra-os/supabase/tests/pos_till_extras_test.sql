-- 0117_pos_till_extras.sql: the new columns exist with the right types and the fx pair check holds.
do $$
begin
  if (select data_type from information_schema.columns where table_schema='public' and table_name='menu_items' and column_name='open_price') <> 'boolean' then raise exception 'menu_items.open_price'; end if;
  if (select data_type from information_schema.columns where table_schema='public' and table_name='payments' and column_name='rounding') <> 'bigint' then raise exception 'payments.rounding'; end if;
  if (select data_type from information_schema.columns where table_schema='public' and table_name='payments' and column_name='fx_rate') <> 'numeric' then raise exception 'payments.fx_rate'; end if;
  if (select data_type from information_schema.columns where table_schema='public' and table_name='checks' and column_name='loyalty') <> 'jsonb' then raise exception 'checks.loyalty'; end if;
  if not exists (select 1 from pg_constraint where conname = 'payments_fx_pair') then raise exception 'payments_fx_pair missing'; end if;
  raise notice 'pos_till_extras: ok';
end $$;
