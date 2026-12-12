-- 0117_pos_till_extras.sql — POS & Menu team.
-- Columns only (no new tables, so existing RLS on these tables applies unchanged):
--   menu_items.open_price   : the cashier types the price at the till (needs a note + approval per the restaurant profile)
--   payments.rounding       : cash rounding on this tender in units (+ guest paid more than due, − less); drawer expected = amount + rounding
--   payments.currency/fx_*  : foreign-currency cash: what the guest handed over and the rate used (change is always given in EGP)
--   checks.loyalty          : the loyalty member linked to the bill and what is being redeemed (moves with the bill between devices)
alter table public.menu_items add column if not exists open_price boolean not null default false;
alter table public.payments add column if not exists rounding bigint not null default 0;
alter table public.payments add column if not exists currency text;
alter table public.payments add column if not exists fx_amount numeric(14,2);
alter table public.payments add column if not exists fx_rate numeric(14,6);
alter table public.payments drop constraint if exists payments_fx_pair;
alter table public.payments add constraint payments_fx_pair check ((currency is null) = (fx_amount is null) and (currency is null) = (fx_rate is null) and (fx_rate is null or fx_rate > 0));
alter table public.checks add column if not exists loyalty jsonb;
comment on column public.checks.loyalty is 'POS loyalty link {customerId,name,burnPoints,burnValue,rewardId,rewardName,otpVerified,at}; committed to the loyalty ledger when the bill is paid';
