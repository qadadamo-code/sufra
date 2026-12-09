-- Read-only diagnostic (Saqr 2026-12-07): the item «قهوة موظف» and its category. Changes nothing.
do $$
declare r record;
begin
  for r in select left(i.id::text, 8) id, i.name->>'ar' n, i.active, i.available, left(i.branch_id::text, 8) br, i.off_channels, i.hidden_on, left(i.category_id::text, 8) cat, c.name->>'ar' cn, c.active cact, left(c.branch_id::text, 8) cbr, i.created_at, i.updated_at
           from public.menu_items i left join public.menu_categories c on c.id = i.category_id where i.name->>'ar' like '%قهوة%' loop
    raise notice 'ITEM % "%" active=% avail=% br=% off=% hid=% cat=% "%" cact=% cbr=% created=% updated=%', r.id, r.n, r.active, r.available, r.br, r.off_channels, r.hidden_on, r.cat, r.cn, r.cact, r.cbr, r.created_at, r.updated_at;
  end loop;
  for r in select left(row_to_json(b)::text, 220) j from public.branches b loop
    raise notice 'BRANCH %', r.j;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
