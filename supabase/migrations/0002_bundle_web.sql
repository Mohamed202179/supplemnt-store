-- ============================================================
-- 0002 — الباندل على الموقع (البراندات اللي عندها متجر بس)
--
-- __S__ = اسم schema البراند، بيتبدّل وقت التشغيل من scripts/db-migrate.sh.
-- نفس محتوى sql/24_web_bundles_pos.sql اللي كان في ريبو الموقع، بس بقت
-- سكيما متغيّرة بدل daily_dose المكتوبة بالحرف.
--
-- اللي بيعمله:
--   1) web_bundles: وصف عربي وإنجليزي.
--   2) web_bundle_images: صور الباكدج (زي web_product_images بالحرف) + view عام.
--   3) storefront_bundles: الوصف، الصور، وأقصى عدد باندلات متاح من المخزون.
--   4) web_place_order: بيسجّل الباكدج كوسم على بنود الفاتورة + نصيب كل مكوّن
--      من الفلوس اللي اتدفعت.
--   5) دوال شاشة الإدارة: قراءة/حفظ الباكدج وصوره.
--
-- اللي مش بيتغيّر: المخزون بينزل من كل مكوّن بكميته، والمجموع والخصم والإجمالي
-- والربح زي ما هما بالظبط (سعر القايمة في البنود، وتوفير الباكدج في sales.discount).
--
-- آمن لو اشتغل أكتر من مرة. الاستثناء الوحيد: view بيتشال ويتعاد (مفيش حاجة
-- بتعتمد عليه)، ودالة web_place_order بتتبدّل بنفس التوقيع.
-- ============================================================

-- الملف ده بيحتاج طبقة أسعار الموقع (storefront_prices) اللي بتيجي من ملفات
-- الموقع. لو البراند مش متجر، شيل has_storefront من brands.json بدل ما تشغّله.
do $guard$
begin
  if to_regclass('__S__.storefront_prices') is null then
    raise exception 'البراند __S__ مالوش جداول موقع (storefront_prices). المشغّل المفروض يتخطى الملف ده لوحده؛ لو وصلت هنا يبقى الملف اتشغّل بإيدك على سكيمة غلط';
  end if;
end
$guard$;

-- بنود طلب الموقع بتاخد نفس الوسم، عشان شاشة طلبات الموقع تعرض الباندل كباندل.
alter table if exists __S__.web_order_items add column if not exists bundle_id   uuid;
alter table if exists __S__.web_order_items add column if not exists bundle_name text;
alter table if exists __S__.web_order_items add column if not exists bundle_qty  numeric(12,2);
alter table if exists __S__.web_order_items add column if not exists bundle_paid numeric(12,2);

-- ---------- 2) الوصف وصور الباكدج ----------
alter table __S__.web_bundles add column if not exists description_ar text not null default '';
alter table __S__.web_bundles add column if not exists description_en text not null default '';

-- نفس شكل web_product_images (sql/17): صف لكل صورة، مرتّبة، وواحدة أساسية.
create table if not exists __S__.web_bundle_images (
  bundle_id  uuid        not null references __S__.web_bundles(id) on delete cascade,
  image_url  text        not null,
  position   integer     not null default 1,
  is_main    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (bundle_id, image_url)
);

alter table __S__.web_bundle_images enable row level security;

create or replace view __S__.storefront_bundle_images as
  select bundle_id, image_url, position, is_main
    from __S__.web_bundle_images;

grant select on __S__.storefront_bundle_images to anon, authenticated;

-- ---------- 3) الباكدجات للقراءة العامة ----------
-- image_url = الصورة الأساسية (ولو مفيش صور في الجدول، اللينك القديم).
-- images = كل الصور بترتيبها. max_bundles = أقصى عدد باندلات متاح من المخزون.
-- ترتيب الأعمدة اتغيّر، فالـview بتتشال وتتعاد (مفيش أي حاجة بتعتمد عليها).
drop view if exists __S__.storefront_bundles;

