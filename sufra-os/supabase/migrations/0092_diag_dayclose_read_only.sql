-- Read-only diagnostic (Saqr 2026-12-06): day closes, shifts and receipts since 2026-12-04. Changes nothing.
do $$
declare r record;
begin
  for r in select left(id::text, 8) id, branch_id, data->>'day' d, data->>'fromAt' f, data->>'toAt' t, data->>'auto' a, created_at from public.staff_requests where kind = 'dayclose' order by created_at loop
    raise notice 'CLOSE % br=% day=% from=% to=% auto=% at=%', r.id, left(r.branch_id::text, 8), r.d, r.f, r.t, r.a, r.created_at;
  end loop;
  for r in select left(id::text, 8) id, left(branch_id::text, 8) b, device, status, opened_at, closed_at from public.shifts where opened_at > '2026-12-04' order by opened_at loop
    raise notice 'SHIFT % br=% % % open=% closed=%', r.id, r.b, r.device, r.status, r.opened_at, r.closed_at;
  end loop;
  for r in select date_trunc('hour', issued_at) h, count(*) n from public.receipts where issued_at > '2026-12-04' group by 1 order by 1 loop
    raise notice 'RCPT % n=%', r.h, r.n;
  end loop;
  for r in select status, count(*) n, min(opened_at) mn from public.checks where status in ('open','bill_requested') group by 1 loop
    raise notice 'OPEN % n=% oldest=%', r.status, r.n, r.mn;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
