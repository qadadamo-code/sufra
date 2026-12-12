-- Checks for 0161_partners.sql (الشركاء والثقة): anon locked out (table + definer functions), platform admins see all,
-- a partner sees only its own org rows and never flags/audit/policy/review, partners cannot change decisions, the
-- standing function exposes status/tier only, and applications are validated. Run by tests/partners_run.sh.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into auth.users (id, email) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'admin@sufra.test'), ('dddddddd-0000-4000-8000-0000000000a2', 'supplier@p.test'),
  ('dddddddd-0000-4000-8000-0000000000a3', 'other@p.test');
insert into public.platform_admins (user_id) values ('dddddddd-0000-4000-8000-0000000000a1');
insert into public.partner_users (user_id, org_id) values
  ('dddddddd-0000-4000-8000-0000000000a2', 'dddddddd-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a3', 'dddddddd-0000-4000-8000-000000000002');

-- ─── the platform admin writes every kind ───
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into public.partner_docs (org_id, kind, partner_kind, code, name, status, data) values
  ('dddddddd-0000-4000-8000-000000000001', 'partner', 'supplier', 'PR-1', 'مزارع', 'active', '{"tier":"gold","ref":{"kind":"supplier","refId":"sup-1"}}'),
  ('dddddddd-0000-4000-8000-000000000002', 'partner', 'driver', 'PR-2', 'سواق', 'suspended', '{"tier":"approved","ref":{"kind":"driver","refId":"drv-2"},"suspensions":[{"until":"2027-01-01T00:00:00Z"}]}'),
  ('dddddddd-0000-4000-8000-000000000001', 'flag', null, 'F-1', '', 'open', '{}'),
  ('dddddddd-0000-4000-8000-000000000001', 'audit', null, 'A-1', '', 'posted', '{}'),
  ('dddddddd-0000-4000-8000-000000000001', 'review', null, 'R-1', '', 'open', '{}'),
  ('dddddddd-0000-4000-8000-000000000002', 'dispute', null, 'D-1', '', 'open', '{"parties":["dddddddd-0000-4000-8000-000000000001","dddddddd-0000-4000-8000-000000000002"]}'),
  ('dddddddd-0000-4000-8000-000000000002', 'ledger', null, 'L-1', '', 'posted', '{"ref":"dispute:D-1"}');
do $$ declare ok boolean := false; begin
  if (select count(*) from public.partner_docs) <> 7 then raise exception 'admin does not see every row'; end if;
  begin insert into public.partner_docs (org_id, kind, status, data) values ('dddddddd-0000-4000-8000-000000000002', 'ledger', 'posted', '{"ref":"dispute:D-1"}'); exception when unique_violation then ok := true; end;
  if not ok then raise exception 'the same ledger ref posted twice'; end if;
  ok := false;
  begin insert into public.partner_docs (org_id, kind) values ('dddddddd-0000-4000-8000-000000000001', 'nonsense'); exception when check_violation then ok := true; end;
  if not ok then raise exception 'unknown kind accepted'; end if;
end $$;
reset role;