create view __S__.storefront_bundles as
select b.id, b.name_ar, b.name_en, b.description_ar, b.description_en, b.price,
       coalesce((
         select i.image_url from __S__.web_bundle_images i
          where i.bundle_id = b.id and i.is_main
          order by i.position, i.image_url limit 1), b.image_url) as image_url,
       coalesce((
         select jsonb_agg(jsonb_build_object('image_url', i.image_url, 'is_main', i.is_main)
                          order by i.position, i.image_url)
           from __S__.web_bundle_images i
          where i.bundle_id = b.id), '[]'::jsonb) as images,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'product_id', bi.product_id,
                  'name', coalesce(g.name, p.name),
                  'qty', bi.qty,
                  'price', coalesce(sp.site_price, p.selling_price),
                  'image_url', coalesce(p.image_url, g.image_url))
                order by coalesce(g.name, p.name))
           from __S__.web_bundle_items bi
           join __S__.products p on p.id = bi.product_id
           left join __S__.product_groups g on g.id = p.group_id
           left join __S__.storefront_prices sp on sp.product_id = bi.product_id
          where bi.bundle_id = b.id), '[]'::jsonb) as items,
       case
         when exists (
           select 1 from __S__.web_bundle_items bi
             join __S__.products p on p.id = bi.product_id
            where bi.bundle_id = b.id and not p.is_active) then 0
         else greatest(0, coalesce((
           select floor(min(p.current_stock / bi.qty))
             from __S__.web_bundle_items bi
             join __S__.products p on p.id = bi.product_id
            where bi.bundle_id = b.id), 0))
       end as max_bundles
  from __S__.web_bundles b
 where b.is_active;

grant select on __S__.storefront_bundles to anon, authenticated;

-- ---------- 4) شاشة المالك: صور الباكدج ----------
create or replace function __S__.web_admin_bundle_images()
returns jsonb
language plpgsql security definer set search_path = __S__, pg_temp
as $$
begin
  if not platform.is_owner('__S__') then raise exception 'غير مصرح'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'bundle_id', bundle_id, 'image_url', image_url,
             'position', position, 'is_main', is_main)
           order by bundle_id, position, image_url)
      from web_bundle_images), '[]'::jsonb);
end;
$$;

-- حفظ صور باندل واحد: القايمة اللي بتيجي من الشاشة بتحل مكان اللي موجودة.
-- أول صورة أساسية لو مفيش واحدة متعلّمة.
create or replace function __S__.web_admin_bundle_images_save(p_bundle_id uuid, p_images jsonb)
returns jsonb
language plpgsql security definer set search_path = __S__, pg_temp
as $$
declare
  v_n    integer;
  v_url  text;
  v_main integer := 0;
  v_urls text[] := array[]::text[];
  i      integer;
begin
  if not platform.is_owner('__S__') then raise exception 'غير مصرح'; end if;
  if p_bundle_id is null then raise exception 'اختار الباكدج الأول'; end if;
  if not exists (select 1 from web_bundles where id = p_bundle_id) then
    raise exception 'الباكدج مش موجود';
  end if;
  if p_images is null or jsonb_typeof(p_images) <> 'array' then
    raise exception 'قايمة الصور مش مبعوتة صح';
  end if;

  v_n := jsonb_array_length(p_images);
  if v_n > 12 then raise exception 'أقصى عدد صور للباكدج 12، وانت باعت %', v_n; end if;

  for i in 0 .. v_n - 1 loop
    v_url := btrim(coalesce(p_images -> i ->> 'image_url', ''));
    if v_url = '' then raise exception 'الصورة رقم % من غير لينك', i + 1; end if;
    if length(v_url) > 1000 then raise exception 'لينك الصورة رقم % طويل أوي', i + 1; end if;
    if v_url !~* '^(https?://|/)' then raise exception 'لينك الصورة رقم % لازم يبدأ بـ https:// أو /', i + 1; end if;
    if v_url = any(v_urls) then raise exception 'الصورة رقم % مكرّرة: %', i + 1, v_url; end if;
    v_urls := v_urls || v_url;
    if v_main = 0 and coalesce((p_images -> i ->> 'is_main')::boolean, false) then v_main := i + 1; end if;
  end loop;
  if v_main = 0 and v_n > 0 then v_main := 1; end if;

  delete from web_bundle_images where bundle_id = p_bundle_id;
  if v_n > 0 then
    insert into web_bundle_images (bundle_id, image_url, position, is_main, updated_at)
    select p_bundle_id, btrim(p_images -> (n - 1) ->> 'image_url'), n, (n = v_main), now()
      from generate_series(1, v_n) as g(n);
  end if;

  return jsonb_build_object('ok', true, 'images', coalesce((
    select jsonb_agg(jsonb_build_object('image_url', image_url, 'position', position, 'is_main', is_main)
                     order by position, image_url)
      from web_bundle_images where bundle_id = p_bundle_id), '[]'::jsonb));
