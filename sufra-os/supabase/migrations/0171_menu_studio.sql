-- 0171 — Menu Studio (docs/spec/menu-studio.md): the restaurant's own public digital menu at /r/:slug/m.
-- The design itself lives in settings.guest->'menu' and reaches guests through guest_experience_settings (0125).
-- This migration adds anonymous visit counters: one row per restaurant, day, kind and ref, counts only
-- (no IP, phone, device id or free text). Refs must be the restaurant's own category / item ids.
--   anon RPC     guest_menu_hit(slug, kind, ref)
--   member RPC   menu_stats(restaurant_id, days)

create table if not exists public.menu_views (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  day           date not null,
  kind          text not null check (kind in ('visit', 'category', 'item', 'order_click', 'whatsapp')),
  ref           text not null default '' check (length(ref) <= 80),
  hits          int  not null default 0 check (hits >= 0),
  primary key (restaurant_id, day, kind, ref)
);

alter table public.menu_views enable row level security;
drop policy if exists menu_views_member_read on public.menu_views;
create policy menu_views_member_read on public.menu_views for select using (public.is_member(restaurant_id));
revoke all on public.menu_views from anon;

create or replace function public.guest_menu_hit(p_slug text, p_kind text, p_ref text default '')
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  rid uuid; tz text; v_ref text := coalesce(left(btrim(p_ref), 80), '');
begin
  if p_kind is null or p_kind not in ('visit', 'category', 'item', 'order_click', 'whatsapp') then return; end if;
  select r.id, coalesce(r.timezone, 'Africa/Cairo') into rid, tz from public.restaurants r where r.slug = p_slug and r.active;
  if rid is null then return; end if;
  if p_kind in ('visit', 'order_click', 'whatsapp') then v_ref := ''; end if;
  if p_kind = 'category' and not exists (select 1 from public.menu_categories c where c.restaurant_id = rid and c.id::text = v_ref) then return; end if;
  if p_kind = 'item' and not exists (select 1 from public.menu_items i where i.restaurant_id = rid and i.id::text = v_ref) then return; end if;
  insert into public.menu_views as v (restaurant_id, day, kind, ref, hits)
  values (rid, (now() at time zone tz)::date, p_kind, v_ref, 1)
  on conflict (restaurant_id, day, kind, ref) do update set hits = least(v.hits + 1, 10000000);
end $$;

create or replace function public.menu_stats(p_restaurant uuid, p_days int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', v.day, 'kind', v.kind, 'ref', v.ref, 'hits', v.hits) order by v.day), '[]'::jsonb)
  from public.menu_views v
  where public.is_member(p_restaurant)
    and v.restaurant_id = p_restaurant
    and v.day >= current_date - (least(greatest(coalesce(p_days, 30), 1), 366) - 1);
$$;

revoke all on function public.guest_menu_hit(text, text, text) from public;
revoke all on function public.menu_stats(uuid, int) from public;
grant execute on function public.guest_menu_hit(text, text, text) to anon, authenticated;
grant execute on function public.menu_stats(uuid, int) to authenticated;

do $$ begin
  if to_regclass('sufra_security.rpc_exposure') is not null then
    insert into sufra_security.rpc_exposure (fn, anon, staff, note) values
      ('guest_menu_hit', true, true, 'public digital menu (0171): visit counters, ids validated, no personal data'),
      ('menu_stats', false, true, 'Menu Studio (0171): visit counters, members only')
    on conflict (fn) do update set anon = excluded.anon, staff = excluded.staff, note = excluded.note;
    perform sufra_security.lockdown();
  end if;
end $$;
