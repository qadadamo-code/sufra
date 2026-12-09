-- Westeros OS — قراءة بس للتشخيص (Saqr 2026-12-04 22:35: كل الصفحات معلقة). Prints connections and slow queries.
-- Reads only: no row, table or function changes.
do $$
declare r record;
begin
  raise notice 'server now %', now();
  for r in select state, count(*) n from pg_stat_activity group by state loop
    raise notice 'conn state=% n=%', r.state, r.n;
  end loop;
  for r in select pid, state, now() - query_start as age, wait_event_type, left(regexp_replace(query, '\s+', ' ', 'g'), 220) q
             from pg_stat_activity where state <> 'idle' and pid <> pg_backend_pid() order by query_start limit 15 loop
    raise notice 'busy pid=% st=% age=% wait=% q=%', r.pid, r.state, r.age, r.wait_event_type, r.q;
  end loop;
  for r in select table_name, count(*) n from change_log where created_at > now() - interval '20 minutes' group by 1 order by 2 desc limit 10 loop
    raise notice 'writes 20m % = %', r.table_name, r.n;
  end loop;
end $$;
