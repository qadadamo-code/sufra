-- Tamper-evident audit chain (2026-12-12). docs/security-audit.md · docs/spec/security.md (Audit).
--
-- Every sensitive write (money in/out, voids, discounts, refunds, cash, payroll, people and permissions, settings,
-- approvals, devices) appends one row per restaurant to public.audit_chain:
--     hash = sha256(prev_hash || canonical_json(entry))
-- Rows can't be edited or deleted (triggers refuse, even for the table owner outside a superuser session), and any
-- change made by bypassing the triggers breaks the chain at that row: audit_chain_verify() names the first broken seq.
-- The chain never holds secrets: PIN hashes, device secrets and tokens are reduced to "changed: true".
-- Owners can anchor the head hash outside the database (audit_chain_head(), e.g. in the daily report e-mail) so even a
-- rewrite of the whole chain by a database superuser is detectable afterwards.

create table if not exists public.audit_chain (
  id               bigint generated always as identity primary key,
  restaurant_id    uuid not null,
  seq              bigint not null,
  at               timestamptz not null default clock_timestamp(),
  table_name       text not null,
  row_id           text,
  op               text not null check (op in ('I', 'U', 'D')),
  actor_uid        uuid,
  actor_membership uuid,
  device_id        text,
  summary          jsonb not null default '{}'::jsonb,
  prev_hash        text not null,
  hash             text not null,
  unique (restaurant_id, seq)
);
create index if not exists audit_chain_table_idx on public.audit_chain (restaurant_id, table_name, at desc);
alter table public.audit_chain enable row level security;
revoke all on public.audit_chain from anon, authenticated;
grant select on public.audit_chain to authenticated;
drop policy if exists audit_chain_select on public.audit_chain;
create policy audit_chain_select on public.audit_chain for select to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,accountant}'));

-- which tables are chained, and which of their columns count (null = every column except secrets)
create table if not exists sufra_security.audited (
  table_name text primary key,
  watch      text[],
  note       text not null default ''
);
insert into sufra_security.audited (table_name, watch, note) values
  ('payments', null, 'money in'), ('payment_refunds', null, 'refunds'), ('payment_intents', array['status', 'amount', 'refunded', 'kind'], 'online payments'),
  ('cash_movements', null, 'cash in/out'), ('cash_transfers', null, 'cash between boxes'), ('shifts', null, 'cashier shifts and counts'),
  ('checks', array['status', 'discount', 'discount_total', 'discount_approved_by', 'discount_reason', 'total', 'paid'], 'discounts, voids, closing'),
  ('order_items', array['voided_by', 'void_reason', 'status', 'qty', 'price', 'discount'], 'voids and price changes'),
  ('payroll_runs', null, 'payroll'), ('payroll_adjustments', null, 'payroll'), ('staff_advances', null, 'advances'),
  ('memberships', array['role', 'active', 'branch_ids', 'pin_hash', 'user_id', 'email', 'phone', 'name'], 'people and permissions'),
  ('settings', null, 'restaurant settings'), ('expenses', null, 'expenses'), ('journal_drafts', null, 'accounting'),
  ('fin_entries', null, 'accounting'), ('receipts', null, 'receipts'),
  ('staff_requests', array['status', 'kind'], 'approvals, safe moves, day close'),
  ('step_up_grants', null, 'manager PIN approvals'), ('security_devices', array['status', 'label'], 'devices'),
  ('payment_accounts', array['provider', 'active', 'vault_secret_id'], 'payment gateway accounts'),
  ('whatsapp_accounts', array['active', 'token_secret_id'], 'messaging accounts')
on conflict (table_name) do update set watch = excluded.watch, note = excluded.note;

