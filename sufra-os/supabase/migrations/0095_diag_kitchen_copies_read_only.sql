-- Read-only diagnostic (Saqr 2026-12-07): an order printed 3 times in the kitchen. Changes nothing.
do $$
declare r record;
begin
  for r in select o.number, left(o.id::text, 8) oid, count(*) n, count(distinct oi.fired_at) fires, min(oi.fired_at) f1, max(oi.fired_at) f2
           from public.order_items oi join public.orders o on o.id = oi.order_id
           where oi.fired_at > now() - interval '4 hours' group by o.number, o.id having count(distinct oi.fired_at) > 1 order by max(oi.fired_at) desc limit 15 loop
    raise notice 'MULTIFIRE order=% id=% lines=% fires=% first=% last=%', r.number, r.oid, r.n, r.fires, r.f1, r.f2;
  end loop;
  for r in select a.entity_id, count(*) n, min(a.created_at) t1, max(a.created_at) t2, string_agg(coalesce(left(a.actor_id::text,8),'-'), ',') who
           from public.audit_log a where a.action in ('order.send','order.resend') and a.created_at > now() - interval '4 hours'
           group by a.entity_id having count(*) > 1 order by max(a.created_at) desc limit 15 loop
    raise notice 'SENDS check=% n=% first=% last=% actors=%', left(r.entity_id, 8), r.n, r.t1, r.t2, r.who;
  end loop;
  for r in select kind, printer_id, status, count(*) n, max(created_at) last from public.print_jobs where created_at > now() - interval '4 hours' group by 1,2,3 loop
    raise notice 'JOBS kind=% printer=% status=% n=% last=%', r.kind, r.printer_id, r.status, r.n, r.last;
  end loop;
  for r in select left(payload::text, 160) p, copies, created_at from public.print_jobs where kind = 'kitchen' and created_at > now() - interval '2 hours' order by created_at desc limit 12 loop
    raise notice 'KJOB copies=% at=% %', r.copies, r.created_at, r.p;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