end;
$$;

revoke all on function __S__.web_admin_bundle_images() from public, anon;
revoke all on function __S__.web_admin_bundle_images_save(uuid, jsonb) from public, anon;
grant execute on function __S__.web_admin_bundle_images() to authenticated;
grant execute on function __S__.web_admin_bundle_images_save(uuid, jsonb) to authenticated;

-- ---------- 5) شاشة المالك: قراءة/حفظ الباكدج بالوصف ----------
create or replace function __S__.web_admin_bundles()
returns jsonb
language plpgsql security definer set search_path = __S__, pg_temp
as $$
begin
  if not platform.is_owner('__S__') then raise exception 'غير مصرح'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', b.id, 'name_ar', b.name_ar, 'name_en', b.name_en,
             'description_ar', b.description_ar, 'description_en', b.description_en,
             'image_url', coalesce(b.image_url, ''), 'price', b.price, 'is_active', b.is_active,
             'parts_value', coalesce((
                select sum(coalesce(sp.site_price, p.selling_price) * bi.qty)
                  from web_bundle_items bi
                  join products p on p.id = bi.product_id
                  left join storefront_prices sp on sp.product_id = bi.product_id
                 where bi.bundle_id = b.id), 0),
             'items', coalesce((
                select jsonb_agg(jsonb_build_object(
                         'product_id', bi.product_id,
                         'name', coalesce(g.name, p.name),
                         'qty', bi.qty,
                         'price', coalesce(sp.site_price, p.selling_price)) order by coalesce(g.name, p.name))
                  from web_bundle_items bi
                  join products p on p.id = bi.product_id
                  left join product_groups g on g.id = p.group_id
                  left join storefront_prices sp on sp.product_id = bi.product_id
                 where bi.bundle_id = b.id), '[]'::jsonb)) order by b.created_at desc)
      from web_bundles b), '[]'::jsonb);
end;
$$;

drop function if exists __S__.web_admin_bundle_save(uuid, text, text, text, numeric, boolean, jsonb);

create or replace function __S__.web_admin_bundle_save(
  p_id uuid, p_name_ar text, p_name_en text, p_image_url text, p_price numeric,
  p_is_active boolean, p_items jsonb, p_description_ar text default '', p_description_en text default ''
) returns jsonb
language plpgsql security definer set search_path = __S__, pg_temp
as $$
declare
  v_item jsonb;
  v_n int := 0;
