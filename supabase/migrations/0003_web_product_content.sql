-- ============================================================
-- __S__ — محتوى المنتج (وصف، فوائد، مكونات، طريقة الاستخدام، جرعات، أهداف)
--
-- __S__ = اسم schema البراند، بيتبدّل وقت التشغيل من scripts/db-migrate.sh،
-- فالملف ده بيمشي على التلات براندات زي ما هو.
--
-- المشكلة اللي بيحلها: المتجر بيعرض في صفحة المنتج وصف/فوائد/مكونات/طريقة
-- استخدام/معلومات منتج، ومفيش أي مكان في القاعدة بيخزّنها، فالأدابتر في
-- ريبو الموقع (lib/data/supabaseAdapter.ts) بيحطها فاضية بالكود. الملف ده
-- بيضيف مكانها، وشاشة المحتوى في الـ POS بتكتب فيه، والموقع بيقرأه.
--
-- اللي بيعمله:
--   1) جدول __S__.web_product_content: صف واحد لكل منتج (المجموعة لو المنتج
--      جوه مجموعة)، فيه الحقول عربي وإنجليزي.
--   2) view عام للقراءة (storefront_product_content) — نص المحتوى بس، مفيش
--      أي حاجة تجارية.
--   3) دالتين محميتين بـ platform.is_owner: قراءة محتوى منتج، وحفظ محتواه.
--
-- المحتوى على مستوى المنتج (المجموعة) مش النوع: الفوائد والمكونات واحدة لكل
-- النكهات والأحجام، فمفتاح الصف هو نفس مفتاح صور المجموعة (group_id، أو
-- المنتج نفسه لو مش جوه مجموعة).
--
-- آمن لو اتشغّل أكتر من مرة. مفيش أي تعديل أو حذف في بيانات المنتجات
-- أو الأوردرات. الحذف الوحيد ممكن يحصل لصف محتوى واحد وقت ما المالك يفضّي
-- كل حقوله ويحفظ. التراجع في آخر الملف.
-- ============================================================

do $$
begin
  if to_regclass('__S__.storefront_catalog') is null or to_regclass('__S__.products') is null then
    raise exception 'Storefront catalog or POS products missing in __S__';
  end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure('platform.is_owner(text)') and prorettype = 'boolean'::regtype) then
    raise exception 'Missing platform.is_owner(text) returning boolean';
  end if;
  if (select atttypid from pg_attribute where attrelid = '__S__.products'::regclass and attname = 'id' and not attisdropped) is distinct from 'uuid'::regtype then
    raise exception 'Unexpected POS product ID type in __S__';
  end if;
  if exists (select 1 from __S__.storefront_catalog c
    left join __S__.products p on p.id::text = c.variant_id::text
    where p.id is null or c.group_id::text is distinct from p.group_id::text) then
    raise exception 'Storefront variant/group keys do not match POS product rows in __S__';
  end if;
end;
$$;

-- ---------- 1) جدول المحتوى ----------
-- كل الحقول نص وافتراضيها فاضي، عشان المنتج اللي لسه مكتوبش عنه حاجة يفضل
-- زي دلوقتي بالظبط (المتجر بيعرض الأقسام اللي فيها نص بس).
create table if not exists __S__.web_product_content (
  product_id     text primary key,
  description_ar text not null default '',
  description_en text not null default '',
  benefits_ar    text not null default '',
  benefits_en    text not null default '',
  ingredients_ar text not null default '',
  ingredients_en text not null default '',
  usage_ar       text not null default '',
  usage_en       text not null default '',
  goals_ar       text not null default '',
  goals_en       text not null default '',
  updated_at     timestamptz not null default now()
);

alter table __S__.web_product_content enable row level security;
revoke all on __S__.web_product_content from public, anon, authenticated;

-- ---------- 2) قراءة عامة للمتجر ----------
-- المحتوى بس، بدون أي عمود داخلي. الـ view بيتقرأ بالـ anon key من
-- supabaseAdapter في ريبو الموقع.
create or replace view __S__.storefront_product_content as
  select product_id,
         description_ar, description_en,
         benefits_ar,    benefits_en,
         ingredients_ar, ingredients_en,
         usage_ar,       usage_en,
         goals_ar,       goals_en
    from __S__.web_product_content c
    where exists (
      select 1 from __S__.storefront_catalog p
      where coalesce(p.group_id::text, p.variant_id::text) = c.product_id
    );

revoke all on __S__.storefront_product_content from public, anon, authenticated;
grant select on __S__.storefront_product_content to anon, authenticated;

