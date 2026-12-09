-- Read-only diagnostic (Saqr 2026-12-09 13:29): a bill sent from the cashier on an employee's account does not show on his account.
-- Changes nothing. Logs statuses, amounts and flags only (no names, no PIN data).
do $$
declare r record;
begin
  for r in select s.id, s.status, s.amount, s.created_at, s.updated_at, (s.data->>'finEmployeeId') is not null and s.data->>'finEmployeeId' <> '' hasfin,
                  s.data->>'paymentId' is not null haspay, s.check_id
           from public.staff_requests s where s.kind = 'request' and s.created_at > now() - interval '8 hours' order by s.created_at loop
    raise notice 'REQ % st=% amt=% at=% upd=% hasFinEmp=% hasPay=%', left(r.id::text, 8), r.status, r.amount, r.created_at, r.updated_at, r.hasfin, r.haspay;
    for r in select c.status cst, c.total, c.paid,
                    (select count(*) from public.payments p where p.check_id = c.id and p.method = 'employee') npay,
                    (select string_agg(rc.kind || ':' || coalesce(sh.status, 'noshift') || ':' || coalesce(sh.closed_at::text, '-'), ',') from public.receipts rc left join public.shifts sh on sh.id = rc.shift_id where rc.check_id = c.id) rcpt
             from public.checks c where c.id = r.check_id loop
      raise notice '  CHECK st=% total=% paid=% empPayments=% receipts=%', r.cst, r.total, r.paid, r.npay, r.rcpt;
    end loop;
  end loop;
  for r in select data->>'startDate' sd, data->>'simple' simple from public.fin_settings loop
    raise notice 'FIN startDate=% simple=%', r.sd, r.simple;
  end loop;
  for r in select status, count(*) n, max(updated_at) last from public.fin_docs where kind = 'sales-day' group by 1 loop
    raise notice 'SALESDAY st=% n=% last=%', r.status, r.n, r.last;
  end loop;
  for r in select status, count(*) n, max(closed_at) last from public.shifts where opened_at > now() - interval '3 days' group by 1 loop
    raise notice 'SHIFTS st=% n=% lastClose=%', r.status, r.n, r.last;
  end loop;
  for r in select count(*) n from public.fin_accounts where link_type = 'employee' loop raise notice 'EMPACC n=%', r.n; end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
