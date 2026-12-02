-- ============================================================
-- 07: فحص قفل التكلفة (بعد تفعيل platform.lock_costs('bfit'))
-- بدّل <OWNER-USER-UUID> و<CASHIER-USER-UUID> بـ UUID فعليين من platform.store_members.
-- كل حاجة جوه transaction وبتنتهي بـ ROLLBACK (مفيش أثر على الداتا).
-- النتيجة المتوقعة: ✅ owner ok  و ✅ cashier ok
-- ============================================================
begin;

-- ---------- المالك ----------
select set_config('request.jwt.claims',
  json_build_object('sub', '<OWNER-USER-UUID>', 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_denied boolean := false;
  v_n      int;
begin
  -- القراءة المباشرة لعمود التكلفة لازم تتمنع (حتى على المالك: بيقرأها من الـ view)
  begin
    perform purchase_price from bfit.products limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'قراءة purchase_price المباشرة لازم تتمنع (القفل مش متفعّل؟)';

  -- المالك يقرأ التكلفة من الـ view
  select count(*) into v_n from bfit.owner_product_costs;
  assert v_n > 0, 'المالك لازم يشوف التكلفة من owner_product_costs';

  -- باقي الأعمدة شغالة عادي
  perform id, name, selling_price, current_stock from bfit.products limit 1;
  raise notice '✅ owner ok (% منتج بتكلفته)', v_n;
end;
$$;

-- ---------- الكاشير ----------
select set_config('request.jwt.claims',
  json_build_object('sub', '<CASHIER-USER-UUID>', 'role', 'authenticated')::text, true);

do $$
declare
  v_denied boolean := false;
  v_n      int;
begin
  begin
    perform profit from bfit.sales limit 1;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  assert v_denied, 'الكاشير المفروض مايقدرش يقرأ sales.profit';

  select count(*) into v_n from bfit.owner_product_costs;
  assert v_n = 0, 'الكاشير المفروض مايشوفش أي صف في owner_product_costs';

  select count(*) into v_n from bfit.owner_sale_costs;
  assert v_n = 0, 'الكاشير المفروض مايشوفش أي صف في owner_sale_costs';

  perform id, name, selling_price from bfit.products limit 1; -- بيعرف يقرأ باقي بيانات المنتج
  raise notice '✅ cashier ok';
end;
$$;

rollback;
