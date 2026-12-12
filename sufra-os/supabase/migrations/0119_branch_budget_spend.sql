-- الفروع والصالة: branch budget spend recorded from purchases (Market orders first).
-- One branch_docs row per source (kind 'budget', code 'spend:<type>:<id>'): status 'spent' or 'reversed'.
-- Recording is idempotent per source id; a reversal (cancel / decline / refund) is final, and a reversal that arrives
-- first leaves a tombstone so a late record cannot count the purchase again.
-- The amount, branch and month come from the order row itself, never from the caller; any member working in the
-- order's branch may call it (the buyer is often not a manager, and budget rows are management-only under 0114 RLS).

create unique index if not exists branch_docs_spend_source on public.branch_docs (restaurant_id, code)
  where kind = 'budget' and code like 'spend:%';

create or replace function public.branch_budget_spend(p_type text, p_source uuid, p_reverse boolean default false, p_category text default '*')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o record;
  bid uuid;
  me uuid;
  amt bigint;
  mon text;
  v_code text;
  cur public.branch_docs;
  nowtxt text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if p_type <> 'market_order' then raise exception 'unknown spend source' using errcode = '22023'; end if;
  select mo.restaurant_id, mo.branch_id, mo.totals, mo.created_at into o from public.market_orders mo where mo.id = p_source;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if o.branch_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'order has no branch' using errcode = '22023';
  end if;
  bid := o.branch_id::uuid;
  select m.id into me from public.memberships m
   where m.restaurant_id = o.restaurant_id and m.user_id = auth.uid() and m.active
     and (cardinality(m.branch_ids) = 0 or bid = any (m.branch_ids))
   limit 1;
  if me is null then raise exception 'not allowed' using errcode = '42501'; end if;
  amt := coalesce((o.totals ->> 'total')::bigint, 0);
  mon := to_char(o.created_at at time zone 'Africa/Cairo', 'YYYY-MM');
  v_code := 'spend:' || p_type || ':' || p_source::text;
  select * into cur from public.branch_docs d where d.restaurant_id = o.restaurant_id and d.kind = 'budget' and d.code = v_code for update;
  if found then
    -- recorded already: a second record is a no-op; a reversal flips it once
    if p_reverse and cur.status = 'spent' then
      update public.branch_docs set status = 'reversed', data = cur.data || jsonb_build_object('reversedAt', nowtxt) where id = cur.id returning * into cur;
      insert into public.audit_log (restaurant_id, branch_id, actor_id, action, entity, entity_id, data)
      values (o.restaurant_id, bid, me, 'branches.budget.spend.reverse', 'branchDocs', cur.id::text, jsonb_build_object('source', p_source, 'amount', cur.amount));
    end if;
    return to_jsonb(cur);
  end if;
  insert into public.branch_docs (restaurant_id, kind, branch_id, code, name, status, date, amount, data, created_by)
  values (o.restaurant_id, 'budget', bid, v_code, 'market order', case when p_reverse then 'reversed' else 'spent' end, (mon || '-01')::date, amt,
          jsonb_build_object('branchId', bid, 'month', mon, 'category', coalesce(nullif(p_category, ''), '*'), 'amount', amt,
                             'source', jsonb_build_object('type', p_type, 'id', p_source), 'at', nowtxt,
                             'reversedAt', case when p_reverse then to_jsonb(nowtxt) else 'null'::jsonb end),
          me)
  returning * into cur;
  insert into public.audit_log (restaurant_id, branch_id, actor_id, action, entity, entity_id, data)
  values (o.restaurant_id, bid, me, case when p_reverse then 'branches.budget.spend.reverse' else 'branches.budget.spend' end, 'branchDocs', cur.id::text,
          jsonb_build_object('source', p_source, 'amount', amt));
  return to_jsonb(cur);
end $$;
revoke execute on function public.branch_budget_spend(text, uuid, boolean, text) from public, anon;
grant execute on function public.branch_budget_spend(text, uuid, boolean, text) to authenticated;
