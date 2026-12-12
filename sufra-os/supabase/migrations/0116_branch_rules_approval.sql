-- الفروع والصالة: «تعديل الفرع محتاج موافقة» (settings.rules.overrideNeedsApproval) enforced in the database.
-- While it is on, a branch-level rule layer written by anyone below owner/admin can only be a request
-- (status 'pending'; the requester may also withdraw it: 'cancelled'). HQ approves by writing the live layer.
-- Requests are ordinary branch_docs rows, so the RLS of 0114 already scopes who sees and writes them.

create or replace function public.branch_rules_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  needs boolean;
begin
  if new.kind <> 'rules' or new.branch_id is null then return new; end if;
  if new.status in ('pending', 'cancelled', 'rejected') then return new; end if;
  -- seeds, migrations and service jobs run without a signed-in user
  if auth.uid() is null or public.has_role(new.restaurant_id, '{owner,admin}') then return new; end if;
  select coalesce((s.data -> 'rules' ->> 'overrideNeedsApproval')::boolean, false) into needs
    from public.branch_docs s where s.restaurant_id = new.restaurant_id and s.kind = 'settings' limit 1;
  if coalesce(needs, false) then
    raise exception 'branch rule changes need HQ approval: save them as a request' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.branch_rules_guard() from public, anon;

drop trigger if exists branch_rules_guard on public.branch_docs;
create trigger branch_rules_guard before insert or update on public.branch_docs
  for each row execute function public.branch_rules_guard();