-- ---------- 3) شاشة الـ POS: قراءة محتوى منتج ----------
create or replace function __S__.web_admin_product_content(p_product_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id text := btrim(coalesce(p_product_id, ''));
begin
  if platform.is_owner('__S__') is not true then raise insufficient_privilege using message = 'غير مصرح'; end if;
  if v_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'اختار المنتج الأول'; end if;
  if not exists (select 1 from __S__.products p where p.group_id = v_id::uuid or (p.group_id is null and p.id = v_id::uuid)) then
    raise exception 'المنتج مش موجود في القاعدة';
  end if;

  -- مفيش صف = المنتج لسه ملهوش محتوى، والشاشة بتفتح فاضية (null مش خطأ).
  return coalesce((
    select to_jsonb(t) from (
      select product_id,
             description_ar, description_en,
             benefits_ar,    benefits_en,
             ingredients_ar, ingredients_en,
             usage_ar,       usage_en,
             goals_ar,       goals_en
        from __S__.web_product_content
       where product_id = v_id) t
  ), 'null'::jsonb);
end;
$$;

revoke all on function __S__.web_admin_product_content(text) from public, anon;
grant execute on function __S__.web_admin_product_content(text) to authenticated;

-- ---------- 4) شاشة الـ POS: حفظ محتوى منتج ----------
-- الحفظ بيحل مكان المحتوى القديم للمنتج ده كله (صف واحد). لو كل الحقول
-- فاضية، الصف بيتشال والمتجر بيرجع يعرض المنتج من غير محتوى.
create or replace function __S__.web_admin_product_content_save(p_product_id text, p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_id   text := btrim(coalesce(p_product_id, ''));
  v_c    jsonb := p_content;
  v_row  __S__.web_product_content;
  v_key  text;
  v_text text;
  v_any  boolean := false;
  -- أطول نص مسموح في أي حقل (الوصف والمكونات ممكن يطولوا، والباقي أقل).
  c_max  constant integer := 6000;
begin
  if platform.is_owner('__S__') is not true then raise insufficient_privilege using message = 'غير مصرح'; end if;
  if v_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'اختار المنتج الأول'; end if;
  if not exists (select 1 from __S__.products p where p.group_id = v_id::uuid or (p.group_id is null and p.id = v_id::uuid)) then
    raise exception 'المنتج مش موجود في القاعدة';
  end if;
  if jsonb_typeof(v_c) is distinct from 'object' then raise exception 'المحتوى مش مبعوت صح'; end if;


  -- تحقق من الطول قبل أي كتابة، عشان مايتحفظش نص مقصوص.
  foreach v_key in array array[
    'description_ar', 'description_en', 'benefits_ar', 'benefits_en',
    'ingredients_ar', 'ingredients_en', 'usage_ar', 'usage_en',
    'goals_ar', 'goals_en'
  ] loop
    if jsonb_typeof(v_c -> v_key) is distinct from 'string' then raise exception 'قيمة الحقل % مش نص', v_key; end if;
    v_text := btrim(coalesce(v_c ->> v_key, ''));
    if length(v_text) > c_max then
      raise exception 'النص في % أطول من الحد (% حرف)', v_key, c_max;
    end if;
    if v_text <> '' then v_any := true; end if;
  end loop;

  -- كل الحقول فاضية = مفيش محتوى: بنشيل الصف بدل ما نخزّن صف فاضي.
  if not v_any then
    delete from __S__.web_product_content where product_id = v_id;
    return 'null'::jsonb;
  end if;

  insert into __S__.web_product_content (
    product_id,
    description_ar, description_en,
    benefits_ar,    benefits_en,
    ingredients_ar, ingredients_en,
    usage_ar,       usage_en,
    goals_ar,       goals_en,
    updated_at)
  values (
    v_id,
    btrim(coalesce(v_c ->> 'description_ar', '')),
    btrim(coalesce(v_c ->> 'description_en', '')),
    btrim(coalesce(v_c ->> 'benefits_ar', '')),
    btrim(coalesce(v_c ->> 'benefits_en', '')),
    btrim(coalesce(v_c ->> 'ingredients_ar', '')),
    btrim(coalesce(v_c ->> 'ingredients_en', '')),
    btrim(coalesce(v_c ->> 'usage_ar', '')),
    btrim(coalesce(v_c ->> 'usage_en', '')),
    btrim(coalesce(v_c ->> 'goals_ar', '')),
    btrim(coalesce(v_c ->> 'goals_en', '')),
    now())
  on conflict (product_id) do update set
    description_ar = excluded.description_ar,
    description_en = excluded.description_en,
    benefits_ar    = excluded.benefits_ar,
    benefits_en    = excluded.benefits_en,
    ingredients_ar = excluded.ingredients_ar,
    ingredients_en = excluded.ingredients_en,
    usage_ar       = excluded.usage_ar,
    usage_en       = excluded.usage_en,
    goals_ar       = excluded.goals_ar,
    goals_en       = excluded.goals_en,
    updated_at     = now()
  returning * into v_row;

  return to_jsonb(v_row) - 'updated_at';
end;
$$;

revoke all on function __S__.web_admin_product_content_save(text, jsonb) from public, anon;
grant execute on function __S__.web_admin_product_content_save(text, jsonb) to authenticated;

-- ---------- التراجع ----------
-- drop view if exists __S__.storefront_product_content;
-- drop function if exists __S__.web_admin_product_content_save(text, jsonb);
-- drop function if exists __S__.web_admin_product_content(text);
-- drop table if exists __S__.web_product_content;

-- ---------- 5) عدد وحجم الجرعات خاصّين بالنوع (الطعم/الحجم) ----------
-- لا نستنتج الجرعات من اسم المقاس ولا ننسخ قيمة من نوع لآخر.
create table if not exists __S__.web_product_variant_facts (
  variant_id uuid primary key references __S__.products(id) on delete cascade,
  servings text not null default '' check (char_length(servings) <= 60),
  serving_size text not null default '' check (char_length(serving_size) <= 60)
);
alter table __S__.web_product_variant_facts enable row level security;
revoke all on __S__.web_product_variant_facts from public, anon, authenticated;

