-- Read-only report (Saqr 2026-12-03): open checks that were voided between 15:20 and 16:15 UTC today, with what they
-- held, so the ones the cashier screen voided by mistake can be found. Changes nothing.
select l.row_id as check_id,
       to_char(l.created_at, 'HH24:MI:SS') as voided_at_utc,
       l.before ->> 'status' as was,
       (select string_agg(o.number::text, ',') from public.orders o where o.check_id = l.row_id) as order_numbers,
       (select b.name ->> 'ar' from public.branches b where b.id = (l.before ->> 'branch_id')::uuid) as branch,
       (select count(*) from public.order_items i join public.orders o on o.id = i.order_id where o.check_id = l.row_id and i.status <> 'void') as live_items,
       (select count(*) from public.change_log d where d.table_name = 'order_items' and d.op = 'D'
          and d.created_at between '2026-12-03 15:20:00+00' and '2026-12-03 16:15:00+00'
          and (d.before ->> 'order_id')::uuid in (select o.id from public.orders o where o.check_id = l.row_id)) as deleted_items,
       l.before ->> 'total' as total
from public.change_log l
where l.table_name = 'checks' and l.op = 'U'
  and l.created_at between '2026-12-03 15:20:00+00' and '2026-12-03 16:15:00+00'
  and l.before ->> 'status' in ('open', 'bill_requested') and l.after ->> 'status' = 'void'
order by l.created_at;
