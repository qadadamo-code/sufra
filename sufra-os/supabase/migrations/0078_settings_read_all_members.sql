-- Westeros OS — كل موظفي المطعم بيقروا ثوابت النظام (Saqr 2026-12-03).
-- mfg_settings holds the roles and their permissions (userTypes / userTypeOf) and the ops settings. A cashier, waiter
-- or driver signed in with their own account could not read it, so the app found no role for them: every screen
-- showed and their allowed actions (selling an item that ran out) were refused. Reading is opened to every member
-- of the restaurant; writing stays as it was. Adds a policy only: no row changes.
drop policy if exists mfg_settings_select_members on public.mfg_settings;
create policy mfg_settings_select_members on public.mfg_settings for select to authenticated
  using (public.is_member(restaurant_id));

-- fin_settings holds the delivery providers the cashier picks from (and their fee shares): readable by every member too.
drop policy if exists fin_settings_select_members on public.fin_settings;
create policy fin_settings_select_members on public.fin_settings for select to authenticated
  using (public.is_member(restaurant_id));
