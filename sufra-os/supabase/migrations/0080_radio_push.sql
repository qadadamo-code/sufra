-- لاسلكي والموبايل مقفول (Saqr 2026-12-03): a phone subscribes to push for radio messages sent to its member.
-- Only widens the allowed kinds; no rows change.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.staff_push'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.staff_push drop constraint %I', c);
  end loop;
end $$;
alter table public.staff_push add constraint staff_push_kind_check check (kind in ('waiter', 'service', 'host', 'radio'));
