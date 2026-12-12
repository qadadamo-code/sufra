-- Sufra OS — الشركاء والثقة (Partners & Trust), 2026-12-12. Spec: docs/spec/partners-trust.md.
--   partner_docs    one table for the whole partners domain, by kind:
--                     application  a public application (wizard state, checks, score, decision)
--                     partner      an approved partner (status, tier, KPIs, warnings, suspensions)
--                     review       a reviewer's note / checklist snapshot       (platform only)
--                     dispute      a dispute between two partners (24/48/72 h)
--                     escrow       an escrow hold for one transaction
--                     ledger       a compensation / penalty / bonus entry (idempotent by data->>'ref')
--                     rating       a two-way rating after a real transaction
--                     flag         a fraud / risk flag                          (platform only)
--                     appeal       a partner's appeal
--                     policy       the platform policy (one row)                (platform only)
--                     audit        who did what (document views included)       (platform only)
--                     txn          a trust transaction (Market order, shipment, delivery) — buyer, seller, carrier
--                     meta         the readable-code counter (one row)
--                   org_id    = the partner organisation (application id until approval, then the partner id; for a
--                               restaurant partner: the restaurant id). branch_id = a branch / hub when it applies.
--   partner_users   which signed-in users act for which partner org (portal accounts)
--   bucket "partner-docs"  PRIVATE: <org_id>/<slot>/<uuid>.<ext>; the app only ever gets short-lived signed URLs
--                   (/api/partners with the service role — needs owner setup: SUPABASE_SERVICE_ROLE_KEY)
-- New objects only: no existing row changes.

create table if not exists public.partner_docs (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null,
  branch_id    uuid,
  kind         text not null check (kind in ('application', 'partner', 'review', 'dispute', 'escrow', 'ledger', 'rating', 'flag', 'appeal', 'policy', 'audit', 'txn', 'meta')),
  partner_kind text check (partner_kind in ('supplier', 'shipping_company', 'delivery_company', 'driver', 'restaurant')),
  code         text not null default '',
  name         text not null default '',
  status       text not null default 'draft',
  data         jsonb not null default '{}',
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
-- the kind list grew (txn, meta) after the first version of this file: re-assert it on databases that already have the table
alter table public.partner_docs drop constraint if exists partner_docs_kind_check;
alter table public.partner_docs add constraint partner_docs_kind_check check (kind in ('application', 'partner', 'review', 'dispute', 'escrow', 'ledger', 'rating', 'flag', 'appeal', 'policy', 'audit', 'txn', 'meta'));
create index if not exists partner_docs_kind on public.partner_docs (kind, status, updated_at desc);
create index if not exists partner_docs_org on public.partner_docs (org_id, kind);
create unique index if not exists partner_docs_policy on public.partner_docs ((kind)) where kind = 'policy';
create unique index if not exists partner_docs_ledger_ref on public.partner_docs ((data ->> 'ref')) where kind = 'ledger';

create table if not exists public.partner_users (
  user_id    uuid not null references auth.users (id) on delete cascade,
  org_id     uuid not null,
  role       text not null default 'owner' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (user_id, org_id)
);

drop trigger if exists partner_docs_updated on public.partner_docs;
create trigger partner_docs_updated before update on public.partner_docs for each row execute function public.set_updated_at();

alter table public.partner_docs enable row level security;
alter table public.partner_users enable row level security;
revoke all on public.partner_docs from anon;
revoke all on public.partner_users from anon;
grant select, insert, update, delete on public.partner_docs to authenticated;
grant select on public.partner_users to authenticated;

-- does the signed-in user act for this partner org? (portal account, or a member of the restaurant that is the partner)
create or replace function public.partner_member(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.partner_users u where u.user_id = auth.uid() and u.org_id = p_org)
      or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.restaurant_id = p_org and m.active);
$$;
revoke execute on function public.partner_member(uuid) from public, anon;
grant execute on function public.partner_member(uuid) to authenticated;

