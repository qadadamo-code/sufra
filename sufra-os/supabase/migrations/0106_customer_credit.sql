-- الزبون يقبل حساب آجل (Saqr 2026-12-09): a customer may buy on account at the cashier, with a limit.
alter table public.customers
  add column if not exists credit_on boolean not null default false,
  add column if not exists credit_limit bigint;

-- على حساب الزبون: a payment method of its own
alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check check (method in ('cash', 'card', 'wallet', 'instapay', 'online', 'gift_card', 'employee', 'customer'));
