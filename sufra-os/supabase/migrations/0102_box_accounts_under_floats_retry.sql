-- Retry of 0101 (Saqr 2026-12-08 12:18): the links were still the defaults (no stored cash.floats), so fall back to 110103.
-- Moves only device box accounts (link_type 'posDevice') that have no journal lines yet; entries point to the account id, so nothing else changes.
do $$
declare a record; parent text; n int; next_code text; s text;
begin
  for a in select * from public.fin_accounts where link_type = 'posDevice' loop
    select coalesce((select data->'links'->>'cash.floats' from public.fin_settings where restaurant_id = a.restaurant_id), '110103') into parent;
    if not exists (select 1 from public.fin_accounts where restaurant_id = a.restaurant_id and code = parent) then continue; end if;
    if parent is null or a.parent_code = parent then continue; end if;
    if exists (select 1 from public.fin_entries e, jsonb_array_elements(e.lines) l where e.restaurant_id = a.restaurant_id and l->>'account' = a.id::text) then continue; end if;
    select coalesce(max(substring(code from length(parent) + 1)::int), 0) into n from public.fin_accounts
      where restaurant_id = a.restaurant_id and parent_code = parent and code ~ ('^' || parent || '\d+$');
    next_code := parent || lpad((n + 1)::text, 2, '0');
    update public.fin_accounts set code = next_code, parent_code = parent, updated_at = now() where id = a.id;
    raise notice 'MOVED box account to %', next_code;
  end loop;
end $$;
