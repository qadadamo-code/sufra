-- Westeros OS — قراءة بس للتشخيص (Saqr 2026-12-04: «توصيل» والطلبات المفتوحة بترجع فاتورة محلي فاضية).
-- Prints the latest checks (client opened_at vs server change time, status, lines) and how each void happened.
-- Reads only: no row, table or function changes.
do $$
declare r record;
begin
  raise notice 'server now %', now();
  for r in
    select c.id, c.status, c.opened_at, c.closed_at, c.created_at,
           (select min(l.created_at) from change_log l where l.table_name = 'checks' and l.row_id = c.id and l.op = 'I') as srv_insert,
           (select count(*) from orders o join order_items i on i.order_id = o.id where o.check_id = c.id) as lines,
           (select string_agg(o.number::text || ':' || o.mode || ':' || o.status, ',') from orders o where o.check_id = c.id) as ords,
           (select l.created_at::text || ' tx' || l.txid || ' src ' || l.source || ' by ' || coalesce(l.actor_user::text, '-')
              from change_log l where l.table_name = 'checks' and l.row_id = c.id and l.op = 'U' and l.after->>'status' = 'void' order by l.id limit 1) as voided
      from checks c
     where c.created_at > now() - interval '6 hours' or c.opened_at > now() - interval '6 hours'
     order by c.opened_at desc limit 25
  loop
    raise notice 'check % st=% opened=% srv_ins=% skew_s=% closed=% lines=% orders=% void=%', left(r.id::text, 8), r.status, r.opened_at, r.srv_insert,
      round(extract(epoch from (r.srv_insert - r.opened_at))), r.closed_at, r.lines, r.ords, r.voided;
  end loop;
end $$;
