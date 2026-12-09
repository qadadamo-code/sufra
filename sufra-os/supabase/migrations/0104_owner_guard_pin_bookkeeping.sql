-- Saqr 2026-12-08: the owner's PIN on a cashier device said «only an owner can manage owners».
-- verify_any_pin / verify_pin / verify_approver_pin stamp last_seen_at and reset the fail counters on the
-- row of the person whose PIN matched. When that person is the owner and the device is signed in with
-- another account, the owner guard refused that bookkeeping. It now lets those columns change; any other
-- change to an owner row still needs an owner. (has_pin is generated, so it is not yet set in a BEFORE trigger.)
create or replace function public.guard_owner_rows() returns trigger
language plpgsql as $$
declare rid uuid := coalesce(new.restaurant_id, old.restaurant_id);
  book constant text[] := array['last_seen_at', 'pin_failed_count', 'pin_locked_until', 'updated_at', 'has_pin'];
begin
  if auth.uid() is null or current_setting('sufra.bootstrap', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and old.role = 'owner' and new.role = 'owner'
     and (to_jsonb(new) - book) = (to_jsonb(old) - book) then
    return new;
  end if;
  if ((tg_op <> 'INSERT' and old.role = 'owner') or (tg_op <> 'DELETE' and new.role = 'owner'))
     and not public.has_role(rid, '{owner}') then
    raise exception 'only an owner can manage owners' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