begin
  if not platform.is_owner('__S__') then raise exception 'غير مصرح'; end if;
  if coalesce(btrim(p_name_ar), '') = '' and coalesce(btrim(p_name_en), '') = '' then
    raise exception 'اكتب اسم الباكدج';
  end if;
  if p_price is null or p_price <= 0 then raise exception 'سعر الباكدج لازم يكون أكبر من صفر'; end if;
  if coalesce(btrim(p_image_url), '') <> '' and p_image_url !~* '^https?://' and p_image_url !~ '^/' then
    raise exception 'لينك الصورة لازم يبدأ بـ https:// أو /';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'الباكدج لازم يكون فيه منتج واحد على الأقل';
  end if;

  if p_id is null then
    insert into web_bundles (name_ar, name_en, image_url, price, is_active, description_ar, description_en)
    values (coalesce(btrim(p_name_ar), ''), coalesce(btrim(p_name_en), ''), nullif(btrim(p_image_url), ''),
            p_price, coalesce(p_is_active, true), coalesce(p_description_ar, ''), coalesce(p_description_en, ''))
    returning id into p_id;
  else
    update web_bundles
       set name_ar = coalesce(btrim(p_name_ar), ''), name_en = coalesce(btrim(p_name_en), ''),
           image_url = nullif(btrim(p_image_url), ''), price = p_price, is_active = coalesce(p_is_active, true),
           description_ar = coalesce(p_description_ar, ''), description_en = coalesce(p_description_en, '')
     where id = p_id;
    if not found then raise exception 'الباكدج غير موجود'; end if;
    delete from web_bundle_items where bundle_id = p_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if (v_item->>'qty')::numeric <= 0 then raise exception 'كمية غلط في الباكدج'; end if;
    insert into web_bundle_items (bundle_id, product_id, qty)
    values (p_id, (v_item->>'product_id')::uuid, (v_item->>'qty')::numeric)
    on conflict (bundle_id, product_id) do update set qty = excluded.qty;
    v_n := v_n + 1;
  end loop;

  return jsonb_build_object('ok', true, 'id', p_id, 'items', v_n);
end;
$$;

-- حذف الباكدج: بيشيل الباكدج وصوره ومنتجاته من جدول الباكدج بس.
-- الفواتير القديمة مبتتأثرش: الأسم والفلوس متسجّلين في sale_items وقت البيع.
create or replace function __S__.web_admin_bundle_delete(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = __S__, pg_temp
as $$
begin
  if not platform.is_owner('__S__') then raise exception 'غير مصرح'; end if;
  delete from web_bundles where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'web_admin_bundles()',
    'web_admin_bundle_save(uuid, text, text, text, numeric, boolean, jsonb, text, text)',
    'web_admin_bundle_delete(uuid)'
  ] loop
    execute format('revoke all on function __S__.%s from public, anon', f);
    execute format('grant execute on function __S__.%s to authenticated', f);
  end loop;
end $$;

-- ---------- 6) وضع الطلب: وسم الباكدج + نصيب كل مكوّن من المدفوع ----------
drop function if exists __S__.web_place_order(text, jsonb, jsonb, text, text, text, jsonb);

