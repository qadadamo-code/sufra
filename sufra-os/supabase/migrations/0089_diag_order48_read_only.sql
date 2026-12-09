-- Westeros OS — قراءة بس للتشخيص (Saqr 2026-12-04 23:46: أوردر 48 مدفوع ولسه شغال). Reads only.
do $$
declare r record;
begin
  for r in select o.number, o.mode, o.status, o.table_ids, o.branch_id, c.status cst,
                  (select string_agg(i.status || coalesce(' srv ' || i.served_at::text, ''), ',') from order_items i where i.order_id = o.id) its
             from orders o left join checks c on c.id = o.check_id
            where o.status not in ('closed','void') order by o.opened_at desc limit 15 loop
    raise notice 'ORDER #% mode=% st=% tables=% check=% items=%', r.number, r.mode, r.status, r.table_ids, r.cst, r.its;
  end loop;
  for r in select coalesce(lists->'printing'->>'kitchenPrint', '-') kp, coalesce((select string_agg(k || '=' || coalesce(v->>'kitchenPrint','-'), ',') from jsonb_each(lists->'printingByBranch') e(k, v)), '-') byb from mfg_settings loop
    raise notice 'kitchenPrint main=% byBranch=%', r.kp, r.byb;
  end loop;
end $$;
