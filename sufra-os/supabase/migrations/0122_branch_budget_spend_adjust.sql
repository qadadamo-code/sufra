-- الفروع والصالة: budget spend, second pass over 0119.
--   1. branch_budget_spend also takes a reversal from the order's own supplier (a market_supplier_users member of
--      market_orders.supplier_id): reverse only, only that supplier's order, only once the order is rejected or
--      cancelled. A supplier never records a spend. The audit row then has no actor (suppliers are not memberships).
--   2. branch_budget_spend_adjust: a negative amount change on a recorded spend (partial refund, dispute credit note),
--      idempotent per adjustment id (data.adjustments {id: applied delta}), clamped so the amount never goes below 0.
--      Reversed spends are left alone. Same caller rule as a restaurant-side record: a member working in the branch.
-- Signatures of 0119 are kept; this only replaces the body and adds one function.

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
  select mo.restaurant_id, mo.branch_id, mo.supplier_id, mo.status, mo.totals, mo.created_at into o from public.market_orders mo where mo.id = p_source;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if o.branch_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'order has no branch' using errcode = '22023';
  end if;
  bid := o.branch_id::uuid;
  select m.id into me from public.memberships m
   where m.restaurant_id = o.restaurant_id and m.user_id = auth.uid() and m.active
     and (cardinality(m.branch_ids) = 0 or bid = any (m.branch_ids))
   limit 1;
  if me is null then
    -- the order's supplier may only take its own rejected / cancelled order back out of the budget
    if not (p_reverse and o.supplier_id is not null and o.status in ('rejected', 'cancelled') and public.market_supplier_member(o.supplier_id)) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
  end if;
  amt := coalesce((o.totals ->> 'total')::bigint, 0);
  mon := to_char(o.created_at at time zone 'Africa/Cairo', 'YYYY-MM');
  v_code := 'spend:' || p_type || ':' || p_source::text;
  select * into cur from public.branch_docs d where d.restaurant_id = o.restaurant_id and d.kind = 'budget' and d.code = v_code for update;
  if found then
    if p_reverse and cur.status = 'spent' then
      update public.branch_docs set status = 'reversed', data = cur.data || jsonb_build_object('reversedAt', nowtxt) where id = cur.id returning * into cur;
      insert into public.audit_log (restaurant_id, branch_id, actor_id, action, entity, entity_id, data)
      values (o.restaurant_id, bid, me, 'branches.budget.spend.reverse', 'branchDocs', cur.id::text,
              jsonb_build_object('source', p_source, 'amount', cur.amount, 'by', case when me is null then 'supplier' else 'restaurant' end));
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
          jsonb_build_object('source', p_source, 'amount', amt, 'by', case when me is null then 'supplier' else 'restaurant' end));
  return to_jsonb(cur);
end $$;
revoke execute on function public.branch_budget_spend(text, uuid, boolean, text) from public, anon;
grant execute on function public.branch_budget_spend(text, uuid, boolean, text) to authenticated;

create or replace function public.branch_budget_spend_adjust(p_type text, p_source uuid, p_adjust_id text, p_delta bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o record;
  bid uuid;
  me uuid;
  amt bigint;
  mon text;
  v_code text;
  v_new bigint;
  cur public.branch_docs;
  nowtxt text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if p_type <> 'market_order' then raise exception 'unknown spend source' using errcode = '22023'; end if;
  if p_delta is null or p_delta >= 0 then raise exception 'an adjustment lowers the spend' using errcode = '22023'; end if;
  if p_adjust_id is null or length(p_adjust_id) = 0 or length(p_adjust_id) > 100 then raise exception 'adjustment id required' using errcode = '22023'; end if;
  select mo.restaurant_id, mo.branch_id, mo.status, mo.totals, mo.created_at into o from public.market_orders mo where mo.id = p_source;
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
  v_code := 'spend:' || p_type || ':' || p_source::text;
  select * into cur from public.branch_docs d where d.restaurant_id = o.restaurant_id and d.kind = 'budget' and d.code = v_code for update;
  if not found then
    -- the record never landed (it is best effort at checkout): count the order first, unless it was called off
    if o.status in ('rejected', 'cancelled') then return null; end if;
    amt := coalesce((o.totals ->> 'total')::bigint, 0);
    mon := to_char(o.created_at at time zone 'Africa/Cairo', 'YYYY-MM');
    insert into public.branch_docs (restaurant_id, kind, branch_id, code, name, status, date, amount, data, created_by)
    values (o.restaurant_id, 'budget', bid, v_code, 'market order', 'spent', (mon || '-01')::date, amt,
            jsonb_build_object('branchId', bid, 'month', mon, 'category', '*', 'amount', amt,
                               'source', jsonb_build_object('type', p_type, 'id', p_source), 'at', nowtxt, 'reversedAt', 'null'::jsonb),
            me)
    returning * into cur;
  end if;
  if cur.status <> 'spent' or (cur.data -> 'adjustments') ? p_adjust_id then return to_jsonb(cur); end if;
  v_new := greatest(0, cur.amount + p_delta);
  update public.branch_docs
     set amount = v_new,
         data = cur.data || jsonb_build_object('amount', v_new,
                  'adjustments', coalesce(cur.data -> 'adjustments', '{}'::jsonb) || jsonb_build_object(p_adjust_id, v_new - cur.amount))
   where id = cur.id
  returning * into cur;
  insert into public.audit_log (restaurant_id, branch_id, actor_id, action, entity, entity_id, data)
  values (o.restaurant_id, bid, me, 'branches.budget.spend.adjust', 'branchDocs', cur.id::text,
          jsonb_build_object('source', p_source, 'adjustment', p_adjust_id, 'delta', p_delta, 'amount', v_new));
  return to_jsonb(cur);
end $$;
revoke execute on function public.branch_budget_spend_adjust(text, uuid, text, bigint) from public, anon;
grant execute on function public.branch_budget_spend_adjust(text, uuid, text, bigint) to authenticated;
