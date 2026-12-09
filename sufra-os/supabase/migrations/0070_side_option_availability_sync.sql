-- خيار دبل بيف في مونديال (Saqr 2026-11-28): the side option is on in الخيارات الجانبية, but its copies on some items
-- stayed off, because switching a side option on or off reached only the menu of the branch open on the screen.
-- Options whose side option is on are switched back on. Nothing else changes.
do $$
declare n int;
begin
  update public.modifiers m
     set available = true
    from public.mfg_settings s, jsonb_array_elements(coalesce(s.lists->'sideOptions', '[]'::jsonb)) o
   where s.restaurant_id = m.restaurant_id
     and m.side_option_id = o->>'id'
     and coalesce((o->>'available')::boolean, true)
     and not m.available;
  get diagnostics n = row_count;
  raise notice 'options switched back on: %', n;
end $$;
