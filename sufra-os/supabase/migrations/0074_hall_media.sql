-- Westeros OS — صور وفيديوهات شاشة الاستدعاء (Saqr 2026-11-30): bucket "hall-media", رفع من الجهاز.
--   Path: <restaurant_id>/<uuid>.<ext>. Public read (the hall TV shows them), members of that restaurant upload/delete.
-- New bucket only: no existing row changes. Supabase only (plain-Postgres test runs have no storage schema).
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('hall-media', 'hall-media', true, 52428800, array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
      on conflict (id) do nothing;
    begin
      execute $p$create policy hall_media_write on storage.objects for insert to authenticated
        with check (bucket_id = 'hall-media' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    exception when duplicate_object then null;
    end;
    begin
      execute $p$create policy hall_media_delete on storage.objects for delete to authenticated
        using (bucket_id = 'hall-media' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
