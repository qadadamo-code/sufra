-- Categories of manufactured products become a list the restaurant defines (mfg_settings.product_categories), so the
-- fixed list on mfg_products goes. (Schema part of the Cost Control constants; no data.)
alter table public.mfg_products drop constraint if exists mfg_products_category_check;
alter table public.mfg_settings add column if not exists product_categories jsonb;
