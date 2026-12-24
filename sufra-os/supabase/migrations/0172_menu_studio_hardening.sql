-- 0172 — Menu Studio hardening after the external QA report (docs/qa/2026-12-24-fixes.md).
--   SUF-02  guest_experience_settings no longer hands out an UNPUBLISHED menu design: the public sees only
--           {"published": false}. The studio's own preview gets the draft by postMessage, not from here.
--   SUF-06  guest_menu_hit counts only PUBLISHED menus, and throttles each client (hashed, never stored raw)
--           to 300 hits per restaurant per day; menu_stats counts days in the restaurant's timezone
--           (the same day guest_menu_hit stores), not the database's current_date.

create or replace function public.guest_experience_settings(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
           when coalesce(s.guest, '{}'::jsonb) ? 'menu' and coalesce(s.guest -> 'menu' ->> 'published', 'false') <> 'true'
             then jsonb_set(s.guest, '{menu}', '{"published": false}'::jsonb)
           else coalesce(s.guest, '{}'::jsonb)
         end
  from public.restaurants r join public.settings s on s.restaurant_id = r.id
  where r.slug = p_slug and r.active;
$$;

-- per-client throttle: sha256(client ip · restaurant · day) only, rows older than 2 days are dropped as we go
create table if not exists public.menu_hit_clients (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  day           date not null,
  client        text not null check (length(client) = 64),
  n             int  not null default 0,
  primary key (restaurant_id, day, client)
);
alter table public.menu_hit_clients enable row level security;
revoke all on public.menu_hit_clients from anon, authenticated;

create or replace function public.guest_menu_hit(p_slug text, p_kind text, p_ref text default '')
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  rid uuid; tz text; published boolean; v_day date; ip text; who text; used int;
  v_ref text := coalesce(left(btrim(p_ref), 80), '');
  hdr jsonb;
begin
  if p_kind is null or p_kind not in ('visit', 'category', 'item', 'order_click', 'whatsapp') then return; end if;
  select r.id, coalesce(r.timezone, 'Africa/Cairo'), coalesce(s.guest -> 'menu' ->> 'published', 'false') = 'true'
    into rid, tz, published
    from public.restaurants r left join public.settings s on s.restaurant_id = r.id
   where r.slug = p_slug and r.active;
  if rid is null or not published then return; end if;  -- unpublished / preview traffic never reaches the numbers
  v_day := (now() at time zone tz)::date;

  -- throttle per client when PostgREST tells us who it is (Cloudflare's address first, then the last proxy hop)
  begin
    hdr := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then hdr := null;
  end;
  ip := coalesce(hdr ->> 'cf-connecting-ip', hdr ->> 'x-real-ip',
                 btrim((regexp_split_to_array(coalesce(hdr ->> 'x-forwarded-for', ''), ','))[array_length(regexp_split_to_array(coalesce(hdr ->> 'x-forwarded-for', ''), ','), 1)]));
  if coalesce(ip, '') <> '' then
    who := encode(extensions.digest(ip || '|' || rid::text || '|' || v_day::text, 'sha256'), 'hex');
    insert into public.menu_hit_clients as c (restaurant_id, day, client, n) values (rid, v_day, who, 1)
    on conflict (restaurant_id, day, client) do update set n = c.n + 1
    returning n into used;
    if used > 300 then return; end if;
    if random() < 0.01 then delete from public.menu_hit_clients where day < v_day - 2; end if;
  end if;

  if p_kind in ('visit', 'order_click', 'whatsapp') then v_ref := ''; end if;
  if p_kind = 'category' and not exists (select 1 from public.menu_categories c where c.restaurant_id = rid and c.id::text = v_ref) then return; end if;
  if p_kind = 'item' and not exists (select 1 from public.menu_items i where i.restaurant_id = rid and i.id::text = v_ref) then return; end if;
  insert into public.menu_views as v (restaurant_id, day, kind, ref, hits)
  values (rid, v_day, p_kind, v_ref, 1)
  on conflict (restaurant_id, day, kind, ref) do update set hits = least(v.hits + 1, 10000000);
end $$;

create or replace function public.menu_stats(p_restaurant uuid, p_days int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', v.day, 'kind', v.kind, 'ref', v.ref, 'hits', v.hits) order by v.day), '[]'::jsonb)
  from public.menu_views v
  join public.restaurants r on r.id = v.restaurant_id
  where public.is_member(p_restaurant)
    and v.restaurant_id = p_restaurant
    and v.day >= (now() at time zone coalesce(r.timezone, 'Africa/Cairo'))::date - (least(greatest(coalesce(p_days, 30), 1), 366) - 1);
$$;

revoke all on function public.guest_experience_settings(text) from public;
revoke all on function public.guest_menu_hit(text, text, text) from public;
revoke all on function public.menu_stats(uuid, int) from public;
grant execute on function public.guest_experience_settings(text) to anon, authenticated;
grant execute on function public.guest_menu_hit(text, text, text) to anon, authenticated;
grant execute on function public.menu_stats(uuid, int) to authenticated;

do $$ begin
  if to_regclass('sufra_security.rpc_exposure') is not null then perform sufra_security.lockdown(); end if;
end $$;
