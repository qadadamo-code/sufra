-- 0113_voice_ops checks (runs after voice_test.sql in voice_run.sh, same database and fixture)
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into zones (id, restaurant_id, branch_id, name, width, height) values
  ('cccccccc-0000-4000-8000-0000000000d1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000003', '{"ar":"صالة","en":"Hall"}', 1000, 800);
insert into dining_tables (restaurant_id, branch_id, zone_id, label, code, shape, x, y, w, h) values
  ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-0000000000d1', 'T7', 'VT7', 'square', 100, 100, 80, 80);
insert into settings (restaurant_id, tax, invoice) values ('cccccccc-0000-4000-8000-000000000001', '{}', '{}') on conflict (restaurant_id) do nothing;

-- every new function: security definer + empty search_path; service helpers not callable by members or guests
do $$ declare f text; begin
  foreach f in array array['guest_voice_settings','guest_voice_log','voice_notes_audio_guard','voice_expired_audio','voice_clear_audio','voice_purge_transcripts'] loop
    assert (select bool_and(prosecdef) from pg_proc where proname = f), f || ' must be security definer';
    assert (select bool_and('search_path=""' = any (proconfig)) from pg_proc where proname = f), f || ' must pin search_path';
  end loop;
  assert has_function_privilege('anon', 'public.guest_voice_settings(text, text)', 'execute'), 'guests need guest_voice_settings';
  assert has_function_privilege('anon', 'public.guest_voice_log(text, text, text, int, jsonb, int, int, jsonb)', 'execute'), 'guests need guest_voice_log';
  assert not has_function_privilege('anon', 'public.voice_expired_audio(int)', 'execute'), 'anon can list expired audio';
  assert not has_function_privilege('authenticated', 'public.voice_clear_audio(uuid[])', 'execute'), 'members can clear audio';
  assert not has_function_privilege('authenticated', 'public.voice_purge_transcripts()', 'execute'), 'members can purge';
  assert has_function_privilege('service_role', 'public.voice_expired_audio(int)', 'execute'), 'service role needs expired audio';
end $$;

-- ─── 1. public settings: currency fallback until configured, then an allow-list only ───
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ declare j jsonb; begin
  j := public.guest_voice_settings('voice-test', null);
  assert j->>'configured' = 'false' and j->>'currency' = 'EGP', 'unconfigured → currency fallback: ' || j::text;
  assert public.guest_voice_settings('no-such-place', null) is null, 'unknown slug';
end $$;
reset role;
update settings set voice = '{"dialect":"eg","dialectByBranch":{"cccccccc-0000-4000-8000-000000000003":"gulf"},"rate":0.9,"serverVoiceId":"abcdEFGH1234",
  "a11y":{"defaultOn":true,"textScale":1.4},"chat":{"enabled":true,"guestTranscripts":false,"storeTranscripts":true},
  "staff":{"notesKeepAudio":true,"notesAudioRetentionDays":3,"quietFrom":"23:00","aliases":[{"say":"secret","itemId":"x"}]}}'
  where restaurant_id = 'cccccccc-0000-4000-8000-000000000001';
set role anon;
do $$ declare j jsonb; begin
  j := public.guest_voice_settings('voice-test', null);
  assert j->>'configured' = 'true' and j->>'dialect' = 'eg' and (j->>'rate')::numeric = 0.9, 'restaurant settings: ' || j::text;
  assert j->'a11y'->>'defaultOn' = 'true' and j->>'serverVoiceId' = 'abcdEFGH1234', 'a11y + voice';
  assert j->'staff' is null and j->'dialectByBranch' is null and position('secret' in j::text) = 0 and position('quietFrom' in j::text) = 0, 'staff settings leaked: ' || j::text;
  assert j->'chat'->>'guestTranscripts' = 'false', 'guest transcript flag';
  j := public.guest_voice_settings('voice-test', 'vt7');
  assert j->>'dialect' = 'gulf', 'branch dialect for the table: ' || j::text;
end $$;

-- ─── 2. anonymous guest sessions: counts only, clean intents, no transcript unless enabled, rate limited ───
do $$ declare j jsonb; i int; begin
  j := public.guest_voice_log('voice-test', 'vt7', 'push_to_talk', 4, '{"add_item":2,"DROP TABLE":9,"ask":"x","read_order":1}', 1, 95, '["G: كشري", "W: تمام"]');
  assert j->>'ok' = 'true' and j->>'transcript' = 'false', 'logged without transcript: ' || j::text;
  j := public.guest_voice_log('voice-test', null, 'hands_free', 0, '{}', 0, 0, null);
  assert j->>'ok' = 'false', 'empty sessions are not logged';
  begin perform 1 from public.voice_sessions; raise exception 'anon read sessions';
  exception when insufficient_privilege then null; end;
  for i in 1..19 loop perform public.guest_voice_log('voice-test', 'VT7', 'push_to_talk', 1, '{}', 0, 5, null); end loop;
  j := public.guest_voice_log('voice-test', 'VT7', 'push_to_talk', 1, '{}', 0, 5, null);
  assert j->>'error' = 'rate_limited', 'table rate limit: ' || j::text;
