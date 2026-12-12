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
        'suspendedUntil', d.data #>> '{suspensions,0,until}')
     from public.partner_docs d
     where d.kind = 'partner' and d.partner_kind = p_kind and d.data #>> '{ref,refId}' = p_ref
     order by d.updated_at desc limit 1),
    jsonb_build_object('version', 1, 'partnerId', null, 'status', 'active', 'tier', null, 'suspended', false, 'canTransact', true));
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