drop policy if exists partner_users_select on public.partner_users;
create policy partner_users_select on public.partner_users for select to authenticated using (user_id = auth.uid() or public.is_platform_admin());

drop policy if exists partner_docs_select on public.partner_docs;
drop policy if exists partner_docs_insert on public.partner_docs;
drop policy if exists partner_docs_update on public.partner_docs;
drop policy if exists partner_docs_delete on public.partner_docs;
-- platform admins see everything; a partner sees its own org rows except the platform-only kinds, plus disputes /
-- escrows / ratings it is a party to (data->'parties' lists the org ids)
create policy partner_docs_select on public.partner_docs for select to authenticated using (
  public.is_platform_admin()
  or kind = 'meta'
  or (kind not in ('review', 'flag', 'policy', 'audit')
      and (public.partner_member(org_id)
           or (kind in ('dispute', 'escrow', 'rating', 'txn') and exists (
                 select 1 from jsonb_array_elements_text(coalesce(data -> 'parties', '[]'::jsonb)) p(org)
                 where p.org ~ '^[0-9a-f-]{36}$' and public.partner_member(p.org::uuid)))))
);
-- a partner may file an appeal, a dispute or a rating for itself; everything else is written by the platform
create policy partner_docs_insert on public.partner_docs for insert to authenticated with check (
  public.is_platform_admin()
  or (public.partner_member(org_id) and kind in ('appeal', 'dispute', 'rating') and status in ('open', 'posted'))
);
-- only the platform changes rows (decisions, tiers, escrow); partners act through the API / definer functions
create policy partner_docs_update on public.partner_docs for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy partner_docs_delete on public.partner_docs for delete to authenticated using (public.is_platform_admin() and kind not in ('audit', 'ledger'));

