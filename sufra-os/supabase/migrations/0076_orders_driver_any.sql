-- مندوب التوصيل على الطلب (Saqr 2026-12-02): الكاشير بيختار المندوب من «خدمة التوصيل» (fin_docs kind delivery-driver)،
-- فـ orders.driver_id ممكن يبقى مندوب مش مستخدم. بنشيل الربط الإجباري بجدول المستخدمين بس؛ مفيش بيانات بتتغير.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'f' and pg_get_constraintdef(oid) like 'FOREIGN KEY (driver_id)%'
  loop
    execute format('alter table public.orders drop constraint %I', c);
  end loop;
end $$;
