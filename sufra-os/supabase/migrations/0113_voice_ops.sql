-- 0113 — Voice & Conversations, operations (docs/spec/voice-conversations.md § Build status → done):
--   1. guest_voice_settings(slug, table)  public: only the non-sensitive voice settings a guest page needs
--   2. guest_voice_log(...)              public: anonymous guest voice sessions as counts/intents (rate-limited;
--                                         transcript only when settings.voice.chat.guestTranscripts)
--   3. bucket "voice-notes" (private) + voice_notes.audio_expires_at: «keep audio» with retention and auto-delete
--   4. wa_automation_runs: one row per automated WhatsApp event (idempotent per event and mode: live | dry)
--   5. voice_tts_manifest + bucket "tts-cache": pre-warmed menu audio, skipped when the text hash is unchanged
-- Service-only helpers (EXECUTE for service_role only) are what api/voice-cron.ts calls. Every function is
-- SECURITY DEFINER with an empty search_path. Additive: no existing row changes.

/* ───────── 1. public voice settings for guest pages ───────── */

create or replace function public.guest_voice_settings(p_slug text, p_table_code text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.restaurants; s public.settings; v jsonb; bid uuid; d text;
begin
  select * into r from public.restaurants where slug = p_slug and active;
  if not found then return null; end if;
  select * into s from public.settings where restaurant_id = r.id;
  v := s.voice;
  if v is null or jsonb_typeof(v) <> 'object' then
    return jsonb_build_object('configured', false, 'currency', r.currency);
  end if;
  if p_table_code is not null then
    select t.branch_id into bid from public.dining_tables t where t.restaurant_id = r.id and t.code = upper(p_table_code) and t.active;
  end if;
  d := coalesce(case when bid is not null then v->'dialectByBranch'->>bid::text end, v->>'dialect');
  if d is null or d not in ('eg','lev','gulf','msa','en') then d := null; end if;
  -- an explicit allow-list: owner-only settings (staff, aliases, quiet hours, retention, ...) never leave the database
  return jsonb_build_object(
    'configured', true,
    'currency', r.currency,
    'dialect', d,
    'rate', v->'rate',
    'pitch', v->'pitch',
    'voicePreference', v->'voicePreference',
    'ttsProvider', v->'ttsProvider',
    'serverVoiceId', v->'serverVoiceId',
    'menu', jsonb_build_object('enabled', v->'menu'->'enabled', 'readPrices', v->'menu'->'readPrices', 'readDescriptions', v->'menu'->'readDescriptions',
                               'readAllergens', v->'menu'->'readAllergens', 'readbackBeforeConfirm', v->'menu'->'readbackBeforeConfirm'),
    'a11y', jsonb_build_object('defaultOn', v->'a11y'->'defaultOn', 'textScale', v->'a11y'->'textScale', 'highContrast', v->'a11y'->'highContrast',
                               'autoReadOnFocus', v->'a11y'->'autoReadOnFocus'),
    'chat', jsonb_build_object('enabled', v->'chat'->'enabled', 'mode', v->'chat'->'mode', 'bargeIn', v->'chat'->'bargeIn', 'confirmBy', v->'chat'->'confirmBy',
                               'silenceTimeoutMs', v->'chat'->'silenceTimeoutMs', 'maxListenSec', v->'chat'->'maxListenSec',
                               'allowBooking', v->'chat'->'allowBooking', 'allowBillRequest', v->'chat'->'allowBillRequest',
                               'spokenReplyMaxChars', v->'chat'->'spokenReplyMaxChars', 'guestTranscripts', coalesce(v->'chat'->'guestTranscripts', 'false'::jsonb))
  );
end $$;
revoke execute on function public.guest_voice_settings(text, text) from public;
grant execute on function public.guest_voice_settings(text, text) to anon, authenticated;

/* ───────── 2. anonymous guest voice sessions ───────── */

alter table public.voice_sessions add column if not exists table_code text check (table_code is null or char_length(table_code) <= 32);
create index if not exists voice_sessions_guest_idx on public.voice_sessions (restaurant_id, surface, created_at desc);

create or replace function public.guest_voice_log(
  p_slug text, p_table_code text, p_mode text, p_turns int, p_intents jsonb, p_orders int, p_duration int, p_transcript jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.restaurants; v jsonb; bid uuid; v_code text; clean jsonb := '{}'::jsonb; k text; val jsonb; n int := 0; tr jsonb := null;
begin
  select * into r from public.restaurants where slug = p_slug and active;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select s.voice into v from public.settings s where s.restaurant_id = r.id;
  if coalesce((v->'chat'->>'enabled')::boolean, true) = false then return jsonb_build_object('ok', false, 'error', 'disabled'); end if;
  if coalesce(p_turns, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  if p_table_code is not null then
    v_code := upper(left(p_table_code, 32));
    select t.branch_id into bid from public.dining_tables t where t.restaurant_id = r.id and t.code = v_code and t.active;
    if bid is null then v_code := null; end if;
  end if;
  -- rate limits: 20 sessions per table per hour, 300 guest sessions per restaurant per hour
  if v_code is not null and (select count(*) from public.voice_sessions x where x.restaurant_id = r.id and x.surface = 'guest'
                           and x.table_code = v_code and x.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if (select count(*) from public.voice_sessions x where x.restaurant_id = r.id and x.surface = 'guest' and x.created_at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  -- intents: known-looking keys only, small integers, at most 20
  if jsonb_typeof(p_intents) = 'object' then
    for k, val in select * from jsonb_each(p_intents) loop
      exit when n >= 20;
      if k ~ '^[a-z_]{1,24}$' and jsonb_typeof(val) = 'number' then
        clean := clean || jsonb_build_object(k, least(200, greatest(0, round((val #>> '{}')::numeric)::int)));
        n := n + 1;
      end if;
    end loop;
  end if;
  -- transcript text only when the restaurant turned it on
  if coalesce((v->'chat'->>'guestTranscripts')::boolean, false) and jsonb_typeof(p_transcript) = 'array' then
    select coalesce(jsonb_agg(left(e #>> '{}', 300)), '[]'::jsonb) into tr
    from (select e from jsonb_array_elements(p_transcript) e where jsonb_typeof(e) = 'string' limit 40) q;
  end if;
  insert into public.voice_sessions (restaurant_id, branch_id, surface, mode, turns, intents, orders_placed, duration_sec, transcript, table_code)
  values (r.id, bid, 'guest', case when p_mode = 'hands_free' then 'hands_free' else 'push_to_talk' end,
          least(200, p_turns), clean, least(20, greatest(0, coalesce(p_orders, 0))), least(3600, greatest(0, coalesce(p_duration, 0))), tr, v_code);
  return jsonb_build_object('ok', true, 'transcript', tr is not null);
end $$;
revoke execute on function public.guest_voice_log(text, text, text, int, jsonb, int, int, jsonb) from public;
grant execute on function public.guest_voice_log(text, text, text, int, jsonb, int, int, jsonb) to anon, authenticated;

/* ───────── 3. «keep audio» for manager voice notes ───────── */

alter table public.voice_notes add column if not exists audio_expires_at timestamptz;
create index if not exists voice_notes_audio_exp_idx on public.voice_notes (audio_expires_at) where audio_path is not null;

-- server-side truth: audio only when settings.voice.staff.notesKeepAudio, only under the restaurant's folder, only set
-- by managers; expiry = now + notesAudioRetentionDays (1..90, default 14)
create or replace function public.voice_notes_audio_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v jsonb; days int;
begin
  if new.audio_path is null then new.audio_expires_at := null; return new; end if;
  if tg_op = 'UPDATE' and new.audio_path is not distinct from old.audio_path then return new; end if;
  select s.voice into v from public.settings s where s.restaurant_id = new.restaurant_id;
  if not coalesce((v->'staff'->>'notesKeepAudio')::boolean, false)
     or new.audio_path !~ ('^' || new.restaurant_id::text || '/[0-9A-Za-z_-]{4,64}\.(webm|ogg|m4a|mp3|aac)$')
     or (auth.uid() is not null and not public.voice_can(new.restaurant_id, new.branch_id, '{owner,admin,manager}')) then
    new.audio_path := null; new.audio_expires_at := null; return new;
  end if;
  days := least(90, greatest(1, coalesce((v->'staff'->>'notesAudioRetentionDays')::int, 14)));
  new.audio_expires_at := now() + make_interval(days => days);
  return new;
end $$;
revoke execute on function public.voice_notes_audio_guard() from public, anon, authenticated;
drop trigger if exists voice_notes_audio_guard on public.voice_notes;
create trigger voice_notes_audio_guard before insert or update of audio_path on public.voice_notes
  for each row execute function public.voice_notes_audio_guard();

do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('voice-notes', 'voice-notes', false, 2000000, array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac'])
      on conflict (id) do nothing;
    -- generated menu audio: server (service role) only, no policies
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('tts-cache', 'tts-cache', false, 2000000, array['audio/mpeg'])
      on conflict (id) do nothing;
    begin
      execute $p$create policy voice_notes_audio_read on storage.objects for select to authenticated
        using (bucket_id = 'voice-notes' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    exception when duplicate_object then null;
    end;
    begin
      execute $p$create policy voice_notes_audio_write on storage.objects for insert to authenticated
        with check (bucket_id = 'voice-notes' and public.has_role(((storage.foldername(name))[1])::uuid, '{owner,admin,manager}'))$p$;
    exception when duplicate_object then null;
    end;
    begin
      execute $p$create policy voice_notes_audio_delete on storage.objects for delete to authenticated
        using (bucket_id = 'voice-notes' and public.has_role(((storage.foldername(name))[1])::uuid, '{owner,admin,manager}'))$p$;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- the schedule lists expired audio, deletes the objects through the Storage API, then clears the rows
create or replace function public.voice_expired_audio(p_limit int default 200)
returns table (id uuid, restaurant_id uuid, audio_path text)
language sql stable security definer set search_path = '' as $$
  select n.id, n.restaurant_id, n.audio_path from public.voice_notes n
  where n.audio_path is not null and n.audio_expires_at is not null and n.audio_expires_at <= now()
  order by n.audio_expires_at limit least(1000, greatest(1, p_limit));
$$;
create or replace function public.voice_clear_audio(p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.voice_notes set audio_path = null, audio_expires_at = null, updated_at = now() where id = any (p_ids) and audio_path is not null;
  get diagnostics n = row_count;
  return n;
end $$;
-- transcripts older than settings.voice.chat.transcriptRetentionDays (default 30) lose their text, counts stay
create or replace function public.voice_purge_transcripts() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.voice_sessions x set transcript = null, updated_at = now()
  from public.settings s
  where s.restaurant_id = x.restaurant_id and x.transcript is not null
    and x.created_at < now() - make_interval(days => least(365, greatest(1, coalesce((s.voice->'chat'->>'transcriptRetentionDays')::int, 30))));
  get diagnostics n = row_count;
  return n;
end $$;

/* ───────── 4. unattended WhatsApp automations ───────── */

create table if not exists public.wa_automation_runs (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  kind          text not null check (kind in ('booking_confirmed','order_ready','driver_on_way','review_ask','supplier_po','supplier_payment','market_order')),
  event_key     text not null check (char_length(event_key) between 1 and 80),
  mode          text not null check (mode in ('live','dry')),
  status        text not null check (status in ('claimed','sent','failed','skipped','dry_run')),
  reason        text,
  sender        text check (sender is null or sender in ('central','own')),
  message_id    text,
  error         text check (error is null or char_length(error) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, kind, event_key, mode)
);
create index if not exists wa_automation_runs_idx on public.wa_automation_runs (restaurant_id, created_at desc);
alter table public.wa_automation_runs enable row level security;
create policy wa_automation_runs_select on public.wa_automation_runs for select to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager}'));
grant select on public.wa_automation_runs to authenticated;
revoke all on public.wa_automation_runs from anon;

/* ───────── 5. TTS pre-warm manifest ───────── */

create table if not exists public.voice_tts_manifest (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  item_id       text not null check (char_length(item_id) between 1 and 64),
  dialect       text not null check (dialect in ('eg','lev','gulf','msa','en')),
  voice         text not null check (char_length(voice) between 1 and 48),
  text_hash     text not null check (text_hash ~ '^[0-9a-f]{8}$'),
  path          text not null,
  bytes         int not null default 0,
  warmed_at     timestamptz not null default now(),
  primary key (restaurant_id, item_id, dialect, voice)
);
alter table public.voice_tts_manifest enable row level security;
create policy voice_tts_manifest_select on public.voice_tts_manifest for select to authenticated using (public.has_role(restaurant_id, '{owner,admin,manager}'));
grant select on public.voice_tts_manifest to authenticated;
revoke all on public.voice_tts_manifest from anon;

/* service-only helpers: no member and no guest may call them */
revoke execute on function public.voice_expired_audio(int) from public, anon, authenticated;
revoke execute on function public.voice_clear_audio(uuid[]) from public, anon, authenticated;
revoke execute on function public.voice_purge_transcripts() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.voice_expired_audio(int) to service_role;
    grant execute on function public.voice_clear_audio(uuid[]) to service_role;
    grant execute on function public.voice_purge_transcripts() to service_role;
    grant select, insert, update, delete on public.wa_automation_runs, public.voice_tts_manifest to service_role;
    grant select, update on public.voice_notes, public.voice_sessions to service_role;
  end if;
end $$;