-- ─── what other modules may know about any partner: status, tier, suspended — nothing else ───
create or replace function public.partner_standing(p_kind text, p_ref text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object(
        'version', 1, 'partnerId', d.id, 'status', d.status, 'tier', d.data ->> 'tier',
        'suspended', d.status in ('suspended', 'banned'), 'canTransact', d.status = 'active',
        'suspendedUntil', d.data #>> '{suspensions,0,until}',
        -- added: the probation caps from the policy while the partner is on probation (Market / Logistics)
        'limits', case when d.data ->> 'tier' = 'probation'
                       then (select pol.data #> array['kinds', p_kind, 'tiers', 'probationCaps'] from public.partner_docs pol where pol.kind = 'policy' limit 1) end)
     from public.partner_docs d
     where d.kind = 'partner' and d.partner_kind = p_kind and d.data #>> '{ref,refId}' = p_ref
     order by d.updated_at desc limit 1),
    jsonb_build_object('version', 1, 'partnerId', null, 'status', 'active', 'tier', null, 'suspended', false, 'canTransact', true, 'limits', null));
$$;
revoke execute on function public.partner_standing(text, text) from public, anon;
grant execute on function public.partner_standing(text, text) to authenticated;

-- ─── a signed-in partner user (re)submits its own application; review fields are never taken from the caller ───
create or replace function public.partner_submit_application(p_app jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_app ->> 'id')::uuid;
  v_kind text := p_app ->> 'kind';
  v_status text := coalesce(p_app ->> 'status', 'draft');
  v_row public.partner_docs;
  v_clean jsonb;
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if v_kind not in ('supplier', 'shipping_company', 'delivery_company', 'driver', 'restaurant') then raise exception 'bad kind' using errcode = '22023'; end if;
  if v_status not in ('draft', 'submitted', 'info_requested') then raise exception 'bad status' using errcode = '22023'; end if;
  if coalesce(p_app ->> 'resumeCode', '') !~ '^[A-HJ-NP-Z2-9]{8}$' then raise exception 'bad resume code' using errcode = '22023'; end if;
  if length(p_app::text) > 200000 then raise exception 'too large' using errcode = '22023'; end if;
  v_clean := p_app || jsonb_build_object('decision', null, 'pendingApproval', null, 'ticks', '{}'::jsonb, 'assignee', null, 'partnerId', null, 'score', null, 'risk', null);
  select * into v_row from public.partner_docs where id = v_id;
  if found then
    if v_row.kind <> 'application' or v_row.created_by is distinct from auth.uid() or v_row.status not in ('draft', 'info_requested') then
      raise exception 'not your application or already in review' using errcode = '42501';
    end if;
    update public.partner_docs set data = v_clean, status = v_status, name = left(coalesce(p_app #>> '{profile,name}', ''), 160) where id = v_id;
  else
    insert into public.partner_docs (id, org_id, kind, partner_kind, code, name, status, data, created_by)
      values (v_id, v_id, 'application', v_kind, left(coalesce(p_app ->> 'code', ''), 40), left(coalesce(p_app #>> '{profile,name}', ''), 160), v_status, v_clean, auth.uid());
    insert into public.partner_users (user_id, org_id) values (auth.uid(), v_id) on conflict do nothing;
  end if;
  insert into public.partner_docs (org_id, kind, status, data) values (v_id, 'audit', 'posted', jsonb_build_object('action', 'application.' || v_status, 'by', auth.uid()));
  return v_id;
end $$;
revoke execute on function public.partner_submit_application(jsonb) from public, anon;
grant execute on function public.partner_submit_application(jsonb) to authenticated;

-- ─── storage: private bucket for partner documents (Supabase only; plain-Postgres test runs have no storage) ───
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('partner-docs', 'partner-docs', false, 8388608, array['image/jpeg','image/png','image/webp','application/pdf'])
      on conflict (id) do update set public = false;
    begin
      execute $p$create policy partner_docs_read on storage.objects for select to authenticated
        using (bucket_id = 'partner-docs' and (public.is_platform_admin() or public.partner_member(((storage.foldername(name))[1])::uuid)))$p$;
    exception when duplicate_object then null;
    end;
    begin
      execute $p$create policy partner_docs_write on storage.objects for insert to authenticated
        with check (bucket_id = 'partner-docs' and (public.is_platform_admin() or public.partner_member(((storage.foldername(name))[1])::uuid)))$p$;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

alter table public.partner_docs replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.partner_docs;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- ═════════════ partner portal: phone sign-in, the policy partners may read, and partner writes ═════════════

-- the policy without the platform's fraud thresholds and model settings (portal: tier progress, dispute clocks)
create or replace function public.partner_policy() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select d.data - 'admin' - 'smart' from public.partner_docs d where d.kind = 'policy' order by d.updated_at desc limit 1), '{}'::jsonb);
$$;
revoke execute on function public.partner_policy() from public, anon;
grant execute on function public.partner_policy() to authenticated;

-- a user who signed in with an SMS code (Supabase Auth phone provider) is linked to the approved partners that carry the
-- same mobile (last 10 digits: 01001234510 = +201001234510). Returns every partner org the user acts for.
create or replace function public.partner_claim() returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text;
  v_new int;
  v_orgs uuid[];
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 10) into v_phone
    from auth.users u where u.id = auth.uid() and u.phone_confirmed_at is not null;
  if coalesce(length(v_phone), 0) <> 10 then return '{}'::uuid[]; end if;
  insert into public.partner_users (user_id, org_id, role)
    select distinct auth.uid(), d.org_id, 'owner' from public.partner_docs d
     where d.kind = 'partner' and d.partner_kind is distinct from 'restaurant' and d.status <> 'banned'
       and right(regexp_replace(coalesce(d.data ->> 'phone', ''), '\D', '', 'g'), 10) = v_phone
  on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new > 0 then
    insert into public.partner_docs (org_id, kind, status, data)
      values ('00000000-0000-0000-0000-000000000000', 'audit', 'posted',
              jsonb_build_object('action', 'portal.linked', 'actor', 'partner', 'entity', 'partner_user', 'entityId', auth.uid(), 'after', jsonb_build_object('links', v_new), 'via', 'portal', 'at', now()));
  end if;
  select coalesce(array_agg(pu.org_id), '{}'::uuid[]) into v_orgs from public.partner_users pu where pu.user_id = auth.uid();
  return v_orgs;
end $$;
revoke execute on function public.partner_claim() from public, anon;
grant execute on function public.partner_claim() to authenticated;

-- is the signed-in user one of the sides of a shared row? (its org, or one of data->'parties')
create or replace function public.partner_is_party(p_org uuid, p_data jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.partner_member(p_org) or exists (
    select 1 from jsonb_array_elements_text(coalesce(p_data -> 'parties', '[]'::jsonb)) p(org)
     where p.org ~ '^[0-9a-f-]{36}$' and public.partner_member(p.org::uuid));
$$;
revoke execute on function public.partner_is_party(uuid, jsonb) from public, anon;
grant execute on function public.partner_is_party(uuid, jsonb) to authenticated;

-- arr_new starts with every element of arr_old, unchanged (append-only lists: timeline, evidence, events)
create or replace function public.partner_appends(p_old jsonb, p_new jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(coalesce(p_new, '[]'::jsonb)) = 'array'
     and jsonb_array_length(coalesce(p_new, '[]'::jsonb)) >= jsonb_array_length(coalesce(p_old, '[]'::jsonb))
     and coalesce((select jsonb_agg(x.v order by x.i) from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) with ordinality x(v, i)
                    where x.i <= jsonb_array_length(coalesce(p_old, '[]'::jsonb))), '[]'::jsonb) = coalesce(p_old, '[]'::jsonb);
$$;
revoke execute on function public.partner_appends(jsonb, jsonb) from public, anon;
grant execute on function public.partner_appends(jsonb, jsonb) to authenticated;

/*
 * Everything a partner or a restaurant changes in the cloud goes through here: the app computes the new rows with the
 * same rules as the platform, and this function lets through only what a side may change. Any other change → error,
 * nothing written (one transaction). Money never moves here: no escrow, no ledger — the platform's daily run applies
 * receipts, freezes and agreed settlements recorded on the txn / dispute rows.
 *   partner  (own)    warnings: acknowledgedAt only · appeals: new ones, status open · docs: re-uploads (status uploaded)
 *   txn      (side)   receipt once (delivered → received) · → disputed · new txn as the buyer (placed / delivered)
 *   dispute  (side)   new one as the claimant on a txn it is a side of · timeline / evidence append · open → responded
 *                     → resolved (settlement = the last offer) · → escalated · decided → appealed
 *   rating   (rater)  once per txn and side, hidden until the window ends
 *   meta              the readable-code counter, forward by at most 50
 *   audit             appended, marked as written from the portal with the user id
 */
create or replace function public.partner_portal_commit(p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_op text;
  v_kind text;
  v_id uuid;
  v_org uuid;
  v_new jsonb;
  v_old public.partner_docs;
  v_txn public.partner_docs;
  v_n integer := 0;
  v_from text;
  v_to text;
  v_offer jsonb;
  c_nil constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50 or length(p_rows::text) > 400000 then
    raise exception 'bad rows' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_op := r ->> 'op';
    v_kind := r ->> 'kind';
    v_new := r -> 'data';
    if coalesce(r ->> 'id', '') !~ '^[0-9a-f-]{36}$' or jsonb_typeof(v_new) <> 'object' or v_op not in ('insert', 'update') then
      raise exception 'bad row' using errcode = '22023';
    end if;
    v_id := (r ->> 'id')::uuid;
    v_org := case when coalesce(r ->> 'org_id', '') ~ '^[0-9a-f-]{36}$' then (r ->> 'org_id')::uuid end;
    select * into v_old from public.partner_docs where id = v_id for update;
    if v_op = 'insert' and found then
      if v_kind = 'audit' then continue; end if; -- a retried write
      raise exception 'row exists' using errcode = '23505';
    end if;
    if v_op = 'update' and (not found or v_old.kind <> v_kind) then raise exception 'not allowed: % %', v_kind, v_op using errcode = '42501'; end if;

    if v_kind = 'audit' and v_op = 'insert' then
      insert into public.partner_docs (id, org_id, kind, status, data)
        values (v_id, c_nil, 'audit', 'posted', (v_new - 'device') || jsonb_build_object('via', 'portal', 'uid', auth.uid(), 'device', 'portal'));

    elsif v_kind = 'meta' and v_op = 'update' then
      if coalesce((v_new ->> 'seq')::bigint, 0) <= coalesce((v_old.data ->> 'seq')::bigint, 0)
         or (v_new ->> 'seq')::bigint > coalesce((v_old.data ->> 'seq')::bigint, 0) + 50 then
        continue; -- another device moved the counter: keep the higher one
      end if;
      update public.partner_docs set data = v_old.data || jsonb_build_object('seq', (v_new ->> 'seq')::bigint) where id = v_id;

    elsif v_kind = 'partner' and v_op = 'update' then
      if not public.partner_member(v_old.org_id) then raise exception 'not allowed: partner' using errcode = '42501'; end if;
      if (v_new - array['warnings', 'appeals', 'docs', 'updatedAt']) <> (v_old.data - array['warnings', 'appeals', 'docs', 'updatedAt']) then
        raise exception 'not allowed: partner fields' using errcode = '42501';
      end if;
      -- warnings: the same list; only an empty acknowledgedAt may be filled
      if jsonb_array_length(coalesce(v_new -> 'warnings', '[]')) <> jsonb_array_length(coalesce(v_old.data -> 'warnings', '[]'))
         or exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'warnings', '[]')) with ordinality n(v, i)
                     join jsonb_array_elements(coalesce(v_old.data -> 'warnings', '[]')) with ordinality o(v, i) using (i)
                    where (n.v - 'acknowledgedAt') <> (o.v - 'acknowledgedAt')
                       or (o.v -> 'acknowledgedAt' <> 'null'::jsonb and o.v -> 'acknowledgedAt' <> n.v -> 'acknowledgedAt')) then
        raise exception 'not allowed: warnings' using errcode = '42501';
      end if;
      -- appeals: every old one unchanged; new ones open and undecided
      if exists (select 1 from jsonb_array_elements(coalesce(v_old.data -> 'appeals', '[]')) o(v)
                  where not (coalesce(v_new -> 'appeals', '[]') @> jsonb_build_array(o.v)))
         or exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'appeals', '[]')) n(v)
                     where not (coalesce(v_old.data -> 'appeals', '[]') @> jsonb_build_array(n.v))
                       and (n.v ->> 'status' <> 'open' or n.v -> 'decidedBy' <> 'null'::jsonb)) then
        raise exception 'not allowed: appeals' using errcode = '42501';
      end if;
      -- documents: a changed or new one is "uploaded" (the platform accepts it); a slot is only replaced, never emptied
      if exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'docs', '[]')) n(v)
                  where not (coalesce(v_old.data -> 'docs', '[]') @> jsonb_build_array(n.v)) and n.v ->> 'status' <> 'uploaded')
         or exists (select 1 from jsonb_array_elements(coalesce(v_old.data -> 'docs', '[]')) o(v)
                     where not (coalesce(v_new -> 'docs', '[]') @> jsonb_build_array(o.v))
                       and not exists (select 1 from jsonb_array_elements(coalesce(v_new -> 'docs', '[]')) n(v) where n.v ->> 'slot' = o.v ->> 'slot')) then
        raise exception 'not allowed: documents' using errcode = '42501';
      end if;
      update public.partner_docs set data = v_new where id = v_id;

    elsif v_kind = 'txn' then
      if v_op = 'insert' then
        if v_org is null or not public.partner_member(v_org) or coalesce(r ->> 'status', '') not in ('placed', 'delivered')
           or v_new -> 'receipt' <> 'null'::jsonb or v_new ->> 'status' <> r ->> 'status' or not (v_new -> 'parties' @> to_jsonb(array[v_org::text])) then
          raise exception 'not allowed: new txn' using errcode = '42501';
        end if;
        insert into public.partner_docs (id, org_id, kind, partner_kind, code, status, data)
          values (v_id, v_org, 'txn', r ->> 'partner_kind', left(coalesce(r ->> 'code', ''), 40), r ->> 'status', v_new);
      else
        if not public.partner_is_party(v_old.org_id, v_old.data) then raise exception 'not allowed: txn' using errcode = '42501'; end if;
        -- an agreed settlement closes the txn in the app; here the platform's daily run closes it with the money
        if v_new ->> 'status' = 'closed' and v_old.data ->> 'status' in ('received', 'disputed') then continue; end if;
        if (v_new - array['status', 'receipt']) <> (v_old.data - array['status', 'receipt'])
           or (v_old.data -> 'receipt' <> 'null'::jsonb and v_new -> 'receipt' <> v_old.data -> 'receipt')
           or not ((v_new ->> 'status') = (v_old.data ->> 'status')
                   or (v_old.data ->> 'status' = 'delivered' and v_new ->> 'status' = 'received' and v_new -> 'receipt' <> 'null'::jsonb)
                   or (v_old.data ->> 'status' in ('delivered', 'received') and v_new ->> 'status' = 'disputed')) then
          raise exception 'not allowed: txn change' using errcode = '42501';
        end if;
        update public.partner_docs set data = v_new, status = v_new ->> 'status' where id = v_id;
      end if;

    elsif v_kind = 'dispute' then
      if v_op = 'insert' then
        select * into v_txn from public.partner_docs where id = (case when coalesce(v_new ->> 'txnId', '') ~ '^[0-9a-f-]{36}$' then (v_new ->> 'txnId')::uuid end) and kind = 'txn';
        if not found or v_org is null or not public.partner_member(v_org)
           or not public.partner_is_party(v_txn.org_id, v_txn.data)
           or v_new ->> 'status' <> 'open' or v_new -> 'decision' <> 'null'::jsonb or v_new -> 'settlement' <> 'null'::jsonb
           or not (v_new -> 'parties' @> to_jsonb(array[v_org::text]))
           or not (coalesce(v_txn.data -> 'parties', '[]') @> coalesce(v_new -> 'parties', '[]'))
           or (v_new ->> 'claimed')::numeric <= 0 or (v_new ->> 'claimed')::numeric > (v_txn.data ->> 'amount')::numeric then
          raise exception 'not allowed: new dispute' using errcode = '42501';
        end if;
        insert into public.partner_docs (id, org_id, kind, code, status, data)
          values (v_id, v_org, 'dispute', left(coalesce(r ->> 'code', ''), 40), 'open', v_new);
      else
        if not public.partner_is_party(v_old.org_id, v_old.data) then raise exception 'not allowed: dispute' using errcode = '42501'; end if;
        v_from := v_old.data ->> 'status';
        v_to := v_new ->> 'status';
        if (v_new - array['status', 'settlement', 'timeline', 'evidence']) <> (v_old.data - array['status', 'settlement', 'timeline', 'evidence'])
           or not public.partner_appends(v_old.data -> 'timeline', v_new -> 'timeline')
           or not public.partner_appends(v_old.data -> 'evidence', v_new -> 'evidence')
           or not (v_to = v_from
                   or (v_from = 'open' and v_to in ('responded', 'escalated'))
                   or (v_from = 'responded' and v_to in ('resolved', 'escalated'))
                   or (v_from = 'decided' and v_to = 'appealed')) then
          raise exception 'not allowed: dispute change' using errcode = '42501';
        end if;
        if v_to = 'resolved' and v_from <> 'resolved' then
          select x.v into v_offer from jsonb_array_elements(v_old.data -> 'timeline') with ordinality x(v, i) where x.v ->> 'action' = 'offer' order by x.i desc limit 1;
          if v_offer is null or v_new -> 'settlement' <> v_offer -> 'amount' then raise exception 'not allowed: settlement' using errcode = '42501'; end if;
        elsif v_new -> 'settlement' is distinct from v_old.data -> 'settlement' then
          raise exception 'not allowed: settlement' using errcode = '42501';
        end if;
        update public.partner_docs set data = v_new, status = v_to where id = v_id;
      end if;

    elsif v_kind = 'rating' and v_op = 'insert' then
      select * into v_txn from public.partner_docs where id = (case when coalesce(v_new ->> 'txnId', '') ~ '^[0-9a-f-]{36}$' then (v_new ->> 'txnId')::uuid end) and kind = 'txn';
      if not found or v_org is null or not public.partner_member(v_org) or not public.partner_is_party(v_txn.org_id, v_txn.data)
         or v_new -> 'revealedAt' <> 'null'::jsonb or (v_new ->> 'stars')::int not between 1 and 5
         or exists (select 1 from public.partner_docs d where d.kind = 'rating' and d.data ->> 'txnId' = v_new ->> 'txnId' and d.org_id = v_org) then
        raise exception 'not allowed: rating' using errcode = '42501';
      end if;
      insert into public.partner_docs (id, org_id, kind, status, data) values (v_id, v_org, 'rating', 'posted', v_new);

    else
      raise exception 'not allowed: % %', v_kind, v_op using errcode = '42501';
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function public.partner_portal_commit(jsonb) from public, anon;
grant execute on function public.partner_portal_commit(jsonb) to authenticated;

