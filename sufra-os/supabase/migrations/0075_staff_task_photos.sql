-- Westeros OS — مهام الموظفين بصورة عند الانتهاء (Saqr 2026-12-02).
--   staff_task_log.photo   صورة نتيجة المهمة (مسار في bucket "task-photos" أو فاضي)
--   bucket "task-photos"   خاص: أعضاء المطعم بس يرفعوا ويشوفوا (<restaurant_id>/<uuid>.jpg)
-- Adds a column with a default and a bucket: no existing row changes.
alter table public.staff_task_log add column if not exists photo text not null default '';

do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('task-photos', 'task-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
      on conflict (id) do nothing;
    begin
      execute $p$create policy task_photos_read on storage.objects for select to authenticated
        using (bucket_id = 'task-photos' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    exception when duplicate_object then null;
    end;
    begin
      execute $p$create policy task_photos_write on storage.objects for insert to authenticated
        with check (bucket_id = 'task-photos' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
