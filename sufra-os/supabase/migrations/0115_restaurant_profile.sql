-- Sufra OS — ملف المطعم (restaurant profile) + POS features brought back from the cost-control system.
-- Additive only: one new nullable column, one index replaced by a wider one, two delete policies. No existing row changes.

-- 1) settings.profile: cashier / menu / notes / kitchen rules picked by the onboarding preset (src/data/posMenuTypes.ts).
--    Readable and writable through the existing settings policies (owner/admin/manager write, members read).
alter table public.settings add column if not exists profile jsonb;
comment on column public.settings.profile is 'Restaurant profile from the onboarding preset (src/modules/onboarding); null = defaults';

-- 2) إقفال اليوم لكل جهاز كاشير: the day-close row carries data->>'device'; one close per branch + device + day
--    (older branch-wide closes have no device, so they keep their one-per-day rule).
drop index if exists public.staff_requests_dayclose;
create unique index if not exists staff_requests_dayclose_device on public.staff_requests (
  restaurant_id,
  coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(upper(data->>'device'), ''),
  (data->>'day')
) where kind = 'dayclose';

-- 3) a bill dropped before it reached the kitchen is deleted, not kept as a numbered void bill (the reason stays in the
--    audit log). Only orders with no line past 'new' and checks with nothing paid and no order or payment left.
drop policy if exists orders_delete_unsent on public.orders;
create policy orders_delete_unsent on public.orders for delete to authenticated
  using (
    public.has_role(restaurant_id, '{owner,admin,manager,cashier,waiter}')
    and public.in_branch(restaurant_id, branch_id)
    and status in ('open', 'void')
    and not exists (select 1 from public.order_items i where i.order_id = orders.id and i.status <> 'new')
  );

drop policy if exists checks_delete_unsent on public.checks;
create policy checks_delete_unsent on public.checks for delete to authenticated
  using (
    public.has_role(restaurant_id, '{owner,admin,manager,cashier,waiter}')
    and public.in_branch(restaurant_id, branch_id)
    and paid = 0
    and status in ('open', 'void')
    and not exists (select 1 from public.orders o where o.check_id = checks.id)
    and not exists (select 1 from public.payments p where p.check_id = checks.id)
  );