create or replace view __S__.storefront_product_variant_facts as
  select f.variant_id, f.servings, f.serving_size
  from __S__.web_product_variant_facts f
  where exists (select 1 from __S__.storefront_catalog p where p.variant_id::text = f.variant_id::text);
revoke all on __S__.storefront_product_variant_facts from public, anon, authenticated;
grant select on __S__.storefront_product_variant_facts to anon, authenticated;

create or replace function __S__.web_admin_product_variant_facts(p_variant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if platform.is_owner('__S__') is not true then raise insufficient_privilege using message = 'غير مصرح'; end if;
  return (select jsonb_build_object('servings', f.servings, 'serving_size', f.serving_size)
          from __S__.web_product_variant_facts f where f.variant_id = p_variant_id);
end;
$$;
revoke all on function __S__.web_admin_product_variant_facts(uuid) from public, anon;
grant execute on function __S__.web_admin_product_variant_facts(uuid) to authenticated;

create or replace function __S__.web_admin_product_variant_facts_save(p_variant_id uuid, p_servings text, p_serving_size text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_servings text := btrim(coalesce(p_servings, ''));
  v_size text := btrim(coalesce(p_serving_size, ''));
begin
  if platform.is_owner('__S__') is not true then raise insufficient_privilege using message = 'غير مصرح'; end if;
  if not exists (select 1 from __S__.products p where p.id = p_variant_id) then
    raise exception 'النوع مش موجود في القاعدة';
  end if;
  if char_length(v_servings) > 60 or char_length(v_size) > 60 then
    raise exception 'الحد الأقصى ٦٠ حرف لكل حقل';
  end if;
  if v_servings = '' and v_size = '' then
    delete from __S__.web_product_variant_facts where variant_id = p_variant_id;
  else
    insert into __S__.web_product_variant_facts (variant_id, servings, serving_size)
    values (p_variant_id, v_servings, v_size)
    on conflict (variant_id) do update set servings = excluded.servings, serving_size = excluded.serving_size;
  end if;
  return jsonb_build_object('servings', v_servings, 'serving_size', v_size);
end;
$$;
revoke all on function __S__.web_admin_product_variant_facts_save(uuid, text, text) from public, anon;
grant execute on function __S__.web_admin_product_variant_facts_save(uuid, text, text) to authenticated;

-- التراجع عن حقائق الأنواع (حذف الجدول يمسح القيم المحفوظة؛ خُد نسخة أولاً):
-- drop view if exists __S__.storefront_product_variant_facts;
-- drop function if exists __S__.web_admin_product_variant_facts_save(uuid, text, text);
-- drop function if exists __S__.web_admin_product_variant_facts(uuid);
-- drop table if exists __S__.web_product_variant_facts;
