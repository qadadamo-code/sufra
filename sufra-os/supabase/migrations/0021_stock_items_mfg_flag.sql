-- Warehouse items: `mfg = false` keeps a stock item out of recipes until a manager switches it on
-- (المخازن > مواد الخام). Schema only; no items are inserted.
alter table public.stock_items add column if not exists mfg boolean not null default true;
