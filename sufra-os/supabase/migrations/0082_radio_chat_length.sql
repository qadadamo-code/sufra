-- شات اللاسلكي (Saqr 2026-12-03): a typed chat message may be up to 1000 characters (the screen allows it), the old
-- limit was 280 for spoken quick messages. Only widens the limit; no rows change.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.radio_clips'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%char_length(text)%' loop
    execute format('alter table public.radio_clips drop constraint %I', c);
  end loop;
end $$;
alter table public.radio_clips add constraint radio_clips_text_check check (char_length(text) <= 1000);
