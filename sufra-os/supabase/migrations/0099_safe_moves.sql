-- Westeros OS — صناديق الكاشير والخزينة (Saqr 2026-12-08).
--   staff_requests kind 'safemove': ترحيل نقود من صندوق جهاز كاشير لخزينة الفرع أو استلام منها
--   (المبلغ، الجهاز، المدير اللي وافق، رقم الوصل، في الطريق / اتسلم / اترحل للحسابات).
-- A wider check and recreated policies only: no existing row changes.

do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.staff_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.staff_requests drop constraint %I', c);
  end loop;
end $$;
alter table public.staff_requests add constraint staff_requests_kind_check check (kind in ('profile', 'request', 'approval', 'device', 'dayclose', 'safemove'));

drop policy if exists staff_requests_insert on public.staff_requests;
drop policy if exists staff_requests_update on public.staff_requests;
create policy staff_requests_insert on public.staff_requests for insert to authenticated with check (
  (kind in ('request', 'approval') and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and status = 'pending' and public.is_member(restaurant_id))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.is_member(restaurant_id))
  or (kind = 'safemove' and public.is_member(restaurant_id))
);
create policy staff_requests_update on public.staff_requests for update to authenticated using (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'safemove' and public.is_member(restaurant_id))
) with check (
  (kind in ('request', 'approval') and public.is_member(restaurant_id))
  or (kind = 'profile' and public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
  or (kind = 'device' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'dayclose' and public.has_role(restaurant_id, '{owner,admin,manager}'))
  or (kind = 'safemove' and public.is_member(restaurant_id))
);

-- موافقة المدير بالرقم السري (Saqr 2026-12-08: the owner's PIN did not approve on the cashier):
--   verify_any_pin refused a PIN two people share without saying so; it now says 'pin_shared', and
--   verify_approver_pin checks a PIN against the people allowed to approve only (no fail counts on the others).
create or replace function public.verify_any_pin(p_restaurant_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; hit memberships; n int := 0; g pin_guard;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'device not signed in to this restaurant' using errcode = '42501'; end if;
  if p_pin !~ '^\d{4,6}$' then return null; end if;
  insert into pin_guard (restaurant_id) values (p_restaurant_id) on conflict do nothing;
  select * into g from pin_guard where restaurant_id = p_restaurant_id for update;
  if g.locked_until is not null and g.locked_until > now() then raise exception 'pin_locked' using errcode = 'P0001'; end if;
  for m in select * from memberships where restaurant_id = p_restaurant_id and active and pin_hash is not null loop
    if m.pin_hash = extensions.crypt(p_pin, m.pin_hash) then n := n + 1; hit := m; end if;
  end loop;
  if n > 1 then raise exception 'pin_shared' using errcode = 'P0001'; end if;
  if n <> 1 then
    update pin_guard set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
                         locked_until = case when fails + 1 >= 5 then now() + interval '30 seconds' else null end
    where restaurant_id = p_restaurant_id;
    return null;
  end if;
  update pin_guard set fails = 0, locked_until = null where restaurant_id = p_restaurant_id;
  update memberships set last_seen_at = now(), pin_failed_count = 0, pin_locked_until = null where id = hit.id;
  return jsonb_build_object('id', hit.id, 'restaurant_id', hit.restaurant_id, 'user_id', hit.user_id, 'name', hit.name, 'role', hit.role,
    'branch_ids', hit.branch_ids, 'phone', hit.phone, 'email', hit.email, 'color', hit.color, 'has_pin', true, 'active', hit.active,
    'last_seen_at', now(), 'created_at', hit.created_at, 'updated_at', hit.updated_at);
end $$;

create or replace function public.verify_approver_pin(p_restaurant_id uuid, p_pin text, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare m memberships; g pin_guard;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'device not signed in to this restaurant' using errcode = '42501'; end if;
  if p_pin !~ '^\d{4,6}$' then return null; end if;
  insert into pin_guard (restaurant_id) values (p_restaurant_id) on conflict do nothing;
  select * into g from pin_guard where restaurant_id = p_restaurant_id for update;
  if g.locked_until is not null and g.locked_until > now() then raise exception 'pin_locked' using errcode = 'P0001'; end if;
  for m in select * from memberships where restaurant_id = p_restaurant_id and active and pin_hash is not null and id = any(p_ids)
           order by array_position(p_ids, id) loop
    if m.pin_hash = extensions.crypt(p_pin, m.pin_hash) then
      update pin_guard set fails = 0, locked_until = null where restaurant_id = p_restaurant_id;
      update memberships set last_seen_at = now() where id = m.id;
      return jsonb_build_object('id', m.id, 'restaurant_id', m.restaurant_id, 'user_id', m.user_id, 'name', m.name, 'role', m.role,
        'branch_ids', m.branch_ids, 'phone', m.phone, 'email', m.email, 'color', m.color, 'has_pin', true, 'active', m.active,
        'last_seen_at', now(), 'created_at', m.created_at, 'updated_at', m.updated_at);
    end if;
  end loop;
  update pin_guard set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
                       locked_until = case when fails + 1 >= 5 then now() + interval '30 seconds' else null end
  where restaurant_id = p_restaurant_id;
  return null;
end $$;
grant execute on function public.verify_approver_pin(uuid, text, uuid[]) to authenticated;
