-- Westeros OS — قراءة بس للتشخيص (Saqr 2026-12-04 22:38: فئة جديدة وأصناف جديدة قبل ما السيستم يعلق).
-- Prints the newest menu categories and items exactly as saved. Reads only.
do $$
declare r record;
begin
  for r in select row_to_json(c)::text j from menu_categories c order by updated_at desc limit 3 loop
    raise notice 'CAT %', left(r.j, 1500);
  end loop;
  for r in select row_to_json(i)::text j from menu_items i order by updated_at desc limit 9 loop
    raise notice 'ITEM %', left(r.j, 1800);
  end loop;
  for r in select table_name, op, row_id, created_at from change_log where created_at > now() - interval '45 minutes' and table_name in ('menu_items','menu_categories','mfg_settings') order by id loop
    raise notice 'LOG % % % %', r.created_at, r.table_name, r.op, r.row_id;
  end loop;
end $$;
