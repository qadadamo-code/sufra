-- 0126_guest_deposits.sql: rule evaluated on the server, quote is service-role only, one open intent per booking,
-- a succeeded intent marks the booking paid, cancel / no-show apply the refund-vs-forfeit policy.
do $$
declare
  rid uuid; bid uuid; res uuid; res2 uuid; q jsonb; amt bigint; ok boolean; fri timestamptz;
begin
  if has_function_privilege('anon', 'public.pay_booking_deposit_quote(uuid,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.pay_booking_deposit_quote(uuid,uuid)', 'execute') then
    raise exception 'deposit quote must be service-role only';
  end if;
  if (select prosecdef and array_to_string(proconfig, ',') in ('search_path=""', 'search_path=') from pg_proc where proname = 'pay_booking_deposit_quote') is not true then
    raise exception 'pay_booking_deposit_quote must be security definer with empty search_path';
  end if;

  select r.id into rid from public.restaurants r join public.settings s on s.restaurant_id = r.id where r.active limit 1;
  if rid is null then raise notice 'guest_deposits: no seeded restaurant, skipping'; return; end if;
  select b.id into bid from public.branches b where b.restaurant_id = rid limit 1;
  update public.settings set guest = jsonb_build_object('booking', jsonb_build_object('deposit', 'large_parties', 'depositMinParty', 6, 'depositPerGuest', 100, 'refundHours', 24)) where restaurant_id = rid;

  -- rule: 6 guests × 100 = 600 EGP = 60 000 000 units; 2 guests → nothing
  if public.guest_deposit_amount(rid, 6, now() + interval '3 days') <> 60000000 then raise exception 'large party deposit wrong'; end if;
  if public.guest_deposit_amount(rid, 2, now() + interval '3 days') <> 0 then raise exception 'small party should be free'; end if;
  update public.settings set guest = jsonb_set(guest, '{booking,deposit}', '"peak"') where restaurant_id = rid;
  -- next Friday 20:00 Cairo is peak (default peakDays 4,5 from 19:00)
  fri := ((date_trunc('week', (now() at time zone 'Africa/Cairo')::date + 7))::date + 4 + time '20:00') at time zone 'Africa/Cairo';
  if public.guest_deposit_amount(rid, 2, fri) <> 20000000 then raise exception 'peak deposit wrong: %', public.guest_deposit_amount(rid, 2, fri); end if;
  if public.guest_deposit_amount(rid, 2, fri - interval '3 days') <> 0 then raise exception 'off-peak should be free'; end if;
  update public.settings set guest = jsonb_set(guest, '{booking,deposit}', '"large_parties"') where restaurant_id = rid;

  insert into public.reservations (restaurant_id, branch_id, name, phone, party, starts_at, status, source)
  values (rid, bid, 'Dep Test', '01012345678', 6, now() + interval '3 days', 'pending', 'online') returning id into res;
  q := public.pay_booking_deposit_quote(rid, res);
  if (q ->> 'amount')::bigint <> 60000000 or (q ->> 'paid')::boolean then raise exception 'quote wrong: %', q; end if;
  if (select deposit from public.reservations where id = res) <> 60000000 then raise exception 'quote did not store the amount'; end if;
  if public.pay_booking_deposit_quote(gen_random_uuid(), res) is not null then raise exception 'quote leaked across restaurants'; end if;

  insert into public.payment_intents (id, restaurant_id, branch_id, kind, provider, amount, purpose_ref, expires_at)
  values ('pi_test_dep_1', rid, bid, 'deposit', 'paymob', 60000000, 'booking:' || res, now() + interval '30 minutes');
  ok := false;
  begin
    insert into public.payment_intents (id, restaurant_id, branch_id, kind, provider, amount, purpose_ref)
    values ('pi_test_dep_2', rid, bid, 'deposit', 'paymob', 60000000, 'booking:' || res);
  exception when unique_violation then ok := true;
  end;
  if not ok then raise exception 'second open deposit intent for the same booking accepted'; end if;

  update public.payment_intents set status = 'succeeded' where id = 'pi_test_dep_1';
  if not (select deposit_paid from public.reservations where id = res) then raise exception 'succeeded intent did not mark the booking paid'; end if;
  q := public.pay_booking_deposit_quote(rid, res);
  if not (q ->> 'paid')::boolean then raise exception 'paid booking still quoted'; end if;

  -- late cancel (booking in 3 days, policy 24h → early) → refund due
  update public.reservations set status = 'cancelled' where id = res;
  if (select deposit_outcome from public.reservations where id = res) <> 'refund_due' then raise exception 'early cancel should be refund_due'; end if;
  update public.payment_intents set refunded = 60000000 where id = 'pi_test_dep_1';
  if (select deposit_outcome from public.reservations where id = res) <> 'refunded' then raise exception 'full refund not recorded'; end if;

  -- no-show → forfeited
  insert into public.reservations (restaurant_id, branch_id, name, phone, party, starts_at, status, source, deposit, deposit_paid)
  values (rid, bid, 'Dep Test 2', '01012345679', 6, now() + interval '2 hours', 'confirmed', 'online', 60000000, true) returning id into res2;
  update public.reservations set status = 'no_show' where id = res2;
  if (select deposit_outcome from public.reservations where id = res2) <> 'forfeited' then raise exception 'no-show should forfeit'; end if;
  -- cancel inside the window → forfeited
  update public.reservations set status = 'confirmed', deposit_outcome = null where id = res2;
  update public.reservations set status = 'cancelled' where id = res2;
  if (select deposit_outcome from public.reservations where id = res2) <> 'forfeited' then raise exception 'late cancel should forfeit'; end if;

  delete from public.payment_intents where id like 'pi_test_dep_%';
  delete from public.reservations where id in (res, res2);
  raise notice 'guest_deposits: ok';
end $$;