create or replace function sufra_security.chain_append(p_rid uuid, p_table text, p_row text, p_op text, p_summary jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare prev text; n bigint; mem uuid; ts timestamptz := clock_timestamp(); entry jsonb;
begin
  if p_rid is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit_chain:' || p_rid::text, 0));
  select c.seq, c.hash into n, prev from public.audit_chain c where c.restaurant_id = p_rid order by c.seq desc limit 1;
  n := coalesce(n, 0) + 1;
  prev := coalesce(prev, repeat('0', 64));
  if auth.uid() is not null then
    select m.id into mem from public.memberships m where m.restaurant_id = p_rid and m.user_id = auth.uid() and m.active limit 1;
  end if;
  entry := jsonb_build_object('rid', p_rid, 'seq', n, 'at', to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                              'table', p_table, 'row', p_row, 'op', p_op, 'uid', auth.uid(), 'member', mem,
                              'device', public.req_device(), 'summary', coalesce(p_summary, '{}'::jsonb));
  insert into public.audit_chain (restaurant_id, seq, at, table_name, row_id, op, actor_uid, actor_membership, device_id, summary, prev_hash, hash)
  values (p_rid, n, ts, p_table, p_row, p_op, auth.uid(), mem, public.req_device(), coalesce(p_summary, '{}'::jsonb), prev,
          encode(extensions.digest(prev || entry::text, 'sha256'), 'hex'));
end $$;

create or replace function sufra_security.chain_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  secret constant text[] := array['pin_hash', 'secret_hash', 'token_hash', 'password', 'encrypted_password', 'api_key', 'secret'];
  w text[]; b jsonb; a jsonb; changed text[]; summ jsonb; k text; rid uuid;
begin
  select x.watch into w from sufra_security.audited x where x.table_name = tg_table_name;
  if tg_op <> 'INSERT' then b := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then a := to_jsonb(new); end if;
  rid := coalesce((coalesce(a, b) ->> 'restaurant_id')::uuid, case when tg_table_name = 'restaurants' then (coalesce(a, b) ->> 'id')::uuid end);
  if rid is null then return null; end if;
  if tg_op = 'UPDATE' then
    select array_agg(e.key order by e.key) into changed from jsonb_each(a) e
     where e.key <> 'updated_at' and e.value is distinct from b -> e.key and (w is null or e.key = any(w));
    if changed is null then return null; end if;   -- nothing that matters changed
  end if;
  -- the entry: watched columns (or all), secrets reduced to a flag
  summ := '{}'::jsonb;
  for k in select e.key from jsonb_each(coalesce(a, b)) e where w is null or e.key = any(w) or e.key in ('id', 'branch_id') loop
    if k = any(secret) or k like '%secret%' or k like '%token%' then
      summ := summ || jsonb_build_object(k || '_changed', tg_op = 'UPDATE' and k = any(coalesce(changed, '{}')));
    else
      summ := summ || jsonb_build_object(k, (coalesce(a, b)) -> k);
    end if;
  end loop;
  if tg_op = 'UPDATE' then
    summ := summ || jsonb_build_object('_changed', to_jsonb(changed));
    summ := summ || jsonb_build_object('_before', (select coalesce(jsonb_object_agg(c, case when c = any(secret) then to_jsonb('***'::text) else b -> c end), '{}'::jsonb)
                                                   from unnest(changed) c));
  end if;
  perform sufra_security.chain_append(rid, tg_table_name, coalesce(a, b) ->> 'id', left(tg_op, 1), summ);
  return null;
end $$;

create or replace function sufra_security.chain_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_chain is append-only' using errcode = '42501';
end $$;
drop trigger if exists audit_chain_no_update on public.audit_chain;
create trigger audit_chain_no_update before update or delete on public.audit_chain
  for each row execute function sufra_security.chain_immutable();
drop trigger if exists audit_chain_no_truncate on public.audit_chain;
create trigger audit_chain_no_truncate before truncate on public.audit_chain
  for each statement execute function sufra_security.chain_immutable();

-- attach the chain to every audited table that exists (re-runnable: apply.sh calls it after later migrations)
create or replace function sufra_security.attach_chain() returns int
language plpgsql security definer set search_path = '' as $$
declare t record; n int := 0;
begin
  for t in select x.table_name from sufra_security.audited x where to_regclass('public.' || quote_ident(x.table_name)) is not null loop
    if not exists (select 1 from pg_trigger g where g.tgrelid = ('public.' || quote_ident(t.table_name))::regclass and g.tgname = 'zz_audit_chain') then
      execute format('create trigger zz_audit_chain after insert or update or delete on public.%I for each row execute function sufra_security.chain_trigger()', t.table_name);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function sufra_security.attach_chain() from public, anon, authenticated;
do $$ begin perform sufra_security.attach_chain(); end $$;

-- verify: recompute every hash in order. Returns ok, rows checked, and the first broken seq (if any).
create or replace function public.audit_chain_verify(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; prev text := repeat('0', 64); expect bigint := 1; entry jsonb; h text; n int := 0;
begin
  if auth.uid() is not null and not public.has_role(p_restaurant_id, '{owner,admin,accountant}') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for c in select * from public.audit_chain a where a.restaurant_id = p_restaurant_id order by a.seq loop
    if c.seq <> expect then
      return jsonb_build_object('ok', false, 'checked', n, 'broken_at', expect, 'reason', 'missing row');
    end if;
    if c.prev_hash <> prev then
      return jsonb_build_object('ok', false, 'checked', n, 'broken_at', c.seq, 'reason', 'link');
    end if;
    entry := jsonb_build_object('rid', c.restaurant_id, 'seq', c.seq, 'at', to_char(c.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                                'table', c.table_name, 'row', c.row_id, 'op', c.op, 'uid', c.actor_uid, 'member', c.actor_membership,
                                'device', c.device_id, 'summary', c.summary);
    h := encode(extensions.digest(prev || entry::text, 'sha256'), 'hex');
    if h <> c.hash then
      return jsonb_build_object('ok', false, 'checked', n, 'broken_at', c.seq, 'reason', 'content');
    end if;
    prev := c.hash; expect := expect + 1; n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'checked', n, 'head', prev);
end $$;

create or replace function public.audit_chain_head(p_restaurant_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null or public.has_role(p_restaurant_id, '{owner,admin,accountant}') then
    (select jsonb_build_object('seq', a.seq, 'hash', a.hash, 'at', a.at) from public.audit_chain a
      where a.restaurant_id = p_restaurant_id order by a.seq desc limit 1) end
$$;

insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
  ('audit_chain_verify', false, true, 'audit'), ('audit_chain_head', false, true, 'audit')
on conflict (fn) do nothing;
do $$ begin perform sufra_security.lockdown(); end $$;
