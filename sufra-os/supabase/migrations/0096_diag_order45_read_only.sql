-- Read-only diagnostic (Saqr 2026-12-08): order 45 of 07/12 printed in pieces in the kitchen. Changes nothing.
do $$
declare r record; oid uuid;
begin
  select id into oid from public.orders where number::text = '45' and created_at > '2026-12-07' and created_at < '2026-12-08' order by created_at desc limit 1;
  raise notice 'ORDER %', oid;
  for r in select left(id::text,8) id, name->>'ar' n, qty, status, fired_at, created_at, updated_at from public.order_items where order_id = oid order by created_at loop
    raise notice 'LINE % "%" q=% st=% fired=% created=% upd=%', r.id, r.n, r.qty, r.status, r.fired_at, r.created_at, r.updated_at;
  end loop;
  for r in select created_at, status, left(printer_id,8) p, left(payload->>'at',23) at, payload->'alert' al, (select string_agg(x->>'name', ' + ') from jsonb_array_elements(payload->'lines') x) ls
           from public.print_jobs where kind='kitchen' and payload->>'orderId' = oid::text order by created_at loop
    raise notice 'JOB % % p=% at=% alert=% lines=%', r.created_at, r.status, r.p, r.at, r.al, r.ls;
  end loop;
  for r in select created_at, action, data from public.audit_log where entity_id in (select check_id::text from public.orders where id = oid) order by created_at loop
    raise notice 'AUDIT % % %', r.created_at, r.action, r.data;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
