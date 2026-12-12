-- 0166 — register the anonymous voice endpoints of 0113 with the security team's exposure list (0120), then re-run the
-- lockdown so anon gets EXECUTE on exactly these two. Both validate the slug themselves; guest_voice_log is rate-limited
-- and stores counts only (transcript text only when the restaurant enables chat.guestTranscripts).
insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
  ('guest_voice_settings', true, true, 'guest voice page (0113): non-sensitive voice settings allow-list'),
  ('guest_voice_log', true, true, 'guest voice page (0113): session counts, rate-limited')
on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;

do $$ begin perform sufra_security.lockdown(); end $$;