end $$;
reset role;
do $$ declare s record; begin
  select * into s from voice_sessions where surface = 'guest' and turns = 4;
  assert s.intents = '{"add_item":2,"read_order":1}'::jsonb, 'intents cleaned: ' || s.intents::text;
  assert s.transcript is null and s.table_code = 'VT7' and s.branch_id = 'cccccccc-0000-4000-8000-000000000003', 'session row';
end $$;
update settings set voice = jsonb_set(voice, '{chat,guestTranscripts}', 'true') where restaurant_id = 'cccccccc-0000-4000-8000-000000000001';
set role anon;
do $$ declare j jsonb; begin
  j := public.guest_voice_log('voice-test', null, 'push_to_talk', 2, '{}', 0, 10, '["G: عايز كشري"]');
  assert j->>'transcript' = 'true', 'transcript kept when enabled';
end $$;
reset role;
delete from voice_sessions where surface = 'guest';

-- ─── 3. keep audio: path checks, manager only, expiry from retention days, service purge ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into voice_notes (id, restaurant_id, branch_id, task_title, transcript, audio_path) values
  ('cccccccc-0000-4000-8000-0000000000e1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000002', 'صوت', 'اسمعوا', 'cccccccc-0000-4000-8000-000000000001/aaaa1111.webm'),
  ('cccccccc-0000-4000-8000-0000000000e2', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000002', 'غلط', 'مسار غلط', 'cccccccc-0000-4000-8000-000000000009/stolen1.webm');
do $$ declare n record; begin
  select * into n from voice_notes where id = 'cccccccc-0000-4000-8000-0000000000e1';
  assert n.audio_path is not null and n.audio_expires_at between now() + interval '2 days 23 hours' and now() + interval '3 days 1 hour', 'expiry = retention';
  assert (select audio_path from voice_notes where id = 'cccccccc-0000-4000-8000-0000000000e2') is null, 'foreign folder refused';
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ begin
  update voice_notes set audio_path = 'cccccccc-0000-4000-8000-000000000001/bbbb2222.webm' where id = 'cccccccc-0000-4000-8000-0000000000e2';
  assert (select audio_path from voice_notes where id = 'cccccccc-0000-4000-8000-0000000000e2') is null, 'waiter attached audio';
  begin perform public.voice_expired_audio(10); raise exception 'waiter listed expired audio';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update settings set voice = jsonb_set(voice, '{staff,notesKeepAudio}', 'false') where restaurant_id = 'cccccccc-0000-4000-8000-000000000001';
insert into voice_notes (id, restaurant_id, task_title, transcript, audio_path) values
  ('cccccccc-0000-4000-8000-0000000000e3', 'cccccccc-0000-4000-8000-000000000001', 'x', 'y', 'cccccccc-0000-4000-8000-000000000001/cccc3333.webm');
do $$ begin
  assert (select audio_path from voice_notes where id = 'cccccccc-0000-4000-8000-0000000000e3') is null, 'audio kept while the setting is off';
end $$;
update voice_notes set audio_expires_at = now() - interval '1 minute' where id = 'cccccccc-0000-4000-8000-0000000000e1';
set role service_role;
do $$ declare ids uuid[]; begin
  select array_agg(id) into ids from public.voice_expired_audio(50);
  assert ids = array['cccccccc-0000-4000-8000-0000000000e1'::uuid], 'expired list: ' || coalesce(ids::text, 'null');
  assert public.voice_clear_audio(ids) = 1, 'cleared';
  assert (select audio_path from public.voice_notes where id = 'cccccccc-0000-4000-8000-0000000000e1') is null, 'path gone';
end $$;
reset role;

-- ─── 4 + 5. automation runs and the TTS manifest: managers read, nobody but the server writes; one row per event+mode ───
insert into wa_automation_runs (restaurant_id, kind, event_key, mode, status) values
  ('cccccccc-0000-4000-8000-000000000001', 'order_ready', 'o1', 'dry', 'dry_run'),
  ('cccccccc-0000-4000-8000-000000000009', 'order_ready', 'o9', 'live', 'sent');
do $$ begin
  begin insert into wa_automation_runs (restaurant_id, kind, event_key, mode, status) values ('cccccccc-0000-4000-8000-000000000001', 'order_ready', 'o1', 'dry', 'dry_run');
    raise exception 'duplicate run accepted';
  exception when unique_violation then null; end;
  insert into wa_automation_runs (restaurant_id, kind, event_key, mode, status) values ('cccccccc-0000-4000-8000-000000000001', 'order_ready', 'o1', 'live', 'claimed');
end $$;
insert into voice_tts_manifest (restaurant_id, item_id, dialect, voice, text_hash, path) values
  ('cccccccc-0000-4000-8000-000000000001', 'i1', 'eg', 'v1', '0a1b2c3d', 'i1.ar.eg.v1.0a1b2c3d.mp3');
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
do $$ begin
  assert (select count(*) from wa_automation_runs) = 2, 'manager sees own runs only';
  assert (select count(*) from voice_tts_manifest) = 1, 'manager sees manifest';
  begin insert into wa_automation_runs (restaurant_id, kind, event_key, mode, status) values ('cccccccc-0000-4000-8000-000000000001', 'review_ask', 'x', 'live', 'sent');
    raise exception 'member wrote a run';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
do $$ begin
  assert (select count(*) from wa_automation_runs) = 0, 'waiter reads runs';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.wa_automation_runs; raise exception 'anon read runs';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
