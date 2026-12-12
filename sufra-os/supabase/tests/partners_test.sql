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

do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'partner_%' and p.prosecdef
               and not coalesce(p.proconfig::text like '%search_path=""%', false)) then
    raise exception 'a partners definer function has a search_path';
  end if;
end $$;
select 'PARTNERS_DB_TESTS_PASSED';
