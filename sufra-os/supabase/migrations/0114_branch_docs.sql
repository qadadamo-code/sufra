-- Sufra OS — الفروع والصالة (branch_docs), 2026-12-12. Spec: docs/spec/branches-hall.md.
--   One table for the documents of the Branches & Hall team (src/data/branchTypes.ts), one row per document; `kind` says
--   what `data` holds:
--     organisation     settings (one per restaurant), brand, profile (one per branch)
--     rules            rules (a rule layer: org / brand / branch, with HQ locks), policy (a pushed policy + acks)
--     staff            assignment (member ↔ branch ↔ role), loan (loan / transfer with approvals), headcount
--     sourcing         source, sourcing (routing rule), transfer (inter-branch transfer document), budget, chain,
--                      stock-pos (a branch's stock snapshot for transfer suggestions)
--     HQ               day-stat (a branch's day), live (a pushed live snapshot)
--     hall             waitlist (walk-in), table-state (eating / paid sub-states and who moved the table)
--   Rows are scoped by restaurant (org) and branch: a member restricted to some branches sees only those branches'
--   rows plus the org-wide ones (branch_id null). Figures (day stats, budgets, chains, loans, headcount) are for the
--   managers and the accountant. Floor staff may write the hall rows (waitlist, table-state) of their branches.
-- New table only: no existing row changes.

create table if not exists public.branch_docs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  kind          text not null check (kind in (
                  'settings', 'brand', 'profile',
                  'rules', 'policy',
                  'assignment', 'loan', 'headcount',
                  'source', 'sourcing', 'transfer', 'budget', 'chain', 'stock-pos',
                  'day-stat', 'live',
                  'waitlist', 'table-state')),
  branch_id     uuid,
  code          text not null default '',
  name          text not null default '',
  status        text not null default 'active',
  date          date,
  amount        bigint not null default 0,
  data          jsonb not null default '{}',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists branch_docs_kind on public.branch_docs (restaurant_id, kind, status);
create index if not exists branch_docs_branch on public.branch_docs (restaurant_id, branch_id, kind);
create index if not exists branch_docs_code on public.branch_docs (restaurant_id, kind, code);
create unique index if not exists branch_docs_settings on public.branch_docs (restaurant_id) where kind = 'settings';
create unique index if not exists branch_docs_profile on public.branch_docs (restaurant_id, branch_id) where kind = 'profile';

drop trigger if exists branch_docs_updated on public.branch_docs;
create trigger branch_docs_updated before update on public.branch_docs for each row execute function public.set_updated_at();
alter table public.branch_docs enable row level security;
revoke all on public.branch_docs from anon;
grant select, insert, update, delete on public.branch_docs to authenticated;

-- the text id of the other branch of a two-branch document (a transfer's or a loan's "from" branch), or null
create or replace function public.branch_docs_from(kind text, data jsonb) returns uuid
language sql immutable set search_path = '' as $$
  select case when kind in ('transfer', 'loan') and (data ->> 'fromBranchId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then (data ->> 'fromBranchId')::uuid end;
$$;
-- may the caller act on this row's branch? (its own branch, or the sending branch of a transfer / loan)
create or replace function public.branch_docs_mine(rid uuid, bid uuid, kind text, data jsonb) returns boolean
language sql stable set search_path = '' as $$
  select public.in_branch(rid, bid)
      or (bid is not null and public.branch_docs_from(kind, data) is not null and public.in_branch(rid, public.branch_docs_from(kind, data)));
$$;

drop policy if exists branch_docs_select on public.branch_docs;
drop policy if exists branch_docs_insert on public.branch_docs;
drop policy if exists branch_docs_update on public.branch_docs;
drop policy if exists branch_docs_delete on public.branch_docs;
-- members read their branches' rows and the org rows; figures are for management
create policy branch_docs_select on public.branch_docs for select to authenticated using (
  public.is_member(restaurant_id)
  and public.branch_docs_mine(restaurant_id, branch_id, kind, data)
  and (kind not in ('day-stat', 'budget', 'chain', 'loan', 'headcount')
       or public.has_role(restaurant_id, '{owner,admin,manager,accountant}'))
);
-- org-wide rows (settings, org rules, brands, policies: branch_id null) are HQ's: owner and admin.
-- a branch's rows: its managers; the hall rows (waitlist, table-state): anyone working in that branch.
create policy branch_docs_insert on public.branch_docs for insert to authenticated with check (
  (branch_id is null and public.has_role(restaurant_id, '{owner,admin}'))
  or (branch_id is not null and public.branch_docs_mine(restaurant_id, branch_id, kind, data)
      and (public.has_role(restaurant_id, '{owner,admin,manager}')
           or (public.is_member(restaurant_id) and kind in ('waitlist', 'table-state'))))
);
create policy branch_docs_update on public.branch_docs for update to authenticated using (
  (branch_id is null and public.has_role(restaurant_id, '{owner,admin}'))
  or (branch_id is not null and public.branch_docs_mine(restaurant_id, branch_id, kind, data)
      and (public.has_role(restaurant_id, '{owner,admin,manager}')
           or (public.is_member(restaurant_id) and kind in ('waitlist', 'table-state'))))
) with check (
  (branch_id is null and public.has_role(restaurant_id, '{owner,admin}'))
  or (branch_id is not null and public.branch_docs_mine(restaurant_id, branch_id, kind, data)
      and (public.has_role(restaurant_id, '{owner,admin,manager}')
           or (public.is_member(restaurant_id) and kind in ('waitlist', 'table-state'))))
);
create policy branch_docs_delete on public.branch_docs for delete to authenticated using (
  (branch_id is null and public.has_role(restaurant_id, '{owner,admin}'))
  or (branch_id is not null and public.in_branch(restaurant_id, branch_id) and public.has_role(restaurant_id, '{owner,admin,manager}'))
);

-- a branch manager acknowledges an HQ policy for their branch without being able to edit the policy itself
create or replace function public.branch_policy_ack(p_doc uuid, p_branch uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.branch_docs;
  me uuid;
  targets jsonb;
begin
  select * into d from public.branch_docs where id = p_doc and kind = 'policy' for update;
  if not found then raise exception 'policy not found' using errcode = 'P0002'; end if;
  select m.id into me from public.memberships m
   where m.restaurant_id = d.restaurant_id and m.user_id = auth.uid() and m.active
     and m.role in ('owner', 'admin', 'manager')
     and (cardinality(m.branch_ids) = 0 or p_branch = any (m.branch_ids))
   limit 1;
  if me is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.branches b where b.id = p_branch and b.restaurant_id = d.restaurant_id) then
    raise exception 'unknown branch' using errcode = '22023';
  end if;
  targets := coalesce(d.data -> 'branchIds', '[]'::jsonb);
  if jsonb_array_length(targets) > 0 and not targets ? p_branch::text then raise exception 'policy is not for this branch' using errcode = '22023'; end if;
  update public.branch_docs
     set data = jsonb_set(case when data ? 'acks' then data else data || '{"acks":{}}'::jsonb end, array['acks', p_branch::text],
                          jsonb_build_object('at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'by', me))
   where id = p_doc
  returning data into targets;
  insert into public.audit_log (restaurant_id, branch_id, actor_id, action, entity, entity_id, data)
  values (d.restaurant_id, p_branch, me, 'hq.policy.ack', 'branchDocs', p_doc::text, jsonb_build_object('branch', p_branch));
  return targets;
end $$;
revoke execute on function public.branch_policy_ack(uuid, uuid) from public, anon;
grant execute on function public.branch_policy_ack(uuid, uuid) to authenticated;

alter table public.branch_docs replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.branch_docs;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- keep the new table in the history journal (السجل والاسترجاع)
select public.track_changes();
