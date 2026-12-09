-- Read-only diagnostic (Saqr 2026-12-09 19:02): an old print station still shows as working after he deleted it, and the
-- Android tablet made a station does not print. Changes nothing. Logs ids, branches, times and statuses only.
do $$
declare r record;
begin
  for r in select left(id::text, 8) id, left(coalesce(branch_id::text, '-'), 8) br, os, created_at, last_seen, now() - last_seen ago from public.print_stations order by created_at loop
    raise notice 'STATION % br=% os=% created=% seen=% ago=%', r.id, r.br, r.os, r.created_at, r.last_seen, r.ago;
  end loop;
  for r in select left(coalesce(branch_id::text, '-'), 8) br, status, kind, count(*) n, max(created_at) last, max(updated_at) upd from public.print_jobs where created_at > now() - interval '6 hours' group by 1, 2, 3 order by 1, 2 loop
    raise notice 'JOBS br=% st=% kind=% n=% last=% upd=%', r.br, r.status, r.kind, r.n, r.last, r.upd;
  end loop;
  for r in select key, left(coalesce(value->>'stationHostId', '-'), 8) host from public.mfg_settings m, jsonb_each(case when jsonb_typeof(m.lists->'printingByBranch') = 'object' then m.lists->'printingByBranch' else '{}'::jsonb end) loop
    raise notice 'PRINTSET br=% host=%', left(r.key, 8), r.host;
  end loop;
  for r in select lists->'printing'->>'stationOn' son, lists->'printing'->>'stationHostId' host from public.mfg_settings loop
    raise notice 'PRINTROOT on=% host=%', r.son, left(coalesce(r.host, '-'), 8);
  end loop;
  for r in select left(id::text, 8) id, left(coalesce(branch_id::text, '-'), 8) br, status, data->>'deviceKind' k, data->>'os' os, updated_at from public.staff_requests where kind = 'device' and status <> 'cancelled' order by created_at loop
    raise notice 'DEVICE % br=% st=% kind=% os=% upd=%', r.id, r.br, r.status, r.k, r.os, r.updated_at;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