create or replace function __S__.web_place_order(
  p_key               text,
  p_customer          jsonb,
  p_items             jsonb,
  p_payment_method    text,
  p_payment_reference text default null,
  p_coupon            text default null,
  p_bundles           jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = __S__, pg_temp
as $$
declare
  v_name      text;
  v_phone     text;
  v_gov       text;
  v_city      text;
  v_address   text;
  v_notes     text;
  v_agg       record;
  v_bundle    record;
  v_prod      record;
  v_comp      record;
  v_full_name text;
  v_price     numeric;          -- سعر الموقع للوحدة
  v_subtotal  numeric := 0;     -- مجموع البنود بأسعار الموقع
  v_gross     numeric := 0;     -- ربح البنود بأسعار الموقع
  v_bundle_save numeric := 0;   -- توفير الباكدجات
  v_coupon_dis  numeric := 0;   -- خصم الكوبون
  v_discount  numeric := 0;
  v_ship_flat numeric := 60;
  v_free_from numeric := 1500;
  v_shipping  numeric := 0;
  v_total     numeric := 0;
  v_sale_id   uuid;
  v_invoice   int;
  v_order_id  uuid;
  v_state     text;
  v_new_stock numeric;
  v_row       record;
  v_code      text;
  v_cpn       record;
  v_lines     jsonb := '[]'::jsonb;   -- سطر لكل (باندل، منتج) أو منتج عادي
  v_blines    jsonb;                  -- سطور باندل واحد قبل ما تتضاف
  v_bundle_base numeric;              -- سعر مكوّنات باندل واحد بأسعار الموقع
  v_bname     text;
  v_share     numeric;                -- نصيب مكوّن واحد من سعر باندل واحد
  v_alloc     numeric;
  v_diff      numeric;
begin
  if p_key is null or length(btrim(p_key)) < 8 then
    raise exception 'مفتاح الطلب غير صحيح';
  end if;

  select * into v_row from web_orders where idempotency_key = btrim(p_key);
  if found then
    return jsonb_build_object('order_id', v_row.id, 'invoice_number', v_row.invoice_number,
                              'total', v_row.total, 'discount', coalesce(v_row.discount, 0),
                              'state', v_row.state, 'duplicate', true);
  end if;

  -- بيانات العميل
  v_name    := nullif(btrim(coalesce(p_customer->>'name','')), '');
  v_phone   := regexp_replace(coalesce(p_customer->>'phone',''), '\D', '', 'g');
  v_gov     := nullif(btrim(coalesce(p_customer->>'governorate','')), '');
  v_city    := nullif(btrim(coalesce(p_customer->>'city','')), '');
  v_address := nullif(btrim(coalesce(p_customer->>'address','')), '');
  v_notes   := nullif(btrim(coalesce(p_customer->>'notes','')), '');

  if v_name is null or length(v_name) < 3 then raise exception 'اكتب الاسم بالكامل'; end if;
  if v_phone is null or length(v_phone) < 10 or length(v_phone) > 15 then raise exception 'رقم الموبايل غير صحيح'; end if;
  if v_gov is null then raise exception 'اختار المحافظة'; end if;
  if v_address is null or length(v_address) < 6 then raise exception 'اكتب العنوان بالتفصيل'; end if;

  if p_payment_method is null or p_payment_method not in ('instapay','vodafone_cash','cod') then
    raise exception 'طريقة دفع غير صحيحة';
  end if;

  if (p_items is null or jsonb_typeof(p_items) <> 'array') then
    raise exception 'السلة فاضية';
  end if;
  if (p_bundles is null or jsonb_typeof(p_bundles) <> 'array') then
    p_bundles := '[]'::jsonb;
  end if;
  if jsonb_array_length(p_items) = 0 and jsonb_array_length(p_bundles) = 0 then
    raise exception 'السلة فاضية';
  end if;
  if jsonb_array_length(p_items) > 50 or jsonb_array_length(p_bundles) > 20 then raise exception 'عدد الأصناف كبير'; end if;

  -- الباكدجات: كل باندل بيتحوّل لسطور مكوّنات موسومة بـ bundle_id،
  -- وكل سطر بياخد نصيبه من السعر المدفوع (bundle_paid).
  for v_bundle in
    select (e->>'bundle_id')::uuid as bundle_id, sum((e->>'qty')::numeric) as qty
      from jsonb_array_elements(p_bundles) e
     group by 1
  loop
    if v_bundle.bundle_id is null then raise exception 'باكدج غير صحيح'; end if;
    if v_bundle.qty is null or v_bundle.qty <= 0 or v_bundle.qty > 10 then raise exception 'كمية الباكدج غير صحيحة'; end if;

    select b.id, b.price, coalesce(nullif(btrim(b.name_ar), ''), nullif(btrim(b.name_en), ''), 'باندل') as name
      into v_prod
      from web_bundles b where b.id = v_bundle.bundle_id and b.is_active;
    if not found then raise exception 'الباكدج غير متاح'; end if;
    v_bname := v_prod.name;

    -- سعر مكوّنات باندل واحد بأسعار الموقع
    select coalesce(sum(coalesce(sp.site_price, p.selling_price) * bi.qty), 0) into v_bundle_base
      from web_bundle_items bi
      join products p on p.id = bi.product_id
      left join storefront_prices sp on sp.product_id = bi.product_id
     where bi.bundle_id = v_bundle.bundle_id;
    if v_bundle_base <= 0 then raise exception 'الباكدج فاضي'; end if;

    v_bundle_save := v_bundle_save + greatest(0, v_bundle_base - v_prod.price) * v_bundle.qty;

    -- نصيب كل مكوّن من سعر باندل واحد، بالتناسب مع سعره في القايمة.
    -- الباقي من التقريب بيتحط على أكبر مكوّن، عشان مجموع السطور يساوي السعر بالظبط.
    v_blines := '[]'::jsonb;
    v_alloc  := 0;
    for v_comp in
      select bi.product_id,
             bi.qty,
             coalesce(sp.site_price, p.selling_price) as site_price
        from web_bundle_items bi
        join products p on p.id = bi.product_id
        left join storefront_prices sp on sp.product_id = bi.product_id
       where bi.bundle_id = v_bundle.bundle_id
       order by coalesce(sp.site_price, p.selling_price) * bi.qty desc, bi.product_id
    loop
      v_share := round(v_prod.price * (v_comp.site_price * v_comp.qty) / v_bundle_base, 2);
      v_alloc := v_alloc + v_share;
      v_blines := v_blines || jsonb_build_object(
        'product_id',  v_comp.product_id,
        'qty',         v_comp.qty * v_bundle.qty,
        'bundle_id',   v_bundle.bundle_id,
        'bundle_name', v_bname,
        'bundle_qty',  v_bundle.qty,
        'bundle_paid', round(v_share * v_bundle.qty, 2));
    end loop;

    v_diff := round(v_prod.price - v_alloc, 2);
    if v_diff <> 0 and jsonb_array_length(v_blines) > 0 then
      v_blines := jsonb_set(v_blines, '{0,bundle_paid}', to_jsonb(
        round((v_blines -> 0 ->> 'bundle_paid')::numeric + v_diff * v_bundle.qty, 2)));
    end if;

    v_lines := v_lines || v_blines;
  end loop;

  -- بنود السلة العادية
  for v_agg in select (e->>'product_id')::uuid as product_id, sum((e->>'qty')::numeric) as qty
                 from jsonb_array_elements(p_items) e group by 1
  loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('product_id', v_agg.product_id, 'qty', v_agg.qty));
  end loop;

  -- فحص المخزون على مجموع كل منتج (باندل + عادي)، بترتيب ثابت لقفل الصفوف
  for v_agg in
    select (e->>'product_id')::uuid as product_id, sum((e->>'qty')::numeric) as qty
      from jsonb_array_elements(v_lines) e
     group by 1
     order by 1
  loop
    if v_agg.product_id is null then raise exception 'منتج غير صحيح'; end if;
    if v_agg.qty is null or v_agg.qty <= 0 or v_agg.qty > 200 then raise exception 'كمية غير صحيحة'; end if;

    select p.id, p.name, p.flavor, p.size, p.selling_price, p.purchase_price,
           p.current_stock, p.is_active, g.name as group_name
      into v_prod
      from products p
      left join product_groups g on g.id = p.group_id
     where p.id = v_agg.product_id
     for update of p;

    if not found then raise exception 'منتج غير موجود'; end if;
    if not v_prod.is_active then raise exception 'المنتج "%" غير متاح حاليًا', v_prod.name; end if;

    v_full_name := case
      when v_prod.group_name is null then v_prod.name
      else v_prod.group_name || coalesce(
             ' — ' || nullif(concat_ws(' ', nullif(v_prod.flavor,''), nullif(v_prod.size,'')), ''), '')
    end;

    if v_agg.qty > v_prod.current_stock then
      raise exception 'الكمية المطلوبة من "%" غير متوفرة (المتاح %)', v_full_name, v_prod.current_stock;
    end if;

    -- سعر الموقع (بعد العرض لو فيه عرض ساري)
    select coalesce(sp.site_price, v_prod.selling_price) into v_price
      from (select 1) x
      left join storefront_prices sp on sp.product_id = v_prod.id;

    v_subtotal := v_subtotal + v_price * v_agg.qty;
    v_gross    := v_gross + (v_price - v_prod.purchase_price) * v_agg.qty;
  end loop;

  -- الكوبون
  v_code := nullif(upper(btrim(coalesce(p_coupon, ''))), '');
  if v_code is not null then
    select * into v_cpn from web_coupons where code = v_code for update;
    if not found then raise exception 'الكوبون غير صحيح'; end if;
    if not v_cpn.is_active then raise exception 'الكوبون متوقف'; end if;
    if v_cpn.starts_at is not null and v_cpn.starts_at > now() then raise exception 'الكوبون لسه مفتحش'; end if;
    if v_cpn.ends_at is not null and v_cpn.ends_at < now() then raise exception 'الكوبون انتهى'; end if;
    if v_cpn.max_uses is not null and v_cpn.used_count >= v_cpn.max_uses then raise exception 'الكوبون خلص'; end if;
    if v_subtotal < v_cpn.min_total then raise exception 'الكوبون للطلبات من % ج.م', v_cpn.min_total; end if;

    v_coupon_dis := case when v_cpn.kind = 'percent' then round(v_subtotal * v_cpn.value / 100, 2) else v_cpn.value end;
    v_coupon_dis := least(v_coupon_dis, v_subtotal);
  end if;

  v_discount := least(v_subtotal, v_bundle_save + v_coupon_dis);

  -- الشحن من إعدادات المتجر (بيتحسب على الصافي قبل الشحن)
  select coalesce(nullif(value,'')::numeric, 60)   into v_ship_flat from web_settings where key = 'shipping_flat';
  select coalesce(nullif(value,'')::numeric, 1500) into v_free_from from web_settings where key = 'free_shipping_from';
  v_shipping := case when (v_subtotal - v_discount) >= v_free_from then 0 else coalesce(v_ship_flat, 60) end;
  v_total    := v_subtotal - v_discount + v_shipping;

  -- فاتورة بيع في نفس قاعدة الـ POS: المخزون ينقص، الخصم على الفاتورة، والربح صافي بعد الخصم
  insert into sales (customer_name_snapshot, subtotal, discount, total,
                     paid_amount, remaining_amount, payment_status, profit, created_at, payment_method)
  values (v_name, v_subtotal, v_discount, v_total, 0, v_total, 'unpaid',
          v_gross - v_discount, now(), null)
  returning id, invoice_number into v_sale_id, v_invoice;

  v_state := case when p_payment_method = 'cod' then 'new' else 'awaiting_transfer' end;

  insert into web_orders (idempotency_key, sale_id, invoice_number, customer_name, phone, governorate,
                          city, address, notes, payment_method, payment_reference,
                          subtotal, discount, coupon_code, shipping, total, state)
  values (btrim(p_key), v_sale_id, v_invoice, v_name, v_phone, v_gov,
          v_city, v_address, v_notes, p_payment_method,
          nullif(btrim(coalesce(p_payment_reference,'')), ''),
          v_subtotal, v_discount, v_code, v_shipping, v_total, v_state)
  returning id into v_order_id;

  -- بنود الفاتورة (سطر لكل مكوّن موسوم بالباندل، وسطر لكل منتج عادي)
  -- + خصم المخزون + بنود الطلب
  for v_agg in
    select e from jsonb_array_elements(v_lines) e
  loop
    select p.id, p.name, p.flavor, p.size, p.selling_price, p.purchase_price, p.current_stock,
           g.name as group_name
      into v_prod
      from products p
      left join product_groups g on g.id = p.group_id
     where p.id = (v_agg.e->>'product_id')::uuid;

    v_full_name := case
      when v_prod.group_name is null then v_prod.name
      else v_prod.group_name || coalesce(
             ' — ' || nullif(concat_ws(' ', nullif(v_prod.flavor,''), nullif(v_prod.size,'')), ''), '')
    end;

    select coalesce(sp.site_price, v_prod.selling_price) into v_price
      from (select 1) x
      left join storefront_prices sp on sp.product_id = v_prod.id;

    insert into sale_items (sale_id, product_id, product_name_snapshot, quantity, unit_price, unit_cost,
                            line_total, bundle_id, bundle_name_snapshot, bundle_qty, bundle_paid)
    values (v_sale_id, v_prod.id, v_full_name, (v_agg.e->>'qty')::numeric, v_price, v_prod.purchase_price,
            v_price * (v_agg.e->>'qty')::numeric,
            (v_agg.e->>'bundle_id')::uuid, v_agg.e->>'bundle_name',
            (v_agg.e->>'bundle_qty')::numeric, (v_agg.e->>'bundle_paid')::numeric);

    update products set current_stock = current_stock - (v_agg.e->>'qty')::numeric
     where id = v_prod.id
     returning current_stock into v_new_stock;

    insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock, created_at)
    values (v_prod.id, 'sale', -(v_agg.e->>'qty')::numeric, 'طلب موقع رقم ' || v_invoice,
            v_new_stock + (v_agg.e->>'qty')::numeric, v_new_stock, now());

    insert into web_order_items (order_id, product_id, name_snapshot, qty, unit_price, line_total,
                                 bundle_id, bundle_name, bundle_qty, bundle_paid)
    values (v_order_id, v_prod.id, v_full_name, (v_agg.e->>'qty')::numeric, v_price,
            v_price * (v_agg.e->>'qty')::numeric,
            (v_agg.e->>'bundle_id')::uuid, v_agg.e->>'bundle_name',
            (v_agg.e->>'bundle_qty')::numeric, (v_agg.e->>'bundle_paid')::numeric);
  end loop;

  -- استهلاك الكوبون
  if v_code is not null then
    update web_coupons set used_count = used_count + 1 where code = v_code;
  end if;

  return jsonb_build_object('order_id', v_order_id, 'invoice_number', v_invoice,
                            'subtotal', v_subtotal, 'discount', v_discount, 'shipping', v_shipping,
                            'total', v_total, 'state', v_state, 'duplicate', false);
