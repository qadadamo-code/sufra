-- Read only: prints the option groups and options of the Mondial beef burger to the run log, to find why its
-- Double Beef option cannot be picked (Saqr 2026-11-28). Changes nothing.
do $$
declare r record;
begin
  for r in
    select i.id as item_id, i.name->>'ar' as item, i.branch_id, g.id as gid, g.name->>'ar' as grp, g.min, g.max,
           m.id as mid, m.name->>'en' as opt, m.price, m.available, m.min_qty, m.max_qty, m.side_option_id, m.menu_item_id
      from public.menu_items i
      left join public.modifier_groups g on g.id = any(i.modifier_group_ids)
      left join public.modifiers m on m.group_id = g.id
     where i.name->>'ar' like '%مونديال%'
     order by i.name->>'ar', g.sort, m.sort
  loop
    raise notice 'ITEM % [%] br=% | GROUP % [%] min=% max=% | OPT % [%] price=% avail=% qty=%..% side=% mi=%',
      r.item, r.item_id, r.branch_id, r.grp, r.gid, r.min, r.max, r.opt, r.mid, r.price, r.available, r.min_qty, r.max_qty, r.side_option_id, r.menu_item_id;
  end loop;
  for r in select x from public.mfg_settings s, jsonb_array_elements(coalesce(s.lists->'sideOptions','[]'::jsonb)) x where x->>'name' ilike '%double%' or x->>'name' ilike '%triple%'
  loop
    raise notice 'SIDE %', r.x;
  end loop;
end $$;
