-- Westeros OS — نظام الصالة، الخدمة الذاتية (Saqr 2026-11-29).
--   orders.pager        رقم جهاز الاستدعاء (بيجر) اللي الكاشير اختاره لطلب الصالة
--   orders.reward(_code) مكافأة استطلاع الرأي من شاشة الزبون: كود خصم للطلب الجاي، يتستخدم مرة واحدة
--   guest_pickup         شاشة الزبون (QR على الفاتورة): مراحل الطلب + اعدادات الشاشة من اعدادات التشغيل > الصالة
--   guest_pickup_survey  الاستطلاع (3 أسئلة) والمكافأة؛ المكافأة على الاستطلاع بس، مش على تقييم جوجل
-- Adds columns and functions only: no existing row changes.

alter table public.orders add column if not exists pager text;
alter table public.orders add column if not exists reward jsonb;
alter table public.orders add column if not exists reward_code text;
create unique index if not exists orders_reward_code_idx on public.orders (restaurant_id, reward_code) where reward_code is not null;

-- the branch's hall setup (اعدادات التشغيل > الصالة), with the setup saved before settings were per branch as fallback
create or replace function public.hall_setup_of(p_restaurant uuid, p_branch uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(m.lists -> 'printingByBranch' -> (p_branch::text) -> 'hall', m.lists -> 'printing' -> 'hall', '{}'::jsonb)
  from mfg_settings m where m.restaurant_id = p_restaurant
$$;
revoke all on function public.hall_setup_of(uuid, uuid) from public, anon;

create or replace function public.guest_pickup(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o orders; r restaurants; h jsonb; live int; n_new int; n_ready int; n_served int; stage text; fb boolean; due timestamptz;
begin
  select * into o from orders where id = p_order_id;
  if not found or o.status = 'void' then return null; end if;
  select * into r from restaurants where id = o.restaurant_id;
  h := coalesce(public.hall_setup_of(o.restaurant_id, o.branch_id), '{}'::jsonb);
  select count(*) filter (where status <> 'void'), count(*) filter (where status = 'new'),
         count(*) filter (where status = 'ready'), count(*) filter (where status = 'served'),
         max(due_at) filter (where status in ('sent', 'preparing'))
    into live, n_new, n_ready, n_served, due from order_items where order_id = o.id;
  -- mirrors pickupStage in src/modules/cc/hall/setup.ts
  stage := case
    when live = 0 then 'received'
    when n_served = live then 'picked'
    when n_ready + n_served = live then 'ready'
    when n_new < live then 'preparing'
    else 'received' end;
  select exists (select 1 from guest_feedback where order_id = o.id) into fb;
  return jsonb_build_object(
    'orderId', o.id, 'number', o.number, 'pager', o.pager, 'stage', stage, 'openedAt', o.opened_at, 'dueAt', due,
    'restaurant', r.name,
    'qr', coalesce(h -> 'qr', '{}'::jsonb),
    'surveyDone', fb,
    'reward', case when o.reward is null then null else o.reward - 'usedCheckId' end
  );
end $$;

create or replace function public.guest_pickup_survey(p_order_id uuid, p_answers int[], p_comment text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders; h jsonb; rw jsonb; avg_stars int; code text; i int;
begin
  select * into o from orders where id = p_order_id;
  if not found or o.status = 'void' then raise exception 'not_found'; end if;
  -- only once the order is ready or handed over
  if exists (select 1 from order_items where order_id = o.id and status in ('new', 'sent', 'preparing')) then raise exception 'not_ready'; end if;
  h := coalesce(public.hall_setup_of(o.restaurant_id, o.branch_id), '{}'::jsonb);
  if not exists (select 1 from guest_feedback where order_id = o.id) then
    select greatest(1, least(5, round(avg(greatest(1, least(5, a))))))::int into avg_stars from unnest(coalesce(p_answers, '{}')) a;
    insert into guest_feedback (restaurant_id, branch_id, check_id, order_id, table_id, stars, tags, comment)
    values (o.restaurant_id, o.branch_id, o.check_id, o.id, o.table_ids[1], coalesce(avg_stars, 5),
            coalesce((select array_agg('q' || n || '=' || greatest(1, least(5, a))) from unnest(coalesce(p_answers, '{}')) with ordinality as t(a, n) where n <= 6), '{}'),
            left(coalesce(p_comment, ''), 500));
  end if;
  rw := h -> 'qr' -> 'reward';
  if o.reward is null and coalesce((rw ->> 'on')::boolean, false) and coalesce((h -> 'qr' ->> 'on')::boolean, false) then
    for i in 1..5 loop
      code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
      exit when not exists (select 1 from orders where restaurant_id = o.restaurant_id and reward_code = code);
    end loop;
    update orders set reward_code = code,
      reward = jsonb_build_object('code', code, 'kind', coalesce(rw ->> 'kind', 'pct'), 'value', coalesce((rw ->> 'value')::numeric, 0),
                                  'expiresAt', now() + make_interval(days => greatest(1, coalesce((rw ->> 'days')::int, 30))), 'note', coalesce(rw ->> 'note', ''))
      where id = o.id returning * into o;
  end if;
  return case when o.reward is null then null else o.reward - 'usedCheckId' end;
end $$;

grant execute on function public.guest_pickup(uuid), public.guest_pickup_survey(uuid, int[], text) to anon, authenticated;