-- ─── a partner: own rows + disputes it is party to; never flags / audit / review; cannot change its status ───
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  if (select count(*) from public.partner_docs where kind = 'partner') <> 1 then raise exception 'partner sees another partner row'; end if;
  if exists (select 1 from public.partner_docs where kind in ('flag', 'audit', 'review', 'policy')) then raise exception 'partner sees platform-only rows'; end if;
  if (select count(*) from public.partner_docs where kind = 'dispute') <> 1 then raise exception 'partner cannot see a dispute it is a party to'; end if;
  if exists (select 1 from public.partner_docs where kind = 'ledger') then raise exception 'partner sees another org ledger'; end if;
  update public.partner_docs set status = 'active', data = data || '{"tier":"gold"}' where kind = 'partner';
  if (select count(*) from public.partner_docs where kind = 'partner' and status = 'active') <> 1 then raise exception 'row vanished'; end if;
  begin insert into public.partner_docs (org_id, kind, status) values ('dddddddd-0000-4000-8000-000000000001', 'partner', 'active'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner inserted a partner row'; end if;
  ok := false;
  begin insert into public.partner_docs (org_id, kind, status) values ('dddddddd-0000-4000-8000-000000000002', 'appeal', 'open'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner filed an appeal for another org'; end if;
  insert into public.partner_docs (org_id, kind, status, data) values ('dddddddd-0000-4000-8000-000000000001', 'appeal', 'open', '{"message":"راجعوا"}');
  if (public.partner_standing('driver', 'drv-2') ->> 'suspended')::boolean is not true then raise exception 'standing: suspension not visible'; end if;
  if (public.partner_standing('supplier', 'sup-1') ->> 'tier') <> 'gold' then raise exception 'standing: tier wrong'; end if;
  if (public.partner_standing('supplier', 'unknown') ->> 'canTransact')::boolean is not true then raise exception 'standing: unknown partner must be allowed'; end if;
end $$;
reset role;
-- the partner's update above was a no-op (RLS): the suspended driver is still suspended, the supplier unchanged
do $$ begin
  if (select status from public.partner_docs where code = 'PR-2') <> 'suspended' then raise exception 'partner changed a status'; end if;
end $$;

-- ─── applications through the definer function: validated, review fields stripped, only the owner updates ───
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; v uuid; begin
  v := public.partner_submit_application('{"id":"dddddddd-0000-4000-8000-0000000000f1","kind":"driver","status":"draft","resumeCode":"ABCD2345","code":"P-9","profile":{"name":"كريم"},"decision":{"outcome":"approved"},"partnerId":"x"}');
  if (select data -> 'decision' from public.partner_docs where id = v) <> 'null'::jsonb then raise exception 'decision taken from the caller'; end if;
  if (select status from public.partner_docs where id = v) <> 'draft' then raise exception 'status wrong'; end if;
  begin perform public.partner_submit_application('{"id":"dddddddd-0000-4000-8000-0000000000f2","kind":"pirate","status":"draft","resumeCode":"ABCD2345"}'); exception when invalid_parameter_value then ok := true; end;
  if not ok then raise exception 'bad kind accepted'; end if;
  ok := false;
  begin perform public.partner_submit_application('{"id":"dddddddd-0000-4000-8000-0000000000f3","kind":"driver","status":"active","resumeCode":"ABCD2345"}'); exception when invalid_parameter_value then ok := true; end;
  if not ok then raise exception 'self-approval accepted'; end if;
end $$;
reset role;
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.partner_submit_application('{"id":"dddddddd-0000-4000-8000-0000000000f1","kind":"driver","status":"submitted","resumeCode":"ABCD2345"}'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'another user overwrote an application'; end if;
end $$;
reset role;

-- ─── anon: no table access, no definer functions ───
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ declare ok boolean := false; begin
  begin perform 1 from public.partner_docs limit 1; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon reads partner_docs'; end if;
  ok := false;
  begin perform public.partner_standing('supplier', 'sup-1'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_standing'; end if;
  ok := false;
  begin perform public.partner_submit_application('{}'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_submit_application'; end if;
  ok := false;
  begin perform public.partner_member('dddddddd-0000-4000-8000-000000000001'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_member'; end if;
end $$;
reset role;

-- ═════════════ portal: SMS sign-in links the phone to its partner; partners write only through partner_portal_commit ═════════════
insert into auth.users (id, email, phone, phone_confirmed_at) values
  ('dddddddd-0000-4000-8000-0000000000b1', null, '201112223344', now()),   -- the driver below, signed in by SMS
  ('dddddddd-0000-4000-8000-0000000000b2', null, '201555666777', now()),   -- a phone with no partner
  ('dddddddd-0000-4000-8000-0000000000b3', null, '201112223344', null);    -- same phone, never confirmed
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into public.partner_docs (id, org_id, kind, partner_kind, code, name, status, data) values
  ('dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-0000000000c1', 'partner', 'driver', 'PR-3', 'عمرو', 'active',
   '{"id":"dddddddd-0000-4000-8000-0000000000c1","tier":"probation","phone":"0111 222 3344","ref":{"kind":"driver","refId":"drv-3"},"warnings":[{"id":"w1","reason":{"ar":"تأخير","en":"Late"},"acknowledgedAt":null}],"appeals":[],"docs":[{"slot":"photo","status":"accepted","path":"p1"}]}'),
  ('dddddddd-0000-4000-8000-0000000000c2', 'dddddddd-0000-4000-8000-000000000001', 'txn', 'driver', 'T-1', '', 'delivered',
   '{"id":"dddddddd-0000-4000-8000-0000000000c2","status":"delivered","receipt":null,"amount":50000,"parties":["dddddddd-0000-4000-8000-000000000001","dddddddd-0000-4000-8000-0000000000c1"]}'),
  ('dddddddd-0000-4000-8000-0000000000c3', 'dddddddd-0000-4000-8000-000000000001', 'dispute', null, 'D-2', '', 'open',
   '{"id":"dddddddd-0000-4000-8000-0000000000c3","txnId":"dddddddd-0000-4000-8000-0000000000c2","status":"open","claimed":20000,"settlement":null,"decision":null,"timeline":[{"action":"opened"}],"evidence":[],"parties":["dddddddd-0000-4000-8000-000000000001","dddddddd-0000-4000-8000-0000000000c1"]}'),
  ('dddddddd-0000-4000-8000-0000000000c4', 'dddddddd-0000-4000-8000-000000000001', 'escrow', null, '', '', 'held',
   '{"state":"held","held":50000,"parties":["dddddddd-0000-4000-8000-000000000001","dddddddd-0000-4000-8000-0000000000c1"]}'),
  ('dddddddd-0000-4000-8000-0000000000c5', '00000000-0000-0000-0000-000000000000', 'policy', null, '', '', 'active', '{"trust":{"x":1},"admin":{"riskAlertMin":60},"smart":{"m":1}}'),
  ('dddddddd-0000-4000-8000-0000000000c6', '00000000-0000-0000-0000-000000000000', 'meta', null, '', '', 'active', '{"seq":10}');
reset role;

-- an unconfirmed phone, or a phone without a partner, links nothing
select pg_temp.act('dddddddd-0000-4000-8000-0000000000b3') \g /dev/null
set role authenticated;
do $$ begin if cardinality(public.partner_claim()) <> 0 then raise exception 'unconfirmed phone linked'; end if; end $$;
reset role;
select pg_temp.act('dddddddd-0000-4000-8000-0000000000b2') \g /dev/null
set role authenticated;
do $$ begin
  if cardinality(public.partner_claim()) <> 0 then raise exception 'unknown phone linked'; end if;
  if exists (select 1 from public.partner_docs where kind <> 'meta') then raise exception 'a stranger reads partner rows'; end if;
end $$;
reset role;

-- the driver signs in by SMS: linked to its own partner only; sees its row, the shared txn / dispute / escrow, never others
select pg_temp.act('dddddddd-0000-4000-8000-0000000000b1') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; v uuid[]; begin
  v := public.partner_claim();
  if v <> array['dddddddd-0000-4000-8000-0000000000c1'::uuid] then raise exception 'claim linked %', v; end if;
  if cardinality(public.partner_claim()) <> 1 then raise exception 'claim is not idempotent'; end if;
  if (select count(*) from public.partner_docs where kind = 'partner') <> 1 then raise exception 'driver sees another partner'; end if;
  if (select count(*) from public.partner_docs where kind in ('txn', 'dispute', 'escrow')) <> 3 then raise exception 'driver misses its shared rows'; end if;
  if exists (select 1 from public.partner_docs where kind in ('policy', 'audit', 'flag', 'ledger')) then raise exception 'driver sees platform rows'; end if;
  if public.partner_policy() ? 'admin' or public.partner_policy() ? 'smart' or not (public.partner_policy() ? 'trust') then raise exception 'partner_policy leaks or misses'; end if;

  -- allowed: acknowledge a warning, append an audit line, move the counter, answer the dispute with an offer
  perform public.partner_portal_commit(jsonb_build_array(
    jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c1', 'kind', 'partner', 'data',
      (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') || '{"warnings":[{"id":"w1","reason":{"ar":"تأخير","en":"Late"},"acknowledgedAt":"2026-12-12T10:00:00Z"}]}'),
    jsonb_build_object('op', 'insert', 'id', 'dddddddd-0000-4000-8000-0000000000d1', 'kind', 'audit', 'data', '{"action":"warning.acknowledged","actor":"عمرو"}'::jsonb),
    jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c6', 'kind', 'meta', 'data', '{"seq":11}'::jsonb),
    jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c3', 'kind', 'dispute', 'data',
      (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') || '{"status":"responded","timeline":[{"action":"opened"},{"action":"offer","amount":10000}]}')));
  if (select data #>> '{warnings,0,acknowledgedAt}' from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') is null then raise exception 'ack not saved'; end if;
  if (select status from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') <> 'responded' then raise exception 'answer not saved'; end if;

  -- refused: promote itself, change its status column through data, touch escrow / ledger, rewrite the dispute history,
  -- settle for a different amount, write another partner's row, write directly to the table
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c1', 'kind', 'partner', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') || '{"tier":"gold"}'))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner promoted itself'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c1', 'kind', 'partner', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') || '{"warnings":[]}'))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner deleted a warning'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c1', 'kind', 'partner', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') || '{"docs":[{"slot":"photo","status":"accepted","path":"p2"}]}'))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner accepted its own document'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c4', 'kind', 'escrow', 'data', '{"state":"released"}'::jsonb))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner released escrow'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'insert', 'id', 'dddddddd-0000-4000-8000-0000000000d2', 'kind', 'ledger', 'org_id', 'dddddddd-0000-4000-8000-0000000000c1', 'data', '{"ref":"x","amount":999}'::jsonb))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner posted to the ledger'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c3', 'kind', 'dispute', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') || '{"timeline":[{"action":"offer","amount":10000}]}'))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'partner rewrote the dispute timeline'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c3', 'kind', 'dispute', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') || '{"status":"resolved","settlement":1}'))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'settlement other than the offer accepted'; end if;
  ok := false;
  begin perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-000000000001', 'kind', 'partner', 'data', '{}'::jsonb))); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'driver wrote another partner'; end if;
  update public.partner_docs set status = 'active', data = data || '{"tier":"gold"}' where id = 'dddddddd-0000-4000-8000-0000000000c1';
