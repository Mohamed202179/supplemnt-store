-- ============================================================
-- 0001 — أعمدة الباندل على بنود الفاتورة (كل البراندات)
--
-- __S__ = اسم schema البراند، بيتبدّل وقت التشغيل من scripts/db-migrate.sh.
-- نفس الأعمدة موجودة في قالب platform.provision_store، فالبراند الجديد
-- بياخدها من أول يوم، والملف ده للبراندات اللي اتولدت قبلها.
--
-- آمن لو اشتغل أكتر من مرة: كل جملة add column if not exists.
-- مش بيمسح ومش بيعدّل أي بيانات. بيضيف أعمدة فاضية بس.
--
-- bundle_id من غير foreign key قصدًا: الباندل ممكن يتعدّل أو يتشال بعد كده،
-- والفاتورة القديمة لازم تفضل زي ما هي.
-- ============================================================

alter table __S__.sale_items add column if not exists bundle_id            uuid;
alter table __S__.sale_items add column if not exists bundle_name_snapshot text;
alter table __S__.sale_items add column if not exists bundle_qty           numeric(12,2);
alter table __S__.sale_items add column if not exists bundle_paid          numeric(12,2);

create index if not exists idx_sale_items_bundle on __S__.sale_items(bundle_id);

-- لو البراند مقفول عليه التكلفة (06_cost_lock.sql): الأعمدة الجديدة لازم تتضاف
-- لقايمة الأعمدة المسموحة للأعضاء، وإلا قراءة الـPOS من sale_items هتفشل.
-- الدالة مش موجودة على براند لسه ما شغّلش 06، فبنتخطاها بهدوء.
do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'platform' and p.proname = 'apply_cost_lock'
  ) then
    perform platform.apply_cost_lock('__S__');
  end if;
end $$;
