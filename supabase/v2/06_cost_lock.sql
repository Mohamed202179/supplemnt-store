-- ============================================================
-- 06: قفل أعمدة التكلفة والربح عن الكاشير من السيرفر
-- يتشغّل مرة واحدة (بيعمل دوال في platform). بعدها لكل براند:
--   select platform.lock_costs('bfit');       -- تفعيل القفل
--   select platform.unlock_costs('bfit');     -- رجوع فوري لو حصلت مشكلة
-- الأعمدة المقفولة: products.purchase_price / sales.profit / sale_items.unit_cost
--                   sale_returns.profit_reversed / sale_return_items.unit_cost
-- المالك بيقرأ التكلفة والربح من الـ views: owner_product_costs / owner_sale_costs / owner_return_costs
-- ⚠️ لازم تشغّل provision_store (01) الأول عشان الـ views تتعمل، وتنشر كود الواجهة الجديد قبل التفعيل.
-- ============================================================

create table if not exists platform.cost_locks (
  slug      text primary key references platform.stores(slug) on delete cascade,
  locked_at timestamptz not null default now()
);
revoke all on platform.cost_locks from public, anon, authenticated;

-- بتطبّق القفل فعليًا (لو البراند متفعّل له). 01_provision_store بيناديها بعد كل grants.
create or replace function platform.apply_cost_lock(p_slug text)
returns void
language plpgsql security definer
set search_path = platform, pg_temp
as $$
declare
  r      record;
  v_cols text;
begin
  if not exists (select 1 from platform.cost_locks where slug = p_slug) then
    return;
  end if;

  for r in
    select * from (values
      ('products',          'purchase_price'),
      ('sales',             'profit'),
      ('sale_items',        'unit_cost'),
      ('sale_returns',      'profit_reversed'),
      ('sale_return_items', 'unit_cost')
    ) as t(tbl, hidden)
  loop
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
      from pg_attribute a
     where a.attrelid = format('%I.%I', p_slug, r.tbl)::regclass
       and a.attnum > 0 and not a.attisdropped
       and a.attname <> r.hidden;

    execute format('revoke select on %I.%I from authenticated', p_slug, r.tbl);
    execute format('grant select (%s) on %I.%I to authenticated', v_cols, p_slug, r.tbl);
  end loop;

  perform pg_notify('pgrst', 'reload schema');
end;
$$;

create or replace function platform.lock_costs(p_slug text)
returns void
language plpgsql security definer
set search_path = platform, pg_temp
as $$
begin
  if not exists (select 1 from platform.stores where slug = p_slug) then
    raise exception 'براند غير موجود: %', p_slug;
  end if;
  if to_regclass(format('%I.owner_product_costs', p_slug)) is null then
    raise exception 'شغّل provision_store بالنسخة الجديدة الأول (الـ views مش موجودة)';
  end if;
  insert into platform.cost_locks (slug) values (p_slug) on conflict do nothing;
  perform platform.apply_cost_lock(p_slug);
end;
$$;

-- رجوع فوري: بيرجّع صلاحية القراءة الكاملة للأعضاء (الكود الجديد بيشتغل في الحالتين)
create or replace function platform.unlock_costs(p_slug text)
returns void
language plpgsql security definer
set search_path = platform, pg_temp
as $$
declare
  t text;
begin
  delete from platform.cost_locks where slug = p_slug;
  foreach t in array array['products', 'sales', 'sale_items', 'sale_returns', 'sale_return_items'] loop
    execute format('grant select on %I.%I to authenticated', p_slug, t);
  end loop;
  perform pg_notify('pgrst', 'reload schema');
end;
$$;

revoke all on function platform.apply_cost_lock(text) from public, anon, authenticated;
revoke all on function platform.lock_costs(text)      from public, anon, authenticated;
revoke all on function platform.unlock_costs(text)    from public, anon, authenticated;
