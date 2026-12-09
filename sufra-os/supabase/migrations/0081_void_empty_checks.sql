-- الطلب الفاضي = ملغي (Saqr 2026-12-03), the safe way: the database itself decides, in one statement, so a screen whose
-- lines are still loading can never void a real order (what happened to order 12). A check is voided only when it is
-- still open, opened more than 3 minutes ago, has no payment, and none of its orders has ANY line (not even a voided one).
-- Runs as the caller (RLS and the role guards apply); every change is journaled in change_log like any other.
create or replace function public.void_empty_checks(p_branch uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  ids uuid[];
begin
  with gone as (
    update public.checks c
       set status = 'void', closed_at = now()
     where c.branch_id = p_branch
       and c.status = 'open'
       and c.opened_at < now() - interval '3 minutes'
       and not exists (select 1 from public.payments p where p.check_id = c.id)
       and not exists (select 1 from public.orders o join public.order_items i on i.order_id = o.id where o.check_id = c.id)
    returning c.id, c.table_ids
  ), o as (
    update public.orders o set status = 'void', closed_at = now()
      from gone g where o.check_id = g.id and o.status <> 'void'
    returning o.id
  ), t as (
    update public.dining_tables d set status = 'free', status_since = now()
      from gone g
     where d.id = any (g.table_ids)
       and d.status <> 'free'
       and not exists (select 1 from public.checks c2 where c2.status in ('open', 'bill_requested') and d.id = any (c2.table_ids) and c2.id <> g.id)
    returning d.id
  )
  select array_agg(id) into ids from gone;
  return coalesce(array_length(ids, 1), 0);
end $$;

revoke all on function public.void_empty_checks(uuid) from public, anon;
grant execute on function public.void_empty_checks(uuid) to authenticated;
