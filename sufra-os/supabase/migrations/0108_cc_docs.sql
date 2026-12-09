-- Sufra OS — مستندات التشغيل (cc_docs), 2026-12-09.
--   One table for the operating documents of the Cost Control system that are not journal entries themselves:
--     العهد النقدية        custody (a cash custody given to a member), custody-claim (what was spent from it, with receipt photos),
--                          custody-return (cash given back), custody-rules (limits and approval rules, one row)
--     صندوق النثرية        petty-fund (the imprest box of a branch), petty-voucher (a paid-out slip), petty-replenish
--     عهد الأصول والمعدات   asset-item (uniforms, tablets, keys, tools …), asset-hand (handover → return, condition, signature)
--     المخازن              bin (shelf / bin inside a warehouse), qc-receipt (receiving with quality check and temperature),
--                          count-plan (stocktake schedule), fefo-pick (a FEFO pick list that was issued)
--     الطباعة              reprint (who reprinted what and why)
--   The money side of every document is posted to fin_entries by the app (the journal APIs); the document keeps the
--   entry id. A member may file and follow their own documents (a custody claim, a handover they sign); approving,
--   posting and the registers are for the managers and the accountant.
-- New table only: no existing row changes.

create table if not exists public.cc_docs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  kind          text not null check (kind in (
                  'custody', 'custody-claim', 'custody-return', 'custody-rules',
                  'petty-fund', 'petty-voucher', 'petty-replenish',
                  'asset-item', 'asset-hand',
                  'bin', 'qc-receipt', 'count-plan', 'fefo-pick',
                  'reprint')),
  code          text not null default '',
  name          text not null default '',
  branch_id     uuid,
  member_id     uuid,
  status        text not null default 'open',
  date          date,
  amount        bigint not null default 0,
  data          jsonb not null default '{}',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists cc_docs_kind on public.cc_docs (restaurant_id, kind, status);
create index if not exists cc_docs_member on public.cc_docs (restaurant_id, member_id, created_at desc);
create unique index if not exists cc_docs_rules on public.cc_docs (restaurant_id) where kind = 'custody-rules';

drop trigger if exists cc_docs_updated on public.cc_docs;
create trigger cc_docs_updated before update on public.cc_docs for each row execute function public.set_updated_at();
alter table public.cc_docs enable row level security;
revoke all on public.cc_docs from anon;
grant select, insert, update, delete on public.cc_docs to authenticated;

drop policy if exists cc_docs_select on public.cc_docs;
drop policy if exists cc_docs_insert on public.cc_docs;
drop policy if exists cc_docs_update on public.cc_docs;
drop policy if exists cc_docs_delete on public.cc_docs;
-- everyone in the restaurant reads (a member sees their custody, the registers show who holds what)
create policy cc_docs_select on public.cc_docs for select to authenticated using (public.is_member(restaurant_id));
-- a member files a claim / a petty slip / a reprint note for themselves; the registers and the rules are managed
create policy cc_docs_insert on public.cc_docs for insert to authenticated with check (
  public.has_role(restaurant_id, '{owner,admin,manager,accountant}')
  or (public.is_member(restaurant_id)
      and kind in ('custody', 'custody-claim', 'petty-voucher', 'reprint', 'qc-receipt', 'fefo-pick')
      and status in ('pending', 'requested', 'open', 'done'))
);
-- a member edits their own document while it waits (status pending / requested), or signs a handover given to them
create policy cc_docs_update on public.cc_docs for update to authenticated using (
  public.has_role(restaurant_id, '{owner,admin,manager,accountant}')
  or (public.is_member(restaurant_id) and member_id in (select public.my_membership_ids(restaurant_id))
      and (status in ('pending', 'requested') or kind = 'asset-hand'))
) with check (
  public.has_role(restaurant_id, '{owner,admin,manager,accountant}')
  or (public.is_member(restaurant_id) and member_id in (select public.my_membership_ids(restaurant_id))
      and status in ('pending', 'requested', 'cancelled', 'out'))
);
create policy cc_docs_delete on public.cc_docs for delete to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager}'));

alter table public.cc_docs replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.cc_docs;
exception when duplicate_object then null; when undefined_object then null;
end $$;
