-- Read-only diagnostic (Saqr 2026-12-08): why the branch safe shows a balance against its nature. Changes nothing.
-- Logs account codes, link types and sums per entry source only (no names, no personal data).
do $$
declare r record;
begin
  for r in select a.code, a.parent_code, coalesce(a.link_type,'-') lt, a.kind, a.active,
                  coalesce(e.source_type,'manual') src, e.status,
                  count(*) n, sum(coalesce((l->>'debit')::numeric,0)) dr, sum(coalesce((l->>'credit')::numeric,0)) cr
           from public.fin_accounts a
           join public.fin_entries e on e.restaurant_id = a.restaurant_id
           cross join lateral jsonb_array_elements(e.lines) l
           where a.kind = 'cash' and l->>'account' = a.id::text
           group by 1,2,3,4,5,6,7 order by 1,6 loop
    raise notice 'ACC % parent=% link=% kind=% active=% src=% st=% n=% dr=% cr=%', r.code, r.parent_code, r.lt, r.kind, r.active, r.src, r.status, r.n, r.dr, r.cr;
  end loop;
  for r in select code, parent_code, coalesce(link_type,'-') lt, active from public.fin_accounts where kind = 'cash' order by code loop
    raise notice 'CASH % parent=% link=% active=%', r.code, r.parent_code, r.lt, r.active;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
