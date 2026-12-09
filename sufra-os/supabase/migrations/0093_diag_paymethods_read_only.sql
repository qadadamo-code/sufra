-- Read-only diagnostic (Saqr 2026-12-07): sales pay methods, sales channels, recent aggregator orders. Changes nothing.
do $$
declare r record;
begin
  for r in select m from public.fin_settings f, jsonb_array_elements(coalesce(f.data->'payMethods'->'sales', '[]'::jsonb)) m loop
    raise notice 'PM id=% name=% active=% base=% ch=% off=% def=%', left(r.m->>'id', 8), r.m->>'name', r.m->>'active', r.m->>'base', r.m->'channelIds', r.m->'offBranches', r.m->'defaultFor';
  end loop;
  for r in select c from public.settings s, jsonb_array_elements(coalesce(to_jsonb(s.sales_channels), '[]'::jsonb)) c loop
    raise notice 'CH id=% name=% kind=% visible=% off=%', r.c->>'id', r.c->>'name', r.c->>'kind', r.c->>'visible', r.c->'offBranches';
  end loop;
  for r in select number, channel_id, source, mode, opened_at from public.orders where source = 'aggregator' order by opened_at desc limit 8 loop
    raise notice 'ORD #% ch=% src=% mode=% at=%', r.number, r.channel_id, r.source, r.mode, r.opened_at;
  end loop;
exception when others then raise notice 'DIAG ERR %', sqlerrm;
end $$;