exception
  when unique_violation then
    select * into v_row from web_orders where idempotency_key = btrim(p_key);
    if found then
      return jsonb_build_object('order_id', v_row.id, 'invoice_number', v_row.invoice_number,
                                'total', v_row.total, 'discount', coalesce(v_row.discount, 0),
                                'state', v_row.state, 'duplicate', true);
    end if;
    raise;
end;
$$;

revoke all on function __S__.web_place_order(text, jsonb, jsonb, text, text, text, jsonb) from public;
grant execute on function __S__.web_place_order(text, jsonb, jsonb, text, text, text, jsonb) to anon, authenticated;

-- ============================================================
-- التراجع:
--   drop function if exists __S__.web_place_order(text, jsonb, jsonb, text, text, text, jsonb);
--   -- وبعدين ترجّع web_place_order من sql/07_web_pricing.sql
--   drop function if exists __S__.web_admin_bundle_images_save(uuid, jsonb);
--   drop function if exists __S__.web_admin_bundle_images();
--   drop view if exists __S__.storefront_bundle_images;
--   drop table if exists __S__.web_bundle_images;
--   alter table __S__.web_bundles drop column if exists description_en;
--   alter table __S__.web_bundles drop column if exists description_ar;
--   -- أعمدة الباكدج على sale_items: سيبها (الـPOS بيقراها)، أو امسحها بعد ما ترجّع الكود القديم.
-- ============================================================
