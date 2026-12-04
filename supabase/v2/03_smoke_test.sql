-- ============================================================
-- 03_smoke_test.sql  —  اختبار دوال البيع/الشراء/الإلغاء (بيتلغي في الآخر: ROLLBACK)
-- 1) استبدل <OWNER-USER-UUID> بـ id مستخدم عضو owner في البراند (من Authentication → Users).
-- 2) استبدل bfit باسم البراند لو بتختبر براند تاني.
-- 3) شغّل الملف كله. لو وصل لآخره من غير error = الدوال سليمة. (بيعمل ROLLBACK فمش بيسيب داتا.)
-- ============================================================
begin;

select set_config('request.jwt.claims',
  json_build_object('sub', '<OWNER-USER-UUID>', 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_prod uuid; v_sup uuid; v_cust uuid; v_pur uuid; v_sale uuid; v_stock numeric; v_debt numeric;
  v_pay uuid; v_sale2 uuid; v_pur2 uuid; v_res jsonb; v_res2 jsonb;
begin
  insert into bfit.products (name, selling_price, purchase_price, min_stock) values ('منتج اختبار', 200, 100, 2) returning id into v_prod;
  insert into bfit.suppliers (name) values ('مورد اختبار') returning id into v_sup;
  insert into bfit.customers (name) values ('عميل اختبار') returning id into v_cust;

  -- شراء 10 بتكلفة 120، ندفع 1000 من 1200  → دين مورد 200
  v_pur := bfit.create_purchase(v_sup, jsonb_build_array(jsonb_build_object('product_id', v_prod, 'quantity', 10, 'unit_cost', 120)), 0, 1000);
  select current_stock into v_stock from bfit.products where id = v_prod;
  assert v_stock = 10, 'stock after purchase should be 10, got ' || v_stock;
  select current_debt into v_debt from bfit.suppliers where id = v_sup;
  assert v_debt = 200, 'supplier debt should be 200, got ' || v_debt;

  -- بيع 3 بخصم 50 ودفع 300 من 550 → دين عميل 250
  v_sale := bfit.create_sale(v_cust, null, jsonb_build_array(jsonb_build_object('product_id', v_prod, 'quantity', 3)), 50, 300, null);
  select current_stock into v_stock from bfit.products where id = v_prod;
  assert v_stock = 7, 'stock after sale should be 7, got ' || v_stock;
  select current_debt into v_debt from bfit.customers where id = v_cust;
  assert v_debt = 250, 'customer debt should be 250, got ' || v_debt;
  assert (select profit from bfit.owner_sale_costs where sale_id = v_sale) = 3*(200-120) - 50, 'profit wrong';

  -- بيع أكتر من المتاح لازم يفشل
  begin
    perform bfit.create_sale(v_cust, null, jsonb_build_array(jsonb_build_object('product_id', v_prod, 'quantity', 99)), 0, null, null);
    raise exception 'oversell was NOT blocked';
  exception when others then
    assert sqlerrm like '%غير متوفرة%', 'unexpected error: ' || sqlerrm;
  end;

  -- التكلفة بتتقرا من الـ view بتاعة المالك
  assert (select purchase_price from bfit.owner_product_costs where product_id = v_prod) = 120, 'owner_product_costs should expose the latest cost (120)';

  -- تحصيل 100 بإنستا باي: بترجّع id الدفعة وبتسجّل الطريقة والمتبقي بعدها
  v_pay := bfit.record_customer_payment(v_cust, 100, 'test', 'instapay');
  assert (select payment_method from bfit.payments where id = v_pay) = 'instapay', 'payment method not saved';
  assert (select balance_after from bfit.payments where id = v_pay) = 150, 'balance_after should be 150';
  select current_debt into v_debt from bfit.customers where id = v_cust;
  assert v_debt = 150, 'debt after payment should be 150, got ' || v_debt;

  -- إلغاء البيع يرجّع المخزون
  perform bfit.cancel_sale(v_sale);
  select current_stock into v_stock from bfit.products where id = v_prod;
  assert v_stock = 10, 'stock after cancel_sale should be 10, got ' || v_stock;

  -- إلغاء الشراء
  perform bfit.cancel_purchase(v_pur);
  select current_stock into v_stock from bfit.products where id = v_prod;
  assert v_stock = 0, 'stock after cancel_purchase should be 0, got ' || v_stock;

  -- سداد مورد 50 كاش: الطريقة والمتبقي بعدها
  v_pur2 := bfit.create_purchase(v_sup, jsonb_build_array(jsonb_build_object('product_id', v_prod, 'quantity', 1, 'unit_cost', 120)), 0, 0);
  v_pay := bfit.record_supplier_payment(v_sup, 50, null, 'cash');
  assert (select payment_method from bfit.payments where id = v_pay) = 'cash', 'supplier payment method not saved';
  assert (select balance_after from bfit.payments where id = v_pay) = 70, 'supplier balance_after should be 70';

  -- إلغاء دفعة المورد: المستحق يرجع 120، والدفعة تتعلّم ملغاة، وما ينفعش تتلغي مرتين
  perform bfit.cancel_payment(v_pay);
  assert (select status from bfit.payments where id = v_pay) = 'cancelled', 'supplier payment not cancelled';
  assert (select current_debt from bfit.suppliers where id = v_sup) = 120, 'cancel_payment must restore supplier debt';
  begin
    perform bfit.cancel_payment(v_pay);
    raise exception 'double cancel should have failed';
  exception when others then
    assert sqlerrm = 'الدفعة ملغاة بالفعل', 'unexpected error: ' || sqlerrm;
  end;

  -- فاتورة آجلة بالكامل (مدفوع = 0): مفيش طريقة دفع حتى لو اتبعتت
  v_sale2 := bfit.create_sale(v_cust, null, jsonb_build_array(jsonb_build_object('product_id', v_prod, 'quantity', 1)), 0, 0, null, 'instapay');
  assert (select payment_method from bfit.sales where id = v_sale2) is null, 'unpaid sale must have null payment_method';

  -- إلغاء دفعة عميل: الدين يرجع زي ما كان
  v_debt := (select current_debt from bfit.customers where id = v_cust);
  v_pay := bfit.record_customer_payment(v_cust, 1, null, 'cash');
  assert (select current_debt from bfit.customers where id = v_cust) = v_debt - 1, 'payment should reduce debt';
  perform bfit.cancel_payment(v_pay);
  assert (select current_debt from bfit.customers where id = v_cust) = v_debt, 'cancel_payment must restore customer debt';

  -- أسماء الأعضاء: الدالة بترجّع صفوف لعضو البراند
  assert exists (select 1 from bfit.member_names()), 'member_names returned nothing';

  -- إدارة الموظفين: القايمة بترجّع المالك، وماينفعش يعطّل نفسه، ولازم يفضل مالك نشط
  assert (select count(*) from bfit.list_members()) >= 1, 'list_members returned nothing';
  assert (select is_me from bfit.list_members() where is_me limit 1), 'list_members should flag current user';
  begin
    perform bfit.update_member(auth.uid(), 'owner', null, false);
    raise exception 'self deactivate should have failed';
  exception when others then
    assert sqlerrm like 'ماينفعش%', 'unexpected error: ' || sqlerrm;
  end;
  begin
    perform bfit.add_member('nobody-' || gen_random_uuid()::text || '@example.com', 'cashier');
    raise exception 'unknown email should have failed';
  exception when others then
    assert sqlerrm = 'مفيش حساب بالإيميل ده', 'unexpected error: ' || sqlerrm;
  end;

  -- مديونية يدوية: على عميل موجود وعلى عميل جديد بيتسجل في نفس الخطوة، والإلغاء بيرجّع الدين
  v_debt := (select current_debt from bfit.customers where id = v_cust);
  v_res := bfit.add_customer_debt(v_cust, 75, 'test');
  assert (select current_debt from bfit.customers where id = v_cust) = v_debt + 75, 'manual debt should add 75';
  v_res2 := bfit.add_customer_debt(null, 40, null, 'عميل تجريبي جديد', '01099990000');
  assert (v_res2 ->> 'created_customer')::boolean, 'new customer should be flagged as created';
  assert (select current_debt from bfit.customers where id = (v_res2 ->> 'customer_id')::uuid) = 40, 'new customer debt should be 40';
  begin
    perform bfit.add_customer_debt(null, 10, null, 'تاني', '01099990000');
    raise exception 'duplicate phone should have failed';
  exception when others then
    assert sqlerrm like 'فيه عميل مسجّل بنفس الرقم%', 'unexpected error: ' || sqlerrm;
  end;
  perform bfit.cancel_customer_debt((v_res ->> 'debt_id')::uuid);
  assert (select current_debt from bfit.customers where id = v_cust) = v_debt, 'cancel_customer_debt must restore debt';

  -- إقفال اليوم: الفرق بيتحسب على السيرفر، وطريقة دفع غلط بتتمنع
  perform bfit.save_day_closing(current_date,
    '[{"method":"cash","expected":1000,"counted":950},{"method":"instapay","expected":200,"counted":200}]'::jsonb, 'test');
  assert (select (lines -> 0 ->> 'difference')::numeric from bfit.day_closings where closing_date = current_date) = -50, 'closing difference should be -50';
  begin
    perform bfit.save_day_closing(current_date, '[{"method":"paypal","expected":1,"counted":1}]'::jsonb);
    raise exception 'bad method should have failed';
  exception when others then
    assert sqlerrm = 'طريقة دفع غير صحيحة', 'unexpected error: ' || sqlerrm;
  end;

  raise notice '✅ كل الاختبارات نجحت';
end;
$$;

rollback;
