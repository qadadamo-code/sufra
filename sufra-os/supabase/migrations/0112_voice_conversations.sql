-- 0112 — Voice & Conversations (docs/spec/voice-conversations.md)
--   settings.voice / settings.conversations (jsonb, defaults in src/modules/voice/lib/settings.ts)
--   wa_conversations: branch, priority, first response, resolved, sentiment (unified multi-branch inbox, SLA, analytics)
--   conversation_notes: internal notes on a WhatsApp conversation (never sent to the customer)
--   voice_notes: a manager's voice note on a staff task (transcript; audio path only when the setting keeps audio)
--   voice_sessions: voice-waiter / dictation / kitchen-alert sessions for analytics (never audio)
-- RLS by restaurant (org) and branch. Helper is SECURITY DEFINER with an empty search_path; EXECUTE revoked from anon.

alter table public.settings add column if not exists voice jsonb;
alter table public.settings add column if not exists conversations jsonb;

alter table public.wa_conversations add column if not exists branch_id uuid references public.branches (id) on delete set null;
alter table public.wa_conversations add column if not exists priority text default 'normal' check (priority is null or priority in ('normal','high'));
alter table public.wa_conversations add column if not exists first_response_at timestamptz;
alter table public.wa_conversations add column if not exists resolved_at timestamptz;
alter table public.wa_conversations add column if not exists sentiment text check (sentiment is null or sentiment in ('positive','neutral','negative'));
create index if not exists wa_conversations_branch_idx on public.wa_conversations (restaurant_id, branch_id, status);

create table if not exists public.conversation_notes (
  id              uuid primary key default gen_random_uuid(),
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  conversation_id uuid not null references public.wa_conversations (id) on delete cascade,
  body            text not null check (char_length(body) between 1 and 2000),
  author_id       uuid references public.memberships (id) on delete set null,
  mentions        uuid[] not null default '{}',
  pinned          boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists conversation_notes_conv_idx on public.conversation_notes (restaurant_id, conversation_id, created_at);

create table if not exists public.voice_notes (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  branch_id     uuid references public.branches (id) on delete set null,
  task_id       text,
  task_title    text not null default '' check (char_length(task_title) <= 200),
  transcript    text not null default '' check (char_length(transcript) <= 4000),
  duration_sec  int not null default 0 check (duration_sec between 0 and 600),
  audio_path    text,
  author_id     uuid references public.memberships (id) on delete set null,
  lang          text not null default 'ar' check (lang in ('ar','en')),
  status        text not null default 'open' check (status in ('open','done')),
  done_by       uuid references public.memberships (id) on delete set null,
  done_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists voice_notes_branch_idx on public.voice_notes (restaurant_id, branch_id, status, created_at desc);

create table if not exists public.voice_sessions (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  branch_id      uuid references public.branches (id) on delete set null,
  surface        text not null check (surface in ('guest','waiter','kitchen','manager')),
  mode           text not null default 'push_to_talk' check (mode in ('push_to_talk','hands_free')),
  turns          int not null default 0 check (turns >= 0),
  intents        jsonb not null default '{}',
  orders_placed  int not null default 0 check (orders_placed >= 0),
  duration_sec   int not null default 0 check (duration_sec >= 0),
  transcript     jsonb,
  -- privacy: sessions never hold audio
  audio_stored   boolean not null default false check (audio_stored = false),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists voice_sessions_idx on public.voice_sessions (restaurant_id, created_at desc);

-- may the signed-in member act on this branch of this restaurant with one of these roles?
create or replace function public.voice_can(rid uuid, bid uuid, roles public.app_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.restaurant_id = rid and m.user_id = auth.uid() and m.active and m.role = any (roles)
      and (bid is null or coalesce(cardinality(m.branch_ids), 0) = 0 or bid = any (m.branch_ids))
  );
$$;
revoke execute on function public.voice_can(uuid, uuid, public.app_role[]) from public, anon;
grant execute on function public.voice_can(uuid, uuid, public.app_role[]) to authenticated;

alter table public.conversation_notes enable row level security;
alter table public.voice_notes enable row level security;
alter table public.voice_sessions enable row level security;

-- notes: the inbox roles (messages.use)
create policy conversation_notes_select on public.conversation_notes for select to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager,cashier}'));
create policy conversation_notes_insert on public.conversation_notes for insert to authenticated with check (public.has_role(restaurant_id, '{owner,admin,manager,cashier}'));
create policy conversation_notes_update on public.conversation_notes for update to authenticated
  using (public.has_role(restaurant_id, '{owner,admin,manager,cashier}')) with check (public.has_role(restaurant_id, '{owner,admin,manager,cashier}'));
create policy conversation_notes_delete on public.conversation_notes for delete to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager}'));

-- voice notes: every member of the branch reads (they are tasks for them); managers and above write; anyone may mark done
create policy voice_notes_select on public.voice_notes for select to authenticated
  using (public.voice_can(restaurant_id, branch_id, '{owner,admin,manager,cashier,waiter,chef,kitchen,delivery,accountant}'));
create policy voice_notes_insert on public.voice_notes for insert to authenticated with check (public.voice_can(restaurant_id, branch_id, '{owner,admin,manager}'));
create policy voice_notes_update on public.voice_notes for update to authenticated
  using (public.voice_can(restaurant_id, branch_id, '{owner,admin,manager,cashier,waiter,chef,kitchen,delivery}'))
  with check (public.voice_can(restaurant_id, branch_id, '{owner,admin,manager,cashier,waiter,chef,kitchen,delivery}'));
create policy voice_notes_delete on public.voice_notes for delete to authenticated using (public.voice_can(restaurant_id, branch_id, '{owner,admin,manager}'));

-- voice sessions: any member writes its own surface's log; reports roles read
create policy voice_sessions_insert on public.voice_sessions for insert to authenticated with check (public.is_member(restaurant_id));
create policy voice_sessions_select on public.voice_sessions for select to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager,chef,accountant}'));

grant select, insert, update, delete on public.conversation_notes to authenticated;
grant select, insert, update, delete on public.voice_notes to authenticated;
grant select, insert on public.voice_sessions to authenticated;
revoke all on public.conversation_notes, public.voice_notes, public.voice_sessions from anon;
