-- 0112_voice_conversations checks on plain Postgres (stubs + all migrations; own fixture):
--   PGUSER=postgres supabase/tests/voice_run.sh
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(uid uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false) $$;

insert into auth.users (id, email) values
  ('cccccccc-0000-4000-8000-0000000000a1', 'mgr@voice.test'), ('cccccccc-0000-4000-8000-0000000000a2', 'waiter@voice.test'),
  ('cccccccc-0000-4000-8000-0000000000a3', 'cashier@voice.test'), ('cccccccc-0000-4000-8000-0000000000a4', 'other@voice.test'),
  ('cccccccc-0000-4000-8000-0000000000a5', 'waiter2@voice.test');
insert into restaurants (id, slug, name, phone) values
  ('cccccccc-0000-4000-8000-000000000001', 'voice-test', '{"ar":"صوت","en":"Voice"}', '0222222222'),
  ('cccccccc-0000-4000-8000-000000000009', 'voice-other', '{"ar":"آخر","en":"Other"}', '0222222299');
insert into branches (id, restaurant_id, name, slug, phone, is_default) values
  ('cccccccc-0000-4000-8000-000000000002', 'cccccccc-0000-4000-8000-000000000001', '{"ar":"م","en":"Main"}', 'main', '0233333333', true),
  ('cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000001', '{"ar":"ث","en":"Second"}', 'second', '0233333334', false);
insert into memberships (id, restaurant_id, user_id, name, role, branch_ids) values
  ('cccccccc-0000-4000-8000-0000000000b1', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a1', 'Manager', 'manager', '{}'),
  ('cccccccc-0000-4000-8000-0000000000b2', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a2', 'Waiter', 'waiter', '{cccccccc-0000-4000-8000-000000000002}'),
  ('cccccccc-0000-4000-8000-0000000000b3', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a3', 'Cashier', 'cashier', '{}'),
  ('cccccccc-0000-4000-8000-0000000000b4', 'cccccccc-0000-4000-8000-000000000009', 'cccccccc-0000-4000-8000-0000000000a4', 'Other', 'owner', '{}'),
  ('cccccccc-0000-4000-8000-0000000000b5', 'cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000a5', 'Waiter2', 'waiter', '{cccccccc-0000-4000-8000-000000000003}');
insert into wa_conversations (id, restaurant_id, phone, name, branch_id) values
  ('cccccccc-0000-4000-8000-0000000000c1', 'cccccccc-0000-4000-8000-000000000001', '+201001112233', 'هبة', 'cccccccc-0000-4000-8000-000000000002');

-- schema: new columns and their checks
do $$ begin
  update wa_conversations set priority = 'high', sentiment = 'negative', first_response_at = now() where id = 'cccccccc-0000-4000-8000-0000000000c1';
  begin update wa_conversations set priority = 'panic' where id = 'cccccccc-0000-4000-8000-0000000000c1'; raise exception 'bad priority accepted';
  exception when check_violation then null; end;
  begin update wa_conversations set sentiment = 'angry' where id = 'cccccccc-0000-4000-8000-0000000000c1'; raise exception 'bad sentiment accepted';
  exception when check_violation then null; end;
  perform voice, conversations from settings limit 1;
end $$;

-- helper: security definer, empty search_path, no anon execute
do $$ begin
  assert (select prosecdef from pg_proc where proname = 'voice_can'), 'voice_can must be security definer';
  assert (select 'search_path=""' = any (proconfig) from pg_proc where proname = 'voice_can'), 'voice_can must pin search_path';
  assert not has_function_privilege('anon', 'public.voice_can(uuid, uuid, public.app_role[])', 'execute'), 'anon can execute voice_can';
  assert has_function_privilege('authenticated', 'public.voice_can(uuid, uuid, public.app_role[])', 'execute'), 'authenticated cannot execute voice_can';
end $$;

-- ─── anon sees nothing ───
select pg_temp.act(null) \g /dev/null
set role anon;
do $$ begin
  begin perform 1 from public.conversation_notes; raise exception 'anon read notes';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.voice_sessions; raise exception 'anon read sessions';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ─── cashier: internal notes on the inbox ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a3') \g /dev/null
set role authenticated;
insert into conversation_notes (restaurant_id, conversation_id, body, author_id) values
  ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000c1', 'العميلة عايزة الطلب بدون بصل', 'cccccccc-0000-4000-8000-0000000000b3');
do $$ begin
  assert (select count(*) from conversation_notes) = 1, 'cashier reads own restaurant notes';
  -- cashier cannot delete (managers only): RLS silently filters
  delete from conversation_notes;
  assert (select count(*) from conversation_notes) = 1, 'cashier deleted a note';
  begin insert into voice_notes (restaurant_id, branch_id, task_title, transcript) values ('cccccccc-0000-4000-8000-000000000001', null, 'x', 'y'); raise exception 'cashier wrote voice note';
  exception when insufficient_privilege then null; end;
  begin perform 1 from voice_sessions; assert not found, 'cashier read sessions'; end;
end $$;
reset role;

-- ─── manager: voice notes on tasks ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a1') \g /dev/null
set role authenticated;
insert into voice_notes (restaurant_id, branch_id, task_id, task_title, transcript, duration_sec) values
  ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000002', 't1', 'تنظيف الشواية', 'الشواية محتاجة تتنضف قبل الضهر', 12),
  ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000003', 't2', 'جرد', 'جرد الثلاجة', 8);
insert into voice_sessions (restaurant_id, surface, turns) values ('cccccccc-0000-4000-8000-000000000001', 'manager', 3);
do $$ begin
  assert (select count(*) from voice_notes) = 2, 'manager sees all branches';
  assert (select count(*) from voice_sessions) = 1, 'manager reads sessions';
  delete from conversation_notes;
  assert (select count(*) from conversation_notes) = 0, 'manager deletes notes';
  begin insert into voice_sessions (restaurant_id, surface, audio_stored) values ('cccccccc-0000-4000-8000-000000000001', 'guest', true); raise exception 'audio stored';
  exception when check_violation then null; end;
end $$;
reset role;

-- ─── waiter: branch-scoped voice notes, logs sessions, cannot read sessions ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a2') \g /dev/null
set role authenticated;
insert into voice_sessions (restaurant_id, branch_id, surface, turns, orders_placed) values ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000002', 'waiter', 4, 1);
do $$ begin
  assert (select count(*) from voice_notes) = 1, 'waiter sees only own branch notes';
  update voice_notes set status = 'done', done_at = now();
  assert (select count(*) from voice_notes where status = 'done') = 1, 'waiter marks own note done';
  begin perform 1 from voice_sessions; assert not found, 'waiter read sessions'; end;
  assert (select count(*) from conversation_notes) = 0, 'waiter read inbox notes';
  begin insert into voice_notes (restaurant_id, branch_id, task_title) values ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000002', 'x'); raise exception 'waiter wrote voice note';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ─── other restaurant: isolated ───
select pg_temp.act('cccccccc-0000-4000-8000-0000000000a4') \g /dev/null
set role authenticated;
do $$ begin
  assert (select count(*) from voice_notes) = 0, 'cross-tenant voice notes';
  assert (select count(*) from voice_sessions) = 0, 'cross-tenant sessions';
  assert (select count(*) from conversation_notes) = 0, 'cross-tenant notes';
  begin insert into voice_sessions (restaurant_id, surface) values ('cccccccc-0000-4000-8000-000000000001', 'guest'); raise exception 'cross-tenant session insert';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'voice: ok';