end $$;
reset role;
do $$ begin
  if (select data ->> 'tier' from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c1') <> 'probation' then raise exception 'driver changed its tier'; end if;
  if (select data ->> 'via' from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000d1') <> 'portal' then raise exception 'portal audit not marked'; end if;
  if (select (data ->> 'seq')::int from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c6') <> 11 then raise exception 'counter not moved'; end if;
  if (select data ->> 'state' from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c4') <> 'held' then raise exception 'escrow moved'; end if;
end $$;

-- the claimant (supplier org 1) accepts the offer: resolved with exactly the offered amount; money stays for the platform
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ begin
  perform public.partner_portal_commit(jsonb_build_array(jsonb_build_object('op', 'update', 'id', 'dddddddd-0000-4000-8000-0000000000c3', 'kind', 'dispute', 'data',
    (select data from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') || '{"status":"resolved","settlement":10000,"timeline":[{"action":"opened"},{"action":"offer","amount":10000},{"action":"accepted","amount":10000}]}')));
  if (select status from public.partner_docs where id = 'dddddddd-0000-4000-8000-0000000000c3') <> 'resolved' then raise exception 'acceptance not saved'; end if;
end $$;
reset role;

-- ─── the other side of a dispute: display name + kind + tier only, and only to its sides ───
insert into public.restaurants (id, slug, name) values ('dddddddd-0000-4000-8000-0000000000e1', 'counterparty-test', '{"ar":"مطعم الاختبار","en":"Test kitchen"}');
insert into public.partner_docs (id, org_id, kind, code, status, data) values
  ('dddddddd-0000-4000-8000-0000000000e2', 'dddddddd-0000-4000-8000-0000000000e1', 'dispute', 'D-3', 'open',
   '{"openedBy":{"kind":"restaurant","refId":"dddddddd-0000-4000-8000-0000000000e1"},"against":{"kind":"supplier","refId":"sup-1"},"parties":["dddddddd-0000-4000-8000-0000000000e1","dddddddd-0000-4000-8000-000000000001"]}'),
  ('dddddddd-0000-4000-8000-0000000000e3', 'dddddddd-0000-4000-8000-000000000001', 'dispute', 'D-4', 'open',
   '{"openedBy":{"kind":"supplier","refId":"sup-1"},"against":{"kind":"delivery_company","refId":"lgx-unknown"},"parties":["dddddddd-0000-4000-8000-000000000001"]}');
select pg_temp.act('dddddddd-0000-4000-8000-0000000000b1') \g /dev/null
set role authenticated;
do $$ declare v jsonb; begin
  v := public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000c3');
  if v <> '{"name":"مزارع","kind":"supplier","tier":"gold"}'::jsonb then raise exception 'driver sees counterparty %', v; end if;
end $$;
reset role;
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ declare v jsonb; begin
  v := public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000c3');
  if v <> '{"name":"عمرو","kind":"driver","tier":"probation"}'::jsonb then raise exception 'supplier sees counterparty %', v; end if;
  if (select count(*) from public.partner_docs where kind = 'partner' and name = 'عمرو') <> 0 then raise exception 'the other partner row became readable'; end if;
  -- a restaurant on the other side that is not onboarded as a partner → its restaurant name
  v := public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000e2');
  if v <> '{"name":"مطعم الاختبار","kind":"restaurant","tier":null}'::jsonb then raise exception 'restaurant counterparty %', v; end if;
  -- an unknown other side → no name, kind from the ref
  v := public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000e3');
  if v <> '{"name":null,"kind":"delivery_company","tier":null}'::jsonb then raise exception 'unknown counterparty %', v; end if;
end $$;
reset role;
-- not a side (another partner; a stranger; a dispute that does not exist) → refused
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
do $$ declare ok boolean := false; begin
  begin perform public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000c3'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'a non-side read the counterparty'; end if;
  ok := false;
  begin perform public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000ff'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'missing dispute not refused'; end if;
end $$;
reset role;

-- ─── standing: probation caps from the policy, only while on probation ───
update public.partner_docs set data = data || '{"kinds":{"driver":{"tiers":{"probationCaps":{"maxOrderValue":500000000,"maxOpenOrders":2}}},"supplier":{"tiers":{"probationCaps":{"maxOrderValue":2500000000,"maxOpenOrders":5}}}}}'
 where id = 'dddddddd-0000-4000-8000-0000000000c5';
select pg_temp.act('dddddddd-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ begin
  if (public.partner_standing('driver', 'drv-3') #>> '{limits,maxOpenOrders}') <> '2' then raise exception 'standing: probation caps missing'; end if;
  if (public.partner_standing('supplier', 'sup-1') -> 'limits') <> 'null'::jsonb then raise exception 'standing: caps on a gold partner'; end if;
  if (public.partner_standing('supplier', 'unknown') -> 'limits') <> 'null'::jsonb then raise exception 'standing: caps on an unknown partner'; end if;
end $$;
reset role;

select pg_temp.act(null) \g /dev/null
set role anon;
do $$ declare ok boolean := false; begin
  begin perform public.partner_portal_commit('[]'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_portal_commit'; end if;
  ok := false;
  begin perform public.partner_claim(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_claim'; end if;
  ok := false;
  begin perform public.partner_policy(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_policy';
  end if;
  ok := false;
  begin perform public.partner_dispute_counterparty('dddddddd-0000-4000-8000-0000000000c3'); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'anon executes partner_dispute_counterparty'; end if;
end $$;
reset role;

do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'partner_%' and p.prosecdef
               and not coalesce('search_path=""' = any(p.proconfig), false)) then
    raise exception 'a partners definer function has a search_path';
  end if;
end $$;
select 'PARTNERS_DB_TESTS_PASSED';
