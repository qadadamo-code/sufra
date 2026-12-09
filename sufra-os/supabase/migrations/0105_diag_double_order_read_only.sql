-- Read-only diagnostic (Saqr 2026-12-08 15:32): one bill printed twice in the kitchen as orders 20 and 21 on two channels.
-- Changes nothing. Logs ids, times, statuses, channels and item names only (no people, no PIN data).
do $$
declare r record; l record;
begin
  for r in select o.id, o.number, o.check_id, o.channel_id, o.source, o.mode, o.status, o.device, o.opened_at, o.created_at, o.updated_at, c.status cst, c.receipt_no, c.total, c.created_at cat
           from public.orders o left join public.checks c on c.id = o.check_id
           where o.created_at > now() - interval '10 hours' and o.number between 17 and 24 order by o.created_at loop
    raise notice 'ORD #% id=% chk=% ch=% src=% mode=% st=% dev=% at=% upd=% | chk st=% rcpt=% tot=% cat=%', r.number, left(r.id::text,8), left(r.check_id::text,8), left(coalesce(r.channel_id::text,'-'),12), r.source, r.mode, r.status, r.device, r.created_at, r.updated_at, r.cst, r.receipt_no, r.total, r.cat;
    for l in select left(id::text,8) id, name->>'ar' n, qty, status, fired_at, created_at from public.order_items where order_id = r.id order by created_at loop
      raise notice '   LINE % "%" q=% st=% fired=% at=%', l.id, l.n, l.qty, l.status, l.fired_at, l.created_at;
    end loop;
    for l in select created_at, action, left(coalesce(data::text,''),160) d from public.audit_log where entity_id in (r.check_id::text, r.id::text) order by created_at loop
      raise notice '   AUD % % %', l.created_at, l.action, l.d;
    end loop;
  end loop;
  for r in select created_at, status, left(printer_id,8) p, payload->>'orderId' oid, payload->>'number' num from public.print_jobs
           where kind = 'kitchen' and created_at > now() - interval '10 hours' order by created_at desc limit 12 loop
    raise notice 'JOB % % p=% order=% num=%', r.created_at, r.status, r.p, left(coalesce(r.oid,'-'),8), r.num;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
