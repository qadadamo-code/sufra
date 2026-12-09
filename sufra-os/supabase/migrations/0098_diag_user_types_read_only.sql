-- Read-only diagnostic (Saqr 2026-12-08): which POS permissions each user type has (type names and permission ids only). Changes nothing.
do $$
declare r record;
begin
  for r in select t->>'name' n, t->>'role' lvl, t->'perms' perms from public.mfg_settings s, jsonb_array_elements(coalesce(s.lists->'userTypes','[]'::jsonb)) t loop
    raise notice 'TYPE "%" level=% perms=%', r.n, r.lvl, r.perms;
  end loop;
  for r in select (select t->>'name' from jsonb_array_elements(s.lists->'userTypes') t where t->>'id' = e.value #>> '{}') tn, m.role from public.mfg_settings s, jsonb_each(coalesce(s.lists->'userTypeOf','{}'::jsonb)) e join public.memberships m on m.id::text = e.key loop
    raise notice 'ASSIGN type="%" memberRole=%', r.tn, r.role;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
