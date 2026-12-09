-- Westeros OS — صور في شات اللاسلكي (Saqr 2026-12-03).
--   bucket "radio" takes photos too (image/jpeg, image/png, image/webp) next to the voice clips.
-- Only widens the bucket's allowed types: no row or file changes.
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    update storage.buckets
      set allowed_mime_types = array(select distinct unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['image/jpeg','image/png','image/webp']))
      where id = 'radio';
  end if;
end $$;