-- ═════════════ the other side of a dispute, for the portal: display name + kind + tier, nothing else ═════════════
-- RLS hides the other partner's row from a side; this returns only what the dispute screen shows. The caller must act
-- for one side (partner_users / restaurant membership of the claimant org or one of data->'parties'); otherwise 42501.
-- A side not onboarded as a partner (e.g. a restaurant): its restaurant name; unknown → name null, kind from the ref.
create or replace function public.partner_dispute_counterparty(p_dispute uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid;
  v_data jsonb;
  v_parties uuid[];
  v_mine uuid;
  v_other uuid;
  v_ref jsonb;
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select d.org_id, d.data into v_org, v_data from public.partner_docs d where d.id = p_dispute and d.kind = 'dispute';
  if not found then raise exception 'not a side of this dispute' using errcode = '42501'; end if;
  select array_agg(distinct x.o) into v_parties from (
    select v_org as o
    union all
    select p.org::uuid from jsonb_array_elements_text(coalesce(v_data -> 'parties', '[]'::jsonb)) p(org) where p.org ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) x;
  select o into v_mine from unnest(v_parties) o where public.partner_member(o) limit 1;
  if v_mine is null then raise exception 'not a side of this dispute' using errcode = '42501'; end if;
  select o into v_other from unnest(v_parties) o where o <> v_mine and not public.partner_member(o) limit 1;
  -- the ref of the other side (the claimant's org is the row's org_id)
  v_ref := case when v_mine = v_org then v_data -> 'against' else v_data -> 'openedBy' end;
  if v_other is not null then
    select jsonb_build_object('name', d.name, 'kind', d.partner_kind, 'tier', d.data ->> 'tier') into v_out
      from public.partner_docs d where d.kind = 'partner' and d.org_id = v_other order by d.updated_at desc limit 1;
    if v_out is null then
      select jsonb_build_object('name', coalesce(r.name ->> 'ar', r.name ->> 'en'), 'kind', 'restaurant', 'tier', null) into v_out
        from public.restaurants r where r.id = v_other;
    end if;
  end if;
  return coalesce(v_out, jsonb_build_object('name', null, 'kind', v_ref ->> 'kind', 'tier', null));
end $$;
revoke execute on function public.partner_dispute_counterparty(uuid) from public, anon;
grant execute on function public.partner_dispute_counterparty(uuid) to authenticated;
