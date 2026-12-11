-- ============================================================
-- 01_provision_store.sql  —  قالب البراند الواحد (Schema مستقل)
-- شغّله بعد 00_platform.sql. بيعمل دالة واحدة:
--
--   select platform.provision_store('bfit', 'B-fit');
--
-- الدالة idempotent: تقدر تشغّلها تاني على نفس البراند في أي وقت
-- (مثلاً بعد تعديل القالب) وهتطبّق آخر نسخة بدون ما تمسح بيانات.
--
-- القواعد اللي بتفرضها قاعدة البيانات نفسها (مش الواجهة):
--   * كل براند Schema مستقل → مفيش تداخل بيانات.
--   * العضو بس (store_members) يقدر يقرأ/يكتب في براندُه.
--   * الفواتير والمخزون والمديونيات بتتعدّل فقط عن طريق الدوال (RPC)
--     اللي بتشتغل في Transaction واحدة وبتقفل الصفوف (لا تضارب ولا بيع زيادة).
--   * الكاشير: بيع + عملاء + تحصيل. الباقي للـ owner.
-- ============================================================

create or replace function platform.provision_store(
  p_slug text, p_name text, p_bucket text default null
) returns void
language plpgsql security definer
set search_path = platform, pg_temp
as $prov$
declare
  v_bucket  text;
  v_tpl     text;
  v_storage text;
  v_is_new  boolean;
begin
  if p_slug !~ '^[a-z][a-z0-9_]{1,30}$'
     or p_slug in ('public','auth','storage','extensions','graphql','graphql_public',
                   'realtime','vault','pgsodium','supabase_functions','net','cron','platform') then
    raise exception 'slug غير صالح: % (حروف إنجليزي صغيرة وأرقام و _ فقط، يبدأ بحرف)', p_slug;
  end if;

  -- براند جديد = الـ schema بتاعه لسه مش موجود (بنستخدمها للتصنيفات الافتراضية بس)
  v_is_new := not exists (select 1 from information_schema.schemata where schema_name = p_slug);

  insert into platform.stores (slug, name, schema_name, bucket)
  values (p_slug, p_name, p_slug, coalesce(p_bucket, 'assets-' || replace(p_slug, '_', '-')))
  on conflict (slug) do update set name = excluded.name;   -- الـ bucket ثابت بعد أول مرة

  select bucket into v_bucket from platform.stores where slug = p_slug;

  v_tpl := $tpl$

  create schema if not exists __S__;
  grant usage on schema __S__ to authenticated;

  create or replace function __S__.set_updated_at()
  returns trigger language plpgsql as $$
  begin new.updated_at = now(); return new; end;
  $$;

  -- ================= TABLES =================
  create table if not exists __S__.categories (
    id         uuid primary key default gen_random_uuid(),
    name       text not null unique,
    image_url  text,
    created_at timestamptz not null default now()
  );

  create table if not exists __S__.product_groups (
    id          uuid primary key default gen_random_uuid(),
    name        text not null,
    category_id uuid references __S__.categories(id) on delete set null,
    brand       text,
    image_url   text,
    created_at  timestamptz not null default now()
  );

  create table if not exists __S__.products (
    id             uuid primary key default gen_random_uuid(),
    name           text not null,
    category_id    uuid references __S__.categories(id) on delete set null,
    group_id       uuid references __S__.product_groups(id) on delete set null,
    brand          text,
    flavor         text,
    size           text,
    barcode        text unique,
    purchase_price numeric(12,2) not null default 0 check (purchase_price >= 0),
    selling_price  numeric(12,2) not null default 0 check (selling_price >= 0),
    current_stock  numeric(12,2) not null default 0 check (current_stock >= 0),
    min_stock      numeric(12,2) not null default 0 check (min_stock >= 0),
    expiry_date    date,
    image_url      text,
    is_active      boolean not null default true,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
  );

  create table if not exists __S__.customers (
    id                  uuid primary key default gen_random_uuid(),
    name                text not null,
    phone               text,
    notes               text,
    current_debt        numeric(12,2) not null default 0,
    total_purchases     numeric(12,2) not null default 0,
    last_transaction_at timestamptz,
    created_at          timestamptz not null default now()
  );

  create table if not exists __S__.suppliers (
    id              uuid primary key default gen_random_uuid(),
    name            text not null,
    phone           text,
    company         text,
    notes           text,
    total_purchases numeric(12,2) not null default 0,
    total_paid      numeric(12,2) not null default 0,
    current_debt    numeric(12,2) not null default 0,
    created_at      timestamptz not null default now()
  );

  create table if not exists __S__.sales (
    id                     uuid primary key default gen_random_uuid(),
    invoice_number         serial,
    customer_id            uuid references __S__.customers(id) on delete set null,
    customer_name_snapshot text,
    subtotal               numeric(12,2) not null default 0,
    discount               numeric(12,2) not null default 0,
    total                  numeric(12,2) not null default 0,
    paid_amount            numeric(12,2) not null default 0,
    remaining_amount       numeric(12,2) not null default 0,
    payment_status         text not null default 'paid' check (payment_status in ('paid','partial','unpaid')),
    status                 text not null default 'completed' check (status in ('completed','cancelled')),
    profit                 numeric(12,2) not null default 0,
    created_at             timestamptz not null default now(),
    cancelled_at           timestamptz
  );

  create table if not exists __S__.sale_items (
    id                    uuid primary key default gen_random_uuid(),
    sale_id               uuid not null references __S__.sales(id) on delete cascade,
    product_id            uuid references __S__.products(id) on delete set null,
    product_name_snapshot text not null,
    quantity              numeric(12,2) not null check (quantity > 0),
    unit_price            numeric(12,2) not null,
    unit_cost             numeric(12,2) not null default 0,
    line_total            numeric(12,2) not null,
    created_at            timestamptz not null default now(),
    -- باندل الموقع: السطر ده مكوّن جوه باندل. الأعمدة دي بتتكتب من web_place_order بس
    -- (sql/24_web_bundles_pos.sql في ريبو الموقع)، والبيع العادي في الكاشير بيسيبها فاضية.
    -- bundle_id من غير foreign key قصدًا: الباندل ممكن يتعدّل أو يتشال بعد كده،
    -- والفاتورة القديمة لازم تفضل زي ما هي (الاسم متسجّل في bundle_name_snapshot).
    bundle_id            uuid,
    bundle_name_snapshot text,
    bundle_qty           numeric(12,2),
    -- نصيب السطر من الفلوس اللي اتدفعت فعلًا في الباندل (بعد خصم الباندل).
    -- unit_price/line_total بيفضلوا سعر القايمة، والخصم بيفضل في sales.discount زي ما هو.
    bundle_paid          numeric(12,2)
  );

  create table if not exists __S__.payments (
    id          uuid primary key default gen_random_uuid(),
    customer_id uuid references __S__.customers(id) on delete cascade,
    supplier_id uuid references __S__.suppliers(id) on delete cascade,
    sale_id     uuid references __S__.sales(id) on delete set null,
    amount      numeric(12,2) not null check (amount > 0),
    note        text,
    created_at  timestamptz not null default now(),
    constraint payments_one_party_check check (
      (customer_id is not null and supplier_id is null)
      or (customer_id is null and supplier_id is not null)
    )
  );

  create table if not exists __S__.stock_movements (
    id             uuid primary key default gen_random_uuid(),
    product_id     uuid not null references __S__.products(id) on delete cascade,
    type           text not null check (type in ('sale','sale_cancellation','manual_adjustment','purchase','purchase_cancellation','sale_return')),
    quantity       numeric(12,2) not null,
    reference      text,
    previous_stock numeric(12,2) not null,
    new_stock      numeric(12,2) not null,
    created_at     timestamptz not null default now()
  );

  create table if not exists __S__.purchases (
    id                     uuid primary key default gen_random_uuid(),
    purchase_number        serial,
    supplier_id            uuid references __S__.suppliers(id) on delete set null,
    supplier_name_snapshot text,
    subtotal               numeric(12,2) not null default 0,
    discount               numeric(12,2) not null default 0,
    total                  numeric(12,2) not null default 0,
    paid_amount            numeric(12,2) not null default 0,
    remaining_amount       numeric(12,2) not null default 0,
    payment_status         text not null default 'paid' check (payment_status in ('paid','partial','unpaid')),
    status                 text not null default 'completed' check (status in ('completed','cancelled')),
    created_at             timestamptz not null default now(),
    cancelled_at           timestamptz
  );

  create table if not exists __S__.purchase_items (
    id                    uuid primary key default gen_random_uuid(),
    purchase_id           uuid not null references __S__.purchases(id) on delete cascade,
    product_id            uuid references __S__.products(id) on delete set null,
    product_name_snapshot text not null,
    quantity              numeric(12,2) not null check (quantity > 0),
    unit_cost             numeric(12,2) not null,
    line_total            numeric(12,2) not null,
    created_at            timestamptz not null default now()
  );

  create table if not exists __S__.expenses (
    id           uuid primary key default gen_random_uuid(),
    title        text not null,
    category     text not null check (category in ('rent','electricity','transportation','salaries','marketing','other')),
    amount       numeric(12,2) not null check (amount > 0),
    expense_date date not null default current_date,
    notes        text,
    created_at   timestamptz not null default now()
  );

  create table if not exists __S__.app_settings (
    id               int primary key default 1 check (id = 1),
    header_image_url text,
    updated_at       timestamptz not null default now()
  );
  insert into __S__.app_settings (id) values (1) on conflict (id) do nothing;

  -- أعمدة ممكن تكون ناقصة في داتابيز قديمة (Daily Dose الحالية)
  alter table __S__.categories add column if not exists image_url  text;
  alter table __S__.products   add column if not exists image_url  text;
  alter table __S__.products   add column if not exists group_id   uuid references __S__.product_groups(id) on delete set null;
  alter table __S__.payments   add column if not exists supplier_id uuid references __S__.suppliers(id) on delete cascade;

  -- طريقة الدفع للبيع (الفواتير القديمة بتفضل null = غير معروف)
  alter table __S__.sales add column if not exists payment_method text;
  do $$
  begin
    if not exists (select 1 from pg_constraint
                   where conname = 'sales_payment_method_check' and conrelid = '__S__.sales'::regclass) then
      alter table __S__.sales add constraint sales_payment_method_check
        check (payment_method is null or payment_method in ('cash', 'instapay', 'wallet'));
    end if;
  end;
  $$;

  -- طريقة الدفع على تحصيل ديون العملاء (الدفعات القديمة بتفضل null = غير معروف)
  alter table __S__.payments add column if not exists payment_method text;
  -- المتبقي من المديونية بعد الدفعة دي (للإيصال). الدفعات القديمة null.
  alter table __S__.payments add column if not exists balance_after numeric(12,2);
  -- إلغاء الدفعة: بتفضل في السجل بحالة cancelled (مش بتتمسح)
  alter table __S__.payments add column if not exists status text not null default 'active';
  alter table __S__.payments add column if not exists cancelled_at timestamptz;
  alter table __S__.payments add column if not exists cancelled_by uuid;
  do $$
  begin
    if not exists (select 1 from pg_constraint
                   where conname = 'payments_status_check' and conrelid = '__S__.payments'::regclass) then
      alter table __S__.payments add constraint payments_status_check check (status in ('active', 'cancelled'));
    end if;
  end;
  $$;

  -- تسجيل مين عمل كل عملية (auth.uid() وقت التنفيذ). العمليات القديمة بتفضل null = غير معروف.
  do $$
  declare t text;
  begin
    foreach t in array array['sales', 'purchases', 'payments', 'sale_returns', 'expenses', 'stock_movements'] loop
      execute format('alter table __S__.%I add column if not exists created_by uuid', t);
      execute format('alter table __S__.%I alter column created_by set default auth.uid()', t);
    end loop;
  end;
  $$;
  alter table __S__.sales     add column if not exists cancelled_by uuid;
  alter table __S__.purchases add column if not exists cancelled_by uuid;
  do $$
  begin
    if not exists (select 1 from pg_constraint
                   where conname = 'payments_payment_method_check' and conrelid = '__S__.payments'::regclass) then
      alter table __S__.payments add constraint payments_payment_method_check
        check (payment_method is null or payment_method in ('cash', 'instapay', 'wallet'));
    end if;
  end;
  $$;

  -- ================= المرتجعات (مرتجع جزئي من فاتورة بيع) =================
  create table if not exists __S__.sale_returns (
    id              uuid primary key default gen_random_uuid(),
    return_number   serial,
    sale_id         uuid not null references __S__.sales(id) on delete cascade,
    customer_id     uuid references __S__.customers(id) on delete set null,
    items_value     numeric(12,2) not null default 0,  -- قيمة الأصناف المرتجعة بسعر البيع
    discount_share  numeric(12,2) not null default 0,  -- نصيبها من خصم الفاتورة
    net_value       numeric(12,2) not null default 0,  -- الصافي = القيمة - نصيب الخصم
    debt_reduction  numeric(12,2) not null default 0,  -- اتخصم من المتبقي/دين العميل
    refund_amount   numeric(12,2) not null default 0,  -- اتردّ للعميل (فلوس)
    profit_reversed numeric(12,2) not null default 0,  -- الربح اللي اتلغى بسبب المرتجع
    refund_method   text check (refund_method is null or refund_method in ('cash','instapay','wallet')),
    note            text,
    created_at      timestamptz not null default now()
  );

  create table if not exists __S__.sale_return_items (
    id                    uuid primary key default gen_random_uuid(),
    return_id             uuid not null references __S__.sale_returns(id) on delete cascade,
    sale_item_id          uuid references __S__.sale_items(id) on delete set null,
    product_id            uuid references __S__.products(id) on delete set null,
    product_name_snapshot text not null,
    quantity              numeric(12,2) not null check (quantity > 0),
    unit_price            numeric(12,2) not null,
    unit_cost             numeric(12,2) not null default 0,
    line_total            numeric(12,2) not null,
    created_at            timestamptz not null default now()
  );

  create index if not exists idx_sale_returns_sale    on __S__.sale_returns(sale_id);
  create index if not exists idx_sale_returns_created on __S__.sale_returns(created_at);
  create index if not exists idx_sri_return           on __S__.sale_return_items(return_id);
  create index if not exists idx_sri_sale_item        on __S__.sale_return_items(sale_item_id);

  -- نضيف نوع حركة المخزون الجديد (لو الجدول موجود من قبل)
  alter table __S__.stock_movements drop constraint if exists stock_movements_type_check;
  alter table __S__.stock_movements add constraint stock_movements_type_check
    check (type in ('sale','sale_cancellation','manual_adjustment','purchase','purchase_cancellation','sale_return'));

  -- أعمدة الباندل (اتضافت بعد أول نسخة من القالب، فالبراندات القديمة بتاخدها هنا)
  alter table __S__.sale_items add column if not exists bundle_id            uuid;
  alter table __S__.sale_items add column if not exists bundle_name_snapshot text;
  alter table __S__.sale_items add column if not exists bundle_qty           numeric(12,2);
  alter table __S__.sale_items add column if not exists bundle_paid          numeric(12,2);

  -- ================= INDEXES / TRIGGERS =================
  create index if not exists idx_products_name     on __S__.products using gin (to_tsvector('simple', name));
  create index if not exists idx_products_category on __S__.products(category_id);
  create index if not exists idx_products_group    on __S__.products(group_id);
  create index if not exists idx_products_active   on __S__.products(is_active);
  create index if not exists idx_customers_phone   on __S__.customers(phone);
  create index if not exists idx_suppliers_phone   on __S__.suppliers(phone);
  create index if not exists idx_sales_status      on __S__.sales(status);
  create index if not exists idx_sales_created     on __S__.sales(created_at);
  create index if not exists idx_sales_customer    on __S__.sales(customer_id);
  create index if not exists idx_sale_items_sale   on __S__.sale_items(sale_id);
  create index if not exists idx_sale_items_prod   on __S__.sale_items(product_id);
  create index if not exists idx_sale_items_bundle on __S__.sale_items(bundle_id);
  create index if not exists idx_payments_customer on __S__.payments(customer_id);
  create index if not exists idx_payments_supplier on __S__.payments(supplier_id);
  create index if not exists idx_stock_mov_product on __S__.stock_movements(product_id);
  create index if not exists idx_purchases_status  on __S__.purchases(status);
  create index if not exists idx_purchases_created on __S__.purchases(created_at);
  create index if not exists idx_purchases_supplier on __S__.purchases(supplier_id);
  create index if not exists idx_pitems_purchase   on __S__.purchase_items(purchase_id);
  create index if not exists idx_pitems_product    on __S__.purchase_items(product_id);
  create index if not exists idx_expenses_date     on __S__.expenses(expense_date);
  create index if not exists idx_expenses_category on __S__.expenses(category);

  drop trigger if exists trg_products_updated_at on __S__.products;
  create trigger trg_products_updated_at
    before update on __S__.products
    for each row execute function __S__.set_updated_at();

  -- ================= RLS =================
  alter table __S__.categories      enable row level security;
  alter table __S__.product_groups  enable row level security;
  alter table __S__.products        enable row level security;
  alter table __S__.customers       enable row level security;
  alter table __S__.suppliers       enable row level security;
  alter table __S__.sales           enable row level security;
  alter table __S__.sale_items      enable row level security;
  alter table __S__.payments        enable row level security;
  alter table __S__.stock_movements enable row level security;
  alter table __S__.purchases       enable row level security;
  alter table __S__.purchase_items  enable row level security;
  alter table __S__.expenses        enable row level security;
  alter table __S__.app_settings    enable row level security;
  alter table __S__.sale_returns      enable row level security;
  alter table __S__.sale_return_items enable row level security;

  -- نمسح أي سياسات قديمة (بما فيها "authenticated full access") ونعيد بناءها
  do $$
  declare r record;
  begin
    for r in select policyname, tablename from pg_policies where schemaname = '__S__' loop
      execute format('drop policy %I on __S__.%I', r.policyname, r.tablename);
    end loop;
  end;
  $$;

  -- الكتالوج: الكل يقرأ، الـ owner فقط يعدّل
  create policy member_read on __S__.categories     for select to authenticated using (platform.is_member('__SLUG__'));
  create policy owner_write on __S__.categories     for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));
  create policy member_read on __S__.product_groups for select to authenticated using (platform.is_member('__SLUG__'));
  create policy owner_write on __S__.product_groups for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));
  create policy member_read on __S__.products       for select to authenticated using (platform.is_member('__SLUG__'));
  create policy owner_write on __S__.products       for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));
  create policy member_read on __S__.app_settings   for select to authenticated using (platform.is_member('__SLUG__'));
  create policy owner_write on __S__.app_settings   for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));

  -- العملاء: الكاشير يضيف ويعدّل البيانات الأساسية (الأرصدة عبر الدوال فقط)
  create policy member_read   on __S__.customers for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_insert on __S__.customers for insert to authenticated
    with check (platform.is_member('__SLUG__') and current_debt = 0 and total_purchases = 0 and last_transaction_at is null);
  create policy member_update on __S__.customers for update to authenticated
    using (platform.is_member('__SLUG__')) with check (platform.is_member('__SLUG__'));
  create policy owner_delete  on __S__.customers for delete to authenticated using (platform.is_owner('__SLUG__'));

  -- الحركات المالية: قراءة للأعضاء، والكتابة عبر الدوال فقط (مفيش سياسة كتابة)
  create policy member_read on __S__.sales           for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_read on __S__.sale_items      for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_read on __S__.payments        for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_read on __S__.stock_movements for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_read on __S__.sale_returns      for select to authenticated using (platform.is_member('__SLUG__'));
  create policy member_read on __S__.sale_return_items for select to authenticated using (platform.is_member('__SLUG__'));

  -- الموردين والمشتريات والمصروفات: owner فقط
  create policy owner_all on __S__.suppliers       for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));
  create policy owner_all on __S__.expenses        for all    to authenticated using (platform.is_owner('__SLUG__')) with check (platform.is_owner('__SLUG__'));
  create policy owner_read on __S__.purchases      for select to authenticated using (platform.is_owner('__SLUG__'));
  create policy owner_read on __S__.purchase_items for select to authenticated using (platform.is_owner('__SLUG__'));

  -- ================= إقفال اليوم (مالك فقط) =================
  -- كل إقفال = لقطة ثابتة للأرقام وقت الإقفال (lines): لكل طريقة دفع (cash / instapay / wallet)
  -- رصيد أول المدة + الحركات + المتوقع + المعدود + الفرق. القراءة للمالك، والكتابة عبر save_day_closing فقط.
  create table if not exists __S__.day_closings (
    id           uuid primary key default gen_random_uuid(),
    closing_date date not null unique,
    lines        jsonb not null,
    note         text,
    created_by   uuid,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now()
  );
  alter table __S__.day_closings enable row level security;
  create policy owner_read on __S__.day_closings for select to authenticated using (platform.is_owner('__SLUG__'));

  -- ================= مديونية يدوية على عميل (من غير فاتورة بيع) =================
  -- بتتسجّل هنا (للكشف والتتبع) وبتزوّد customers.current_debt. القراءة لأعضاء المتجر، والكتابة عبر RPC للمالك فقط.
  create table if not exists __S__.customer_debts (
    id           uuid primary key default gen_random_uuid(),
    customer_id  uuid not null references __S__.customers(id) on delete cascade,
    amount       numeric(12,2) not null check (amount > 0),
    note         text,
    status       text not null default 'active' check (status in ('active', 'cancelled')),
    occurred_at  timestamptz not null default now(),
    created_by   uuid default auth.uid(),
    created_at   timestamptz not null default now(),
    cancelled_at timestamptz,
    cancelled_by uuid
  );
  create index if not exists idx_customer_debts_customer on __S__.customer_debts(customer_id);
  alter table __S__.customer_debts enable row level security;
  create policy member_read on __S__.customer_debts for select to authenticated using (platform.is_member('__SLUG__'));

  -- ================= أعمدة التكلفة والربح (للمالك فقط) =================
  -- التكلفة والربح بيتقروا من الـ views دي بس. الـ view بتشتغل بصلاحية صاحبها (مش الكاشير)
  -- وبترجّع صفوف للمالك بس (platform.is_owner)، فالكاشير بيشوف صفر صفوف.
  -- لما يتفعّل platform.lock_costs: الأعمدة الأصلية نفسها بتتقفل عن الأعضاء (06_cost_lock.sql).
  create or replace view __S__.owner_product_costs as
    select id as product_id, purchase_price
      from __S__.products
     where platform.is_owner('__SLUG__');

  create or replace view __S__.owner_sale_costs as
    select id as sale_id, profit, status, created_at
      from __S__.sales
     where platform.is_owner('__SLUG__');

  create or replace view __S__.owner_return_costs as
    select r.id as return_id, r.sale_id, r.profit_reversed, r.created_at, s.status as sale_status
      from __S__.sale_returns r
      join __S__.sales s on s.id = r.sale_id
     where platform.is_owner('__SLUG__');

  -- ================= GRANTS =================
  revoke all on all tables    in schema __S__ from public, anon, authenticated;
  revoke all on all sequences in schema __S__ from public, anon, authenticated;

  grant select on all tables in schema __S__ to authenticated;
  grant usage, select on all sequences in schema __S__ to authenticated;

  grant insert, update, delete on __S__.categories, __S__.product_groups, __S__.products, __S__.expenses to authenticated;
  grant update on __S__.app_settings to authenticated;
  grant insert, delete on __S__.customers to authenticated;
  grant update (name, phone, notes) on __S__.customers to authenticated;
  grant insert, delete on __S__.suppliers to authenticated;
  grant update (name, phone, company, notes) on __S__.suppliers to authenticated;

  -- لو قفل التكلفة متفعّل للبراند ده (06_cost_lock.sql) بنرجّعه بعد الـ grants اللي فوق
  do $$
  begin
    if to_regprocedure('platform.apply_cost_lock(text)') is not null then
      perform platform.apply_cost_lock('__SLUG__');
    end if;
  end;
  $$;

  -- ================= RPC: العمليات المالية =================

  -- ---- بيع جديد ----
  -- p_items: [{"product_id": "...", "quantity": 2}, ...]
  -- الأسعار والتكلفة بتتاخد من قاعدة البيانات (مش من الواجهة).
  -- p_paid = null → مدفوع بالكامل. لو أكبر من الإجمالي بيتقصّ للإجمالي (الباقي للعميل).
  -- نمسح النسخة القديمة (بدون طريقة الدفع) علشان ما يحصلش تعارض بين نسختين من الدالة
  drop function if exists __S__.create_sale(uuid, text, jsonb, numeric, numeric, timestamptz);

  create or replace function __S__.create_sale(
    p_customer_id    uuid,
    p_walk_in_name   text,
    p_items          jsonb,
    p_discount       numeric     default 0,
    p_paid           numeric     default null,
    p_created_at     timestamptz default null,
    p_payment_method text        default 'cash'
  ) returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_ts        timestamptz := coalesce(p_created_at, now());
    v_discount  numeric := coalesce(p_discount, 0);
    v_agg       record;
    v_prod      record;
    v_lines     jsonb := '[]'::jsonb;
    v_line      jsonb;
    v_subtotal  numeric := 0;
    v_gross     numeric := 0;
    v_total     numeric;
    v_paid      numeric;
    v_remaining numeric;
    v_status    text;
    v_sale_id   uuid;
    v_invoice   int;
    v_name      text;
    v_new_stock numeric;
  begin
    if not platform.is_member('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'أضف منتجًا واحدًا على الأقل';
    end if;
    if v_ts > now() + interval '1 minute' then raise exception 'لا يمكن اختيار تاريخ في المستقبل'; end if;
    if v_discount < 0 then raise exception 'الخصم لا يمكن أن يكون سالبًا'; end if;
    if p_paid is not null and p_paid < 0 then raise exception 'المبلغ المدفوع لا يمكن أن يكون سالبًا'; end if;
    if p_payment_method is not null and p_payment_method not in ('cash', 'instapay', 'wallet') then
      raise exception 'طريقة دفع غير صحيحة';
    end if;

    -- دمج الأصناف المتكررة + قفل الصفوف بترتيب ثابت (يمنع التعارض بين جهازين)
    for v_agg in
      select (e->>'product_id')::uuid as product_id, sum((e->>'quantity')::numeric) as qty
      from jsonb_array_elements(p_items) e
      group by 1
      order by 1
    loop
      if v_agg.qty is null or v_agg.qty <= 0 then raise exception 'كمية غير صحيحة'; end if;

      select p.id, p.name, p.flavor, p.size, p.selling_price, p.purchase_price,
             p.current_stock, p.is_active, g.name as group_name
        into v_prod
        from products p
        left join product_groups g on g.id = p.group_id
       where p.id = v_agg.product_id
       for update of p;

      if not found then raise exception 'منتج غير موجود'; end if;
      if not v_prod.is_active then raise exception 'المنتج "%" غير نشط', v_prod.name; end if;

      v_name := case
        when v_prod.group_name is null then v_prod.name
        else v_prod.group_name || coalesce(
               ' — ' || nullif(concat_ws(' ', nullif(v_prod.flavor, ''), nullif(v_prod.size, '')), ''), '')
      end;

      if v_agg.qty > v_prod.current_stock then
        raise exception 'الكمية المطلوبة من "%" غير متوفرة في المخزون (المتاح %)', v_name, v_prod.current_stock;
      end if;

      v_subtotal := v_subtotal + v_prod.selling_price * v_agg.qty;
      v_gross    := v_gross + (v_prod.selling_price - v_prod.purchase_price) * v_agg.qty;
      v_lines := v_lines || jsonb_build_object(
        'product_id', v_prod.id, 'name', v_name, 'qty', v_agg.qty,
        'price', v_prod.selling_price, 'cost', v_prod.purchase_price,
        'prev', v_prod.current_stock);
    end loop;

    if v_discount > v_subtotal then raise exception 'الخصم أكبر من إجمالي الفاتورة'; end if;
    v_total     := v_subtotal - v_discount;
    v_paid      := least(coalesce(p_paid, v_total), v_total);
    v_remaining := v_total - v_paid;
    v_status    := case when v_remaining <= 0 then 'paid' when v_paid <= 0 then 'unpaid' else 'partial' end;

    if p_customer_id is not null then
      perform 1 from customers where id = p_customer_id for update;
      if not found then raise exception 'العميل غير موجود'; end if;
    end if;
    -- البيع الآجل لعميل نقدي (بدون عميل مسجل) مسموح: المتبقي بيتسجل على الفاتورة نفسها بس.

    insert into sales (customer_id, customer_name_snapshot, subtotal, discount, total,
                       paid_amount, remaining_amount, payment_status, profit, created_at, payment_method)
    values (p_customer_id,
            case when p_customer_id is null then coalesce(nullif(trim(p_walk_in_name), ''), 'عميل نقدي') end,
            v_subtotal, v_discount, v_total, v_paid, v_remaining, v_status,
            v_gross - v_discount, v_ts, case when v_paid > 0 then p_payment_method end)
    returning id, invoice_number into v_sale_id, v_invoice;

    for v_line in select * from jsonb_array_elements(v_lines) loop
      insert into sale_items (sale_id, product_id, product_name_snapshot, quantity, unit_price, unit_cost, line_total)
      values (v_sale_id, (v_line->>'product_id')::uuid, v_line->>'name', (v_line->>'qty')::numeric,
              (v_line->>'price')::numeric, (v_line->>'cost')::numeric,
              (v_line->>'price')::numeric * (v_line->>'qty')::numeric);

      update products set current_stock = current_stock - (v_line->>'qty')::numeric
       where id = (v_line->>'product_id')::uuid
       returning current_stock into v_new_stock;

      insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock, created_at)
      values ((v_line->>'product_id')::uuid, 'sale', -(v_line->>'qty')::numeric,
              'فاتورة رقم ' || v_invoice, (v_line->>'prev')::numeric, v_new_stock, v_ts);
    end loop;

    if p_customer_id is not null then
      update customers
         set current_debt = current_debt + v_remaining,
             total_purchases = total_purchases + v_total,
             last_transaction_at = now()
       where id = p_customer_id;
    end if;

    return v_sale_id;
  end;
  $$;

  -- ---- إلغاء بيع (owner) ----
  create or replace function __S__.cancel_sale(p_sale_id uuid)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_sale     record;
    v_item     record;
    v_new      numeric;
    v_ret_qty  numeric;
    v_restore  numeric;
    v_ret_net  numeric;
    v_ret_debt numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;

    select * into v_sale from sales where id = p_sale_id for update;
    if not found then raise exception 'الفاتورة غير موجودة'; end if;
    if v_sale.status = 'cancelled' then raise exception 'الفاتورة ملغاة بالفعل'; end if;

    -- لو الفاتورة عليها مرتجعات: بنرجّع للمخزون وللحسابات الباقي بس (المرتجع اتحسب قبل كده)
    select coalesce(sum(net_value), 0), coalesce(sum(debt_reduction), 0)
      into v_ret_net, v_ret_debt
      from sale_returns where sale_id = p_sale_id;

    for v_item in
      select id, product_id, quantity from sale_items
       where sale_id = p_sale_id and product_id is not null
       order by product_id
    loop
      select coalesce(sum(quantity), 0) into v_ret_qty from sale_return_items where sale_item_id = v_item.id;
      v_restore := v_item.quantity - v_ret_qty;
      if v_restore > 0 then
        update products set current_stock = current_stock + v_restore
         where id = v_item.product_id
         returning current_stock into v_new;
        if found then
          insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock)
          values (v_item.product_id, 'sale_cancellation', v_restore,
                  'إلغاء فاتورة رقم ' || v_sale.invoice_number, v_new - v_restore, v_new);
        end if;
      end if;
    end loop;

    update sales set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_sale_id;

    if v_sale.customer_id is not null then
      update customers
         set current_debt = greatest(0, current_debt - greatest(0, v_sale.remaining_amount - v_ret_debt)),
             total_purchases = greatest(0, total_purchases - greatest(0, v_sale.total - v_ret_net))
       where id = v_sale.customer_id;
    end if;
  end;
  $$;

  -- ---- مرتجع جزئي من فاتورة بيع (owner) ----
  -- p_items: [{"sale_item_id": "...", "quantity": 1}, ...]
  -- القواعد: الصافي = قيمة الأصناف - نصيبها من خصم الفاتورة. بيتخصم الأول من المتبقي (دين) على الفاتورة،
  -- والباقي بيتردّ للعميل. المخزون بيرجع، والربح بيقل، ودين العميل وإجمالي مشترياته بيتعدلوا.
  create or replace function __S__.create_sale_return(
    p_sale_id       uuid,
    p_items         jsonb,
    p_note          text default null,
    p_refund_method text default 'cash'
  ) returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_sale      record;
    v_agg       record;
    v_item      record;
    v_returned  numeric;
    v_lines     jsonb := '[]'::jsonb;
    v_line      jsonb;
    v_items_val numeric := 0;
    v_cost_val  numeric := 0;
    v_disc      numeric := 0;
    v_net       numeric;
    v_prev_net  numeric;
    v_prev_debt numeric;
    v_open      numeric;
    v_debt_red  numeric;
    v_refund    numeric;
    v_profit    numeric;
    v_ret_id    uuid;
    v_new_stock numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'اختر صنفًا واحدًا على الأقل للمرتجع';
    end if;
    if p_refund_method is not null and p_refund_method not in ('cash', 'instapay', 'wallet') then
      raise exception 'طريقة رد غير صحيحة';
    end if;

    select * into v_sale from sales where id = p_sale_id for update;
    if not found then raise exception 'الفاتورة غير موجودة'; end if;
    if v_sale.status = 'cancelled' then raise exception 'لا يمكن عمل مرتجع على فاتورة ملغاة'; end if;

    -- دمج الأصناف المتكررة + قفل بنود الفاتورة بترتيب ثابت
    for v_agg in
      select (e->>'sale_item_id')::uuid as sale_item_id, sum((e->>'quantity')::numeric) as qty
      from jsonb_array_elements(p_items) e
      group by 1
      order by 1
    loop
      if v_agg.qty is null or v_agg.qty <= 0 then raise exception 'كمية غير صحيحة'; end if;

      select * into v_item from sale_items where id = v_agg.sale_item_id and sale_id = p_sale_id for update;
      if not found then raise exception 'الصنف ده مش من الفاتورة دي'; end if;

      select coalesce(sum(quantity), 0) into v_returned from sale_return_items where sale_item_id = v_item.id;
      if v_agg.qty > v_item.quantity - v_returned then
        raise exception 'الكمية المرتجعة من "%" أكبر من المتاح للإرجاع (%)',
          v_item.product_name_snapshot, v_item.quantity - v_returned;
      end if;

      v_items_val := v_items_val + v_item.unit_price * v_agg.qty;
      v_cost_val  := v_cost_val  + v_item.unit_cost  * v_agg.qty;
      v_lines := v_lines || jsonb_build_object(
        'sale_item_id', v_item.id, 'product_id', v_item.product_id, 'name', v_item.product_name_snapshot,
        'qty', v_agg.qty, 'price', v_item.unit_price, 'cost', v_item.unit_cost);
    end loop;

    select coalesce(sum(net_value), 0), coalesce(sum(debt_reduction), 0)
      into v_prev_net, v_prev_debt
      from sale_returns where sale_id = p_sale_id;

    if v_sale.subtotal > 0 then
      v_disc := round(v_sale.discount * v_items_val / v_sale.subtotal, 2);
    end if;
    v_net      := greatest(0, least(v_items_val - v_disc, v_sale.total - v_prev_net));
    v_open     := greatest(0, v_sale.remaining_amount - v_prev_debt);
    v_debt_red := least(v_net, v_open);
    v_refund   := v_net - v_debt_red;
    v_profit   := (v_items_val - v_cost_val) - v_disc;

    insert into sale_returns (sale_id, customer_id, items_value, discount_share, net_value,
                              debt_reduction, refund_amount, profit_reversed, refund_method, note)
    values (p_sale_id, v_sale.customer_id, v_items_val, v_disc, v_net, v_debt_red, v_refund, v_profit,
            case when v_refund > 0 then coalesce(p_refund_method, 'cash') end,
            nullif(trim(p_note), ''))
    returning id into v_ret_id;

    -- قفل المنتجات بترتيب ثابت (نفس ترتيب البيع) علشان ما يحصلش تعارض
    perform 1 from products
     where id in (select (l->>'product_id')::uuid from jsonb_array_elements(v_lines) l where l->>'product_id' is not null)
     order by id for update;

    for v_line in select * from jsonb_array_elements(v_lines) loop
      insert into sale_return_items (return_id, sale_item_id, product_id, product_name_snapshot,
                                     quantity, unit_price, unit_cost, line_total)
      values (v_ret_id, (v_line->>'sale_item_id')::uuid, (v_line->>'product_id')::uuid, v_line->>'name',
              (v_line->>'qty')::numeric, (v_line->>'price')::numeric, (v_line->>'cost')::numeric,
              (v_line->>'price')::numeric * (v_line->>'qty')::numeric);

      if (v_line->>'product_id') is not null then
        update products set current_stock = current_stock + (v_line->>'qty')::numeric
         where id = (v_line->>'product_id')::uuid
         returning current_stock into v_new_stock;
        if found then
          insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock)
          values ((v_line->>'product_id')::uuid, 'sale_return', (v_line->>'qty')::numeric,
                  'مرتجع فاتورة رقم ' || v_sale.invoice_number,
                  v_new_stock - (v_line->>'qty')::numeric, v_new_stock);
        end if;
      end if;
    end loop;

    if v_sale.customer_id is not null then
      update customers
         set current_debt = greatest(0, current_debt - v_debt_red),
             total_purchases = greatest(0, total_purchases - v_net),
             last_transaction_at = now()
       where id = v_sale.customer_id;
    end if;

    return v_ret_id;
  end;
  $$;

  -- ---- شراء جديد (owner) ----
  -- p_items: [{"product_id": "...", "quantity": 5, "unit_cost": 120}, ...]
  create or replace function __S__.create_purchase(
    p_supplier_id uuid,
    p_items       jsonb,
    p_discount    numeric default 0,
    p_paid        numeric default null
  ) returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_discount  numeric := coalesce(p_discount, 0);
    v_el        jsonb;
    v_prod      record;
    v_qty       numeric;
    v_cost      numeric;
    v_subtotal  numeric := 0;
    v_total     numeric;
    v_paid      numeric;
    v_remaining numeric;
    v_status    text;
    v_pid       uuid;
    v_pnum      int;
    v_new       numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'أضف منتجًا واحدًا على الأقل';
    end if;
    if v_discount < 0 then raise exception 'الخصم لا يمكن أن يكون سالبًا'; end if;
    if p_paid is not null and p_paid < 0 then raise exception 'المبلغ المدفوع لا يمكن أن يكون سالبًا'; end if;

    -- قفل كل المنتجات بترتيب ثابت
    perform 1 from products
     where id in (select (e->>'product_id')::uuid from jsonb_array_elements(p_items) e)
     order by id for update;

    for v_el in select * from jsonb_array_elements(p_items) loop
      v_qty  := (v_el->>'quantity')::numeric;
      v_cost := (v_el->>'unit_cost')::numeric;
      if v_qty is null or v_qty <= 0 then raise exception 'كمية غير صحيحة'; end if;
      if v_cost is null or v_cost < 0 then raise exception 'تكلفة غير صحيحة'; end if;
      perform 1 from products where id = (v_el->>'product_id')::uuid;
      if not found then raise exception 'منتج غير موجود'; end if;
      v_subtotal := v_subtotal + v_qty * v_cost;
    end loop;

    if v_discount > v_subtotal then raise exception 'الخصم أكبر من إجمالي الفاتورة'; end if;
    v_total     := v_subtotal - v_discount;
    v_paid      := least(coalesce(p_paid, v_total), v_total);
    v_remaining := v_total - v_paid;
    v_status    := case when v_remaining <= 0 then 'paid' when v_paid <= 0 then 'unpaid' else 'partial' end;

    if p_supplier_id is not null then
      perform 1 from suppliers where id = p_supplier_id for update;
      if not found then raise exception 'المورد غير موجود'; end if;
    end if;
    -- الشراء الآجل بدون مورد مسجل مسموح: المتبقي بيتسجل على الفاتورة نفسها بس.

    insert into purchases (supplier_id, supplier_name_snapshot, subtotal, discount, total,
                           paid_amount, remaining_amount, payment_status)
    values (p_supplier_id, case when p_supplier_id is null then 'بدون مورد محدد' end,
            v_subtotal, v_discount, v_total, v_paid, v_remaining, v_status)
    returning id, purchase_number into v_pid, v_pnum;

    for v_el in select * from jsonb_array_elements(p_items) loop
      v_qty  := (v_el->>'quantity')::numeric;
      v_cost := (v_el->>'unit_cost')::numeric;

      select id, name, current_stock into v_prod from products where id = (v_el->>'product_id')::uuid;

      insert into purchase_items (purchase_id, product_id, product_name_snapshot, quantity, unit_cost, line_total)
      values (v_pid, v_prod.id, v_prod.name, v_qty, v_cost, v_qty * v_cost);

      update products set current_stock = current_stock + v_qty, purchase_price = v_cost
       where id = v_prod.id returning current_stock into v_new;

      insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock)
      values (v_prod.id, 'purchase', v_qty, 'فاتورة شراء رقم ' || v_pnum, v_new - v_qty, v_new);
    end loop;

    if p_supplier_id is not null then
      update suppliers
         set current_debt = current_debt + v_remaining,
             total_purchases = total_purchases + v_total,
             total_paid = total_paid + v_paid
       where id = p_supplier_id;
    end if;

    return v_pid;
  end;
  $$;

  -- ---- إلغاء شراء (owner) — يتمنع لو جزء من الكمية اتباع ----
  create or replace function __S__.cancel_purchase(p_purchase_id uuid)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_pur  record;
    v_item record;
    v_prod record;
    v_new  numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;

    select * into v_pur from purchases where id = p_purchase_id for update;
    if not found then raise exception 'فاتورة الشراء غير موجودة'; end if;
    if v_pur.status = 'cancelled' then raise exception 'فاتورة الشراء ملغاة بالفعل'; end if;

    perform 1 from products
     where id in (select product_id from purchase_items where purchase_id = p_purchase_id and product_id is not null)
     order by id for update;

    for v_item in
      select product_id, quantity from purchase_items
       where purchase_id = p_purchase_id and product_id is not null
    loop
      select name, current_stock into v_prod from products where id = v_item.product_id;
      if found and v_prod.current_stock - v_item.quantity < 0 then
        raise exception 'لا يمكن إلغاء الشراء: جزء من كمية "%" تم بيعه بالفعل ولا يمكن خصمها من المخزون.', v_prod.name;
      end if;
    end loop;

    for v_item in
      select product_id, quantity from purchase_items
       where purchase_id = p_purchase_id and product_id is not null
    loop
      update products set current_stock = current_stock - v_item.quantity
       where id = v_item.product_id returning current_stock into v_new;
      if found then
        insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock)
        values (v_item.product_id, 'purchase_cancellation', -v_item.quantity,
                'إلغاء فاتورة شراء رقم ' || v_pur.purchase_number, v_new + v_item.quantity, v_new);
      end if;
    end loop;

    update purchases set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_purchase_id;

    if v_pur.supplier_id is not null then
      update suppliers
         set total_purchases = greatest(0, total_purchases - v_pur.total),
             total_paid      = greatest(0, total_paid - v_pur.paid_amount),
             current_debt    = greatest(0, current_debt - v_pur.remaining_amount)
       where id = v_pur.supplier_id;
    end if;
  end;
  $$;

  -- ---- تعديل مخزون يدوي (owner) ----
  create or replace function __S__.adjust_stock(p_product_id uuid, p_target numeric, p_reason text default null)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_prev numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_target is null or p_target < 0 then raise exception 'أدخل كمية صحيحة (لا يمكن أن تكون سالبة)'; end if;

    select current_stock into v_prev from products where id = p_product_id for update;
    if not found then raise exception 'المنتج غير موجود'; end if;
    if p_target = v_prev then raise exception 'الكمية الجديدة مطابقة للكمية الحالية'; end if;

    update products set current_stock = p_target where id = p_product_id;
    insert into stock_movements (product_id, type, quantity, reference, previous_stock, new_stock)
    values (p_product_id, 'manual_adjustment', p_target - v_prev,
            coalesce(nullif(trim(p_reason), ''), 'تعديل يدوي للمخزون'), v_prev, p_target);
  end;
  $$;

  -- ---- تحصيل من عميل (أي عضو) ----
  drop function if exists __S__.record_customer_payment(uuid, numeric, text);
  drop function if exists __S__.record_customer_payment(uuid, numeric, text, text);
  create or replace function __S__.record_customer_payment(
    p_customer_id uuid, p_amount numeric, p_note text default null, p_method text default null)
  returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_debt numeric;
    v_id   uuid;
  begin
    if not platform.is_member('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'أدخل مبلغًا صحيحًا'; end if;
    if p_method is not null and p_method not in ('cash', 'instapay', 'wallet') then
      raise exception 'طريقة دفع غير صحيحة';
    end if;

    select current_debt into v_debt from customers where id = p_customer_id for update;
    if not found then raise exception 'العميل غير موجود'; end if;
    if p_amount > v_debt then raise exception 'المبلغ أكبر من المديونية الحالية (%)', v_debt; end if;

    insert into payments (customer_id, amount, note, payment_method, balance_after)
    values (p_customer_id, p_amount, p_note, p_method, v_debt - p_amount)
    returning id into v_id;
    update customers set current_debt = current_debt - p_amount, last_transaction_at = now()
     where id = p_customer_id;
    return v_id;
  end;
  $$;

  -- ---- سداد لمورد (owner) ----
  drop function if exists __S__.record_supplier_payment(uuid, numeric, text);
  drop function if exists __S__.record_supplier_payment(uuid, numeric, text, text);
  create or replace function __S__.record_supplier_payment(
    p_supplier_id uuid, p_amount numeric, p_note text default null, p_method text default null)
  returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_debt numeric;
    v_id   uuid;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'أدخل مبلغًا صحيحًا'; end if;
    if p_method is not null and p_method not in ('cash', 'instapay', 'wallet') then
      raise exception 'طريقة دفع غير صحيحة';
    end if;

    select current_debt into v_debt from suppliers where id = p_supplier_id for update;
    if not found then raise exception 'المورد غير موجود'; end if;
    if p_amount > v_debt then raise exception 'المبلغ أكبر من المديونية الحالية (%)', v_debt; end if;

    insert into payments (supplier_id, amount, note, payment_method, balance_after)
    values (p_supplier_id, p_amount, p_note, p_method, v_debt - p_amount)
    returning id into v_id;
    update suppliers set current_debt = current_debt - p_amount, total_paid = total_paid + p_amount
     where id = p_supplier_id;
    return v_id;
  end;
  $$;

  -- ---- إلغاء دفعة (owner): بترجّع المبلغ على مديونية العميل / المورد وبتعلّم الدفعة cancelled ----
  create or replace function __S__.cancel_payment(p_payment_id uuid)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_pay record;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;

    select * into v_pay from payments where id = p_payment_id for update;
    if not found then raise exception 'الدفعة غير موجودة'; end if;
    if v_pay.status = 'cancelled' then raise exception 'الدفعة ملغاة بالفعل'; end if;

    if v_pay.customer_id is not null then
      perform 1 from customers where id = v_pay.customer_id for update;
      update customers
         set current_debt = current_debt + v_pay.amount, last_transaction_at = now()
       where id = v_pay.customer_id;
    elsif v_pay.supplier_id is not null then
      perform 1 from suppliers where id = v_pay.supplier_id for update;
      update suppliers
         set current_debt = current_debt + v_pay.amount, total_paid = greatest(0, total_paid - v_pay.amount)
       where id = v_pay.supplier_id;
    end if;

    update payments set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
     where id = p_payment_id;
  end;
  $$;

  -- ---- أسماء أعضاء البراند (لعرض "بواسطة فلان"): الاسم المسجّل أو بداية الإيميل ----
  create or replace function __S__.member_names()
  returns table (user_id uuid, name text)
  language sql stable security definer
  set search_path = __S__, pg_temp
  as $$
    select m.user_id, coalesce(nullif(trim(m.full_name), ''), split_part(u.email, '@', 1))
      from platform.store_members m
      join auth.users u on u.id = m.user_id
     where m.store_slug = '__SLUG__' and platform.is_member('__SLUG__');
  $$;

  -- ================= إضافة مديونية على عميل من غير بيع (مالك فقط) =================
  -- p_customer_id = عميل مسجّل. أو null + p_new_name (+ p_new_phone) لتسجيل عميل جديد في نفس الخطوة.
  -- p_date اختياري (تاريخ المديونية لو قديمة). بترجّع { customer_id, debt_id, created_customer }.
  create or replace function __S__.add_customer_debt(
    p_customer_id uuid, p_amount numeric, p_note text default null,
    p_new_name text default null, p_new_phone text default null, p_date date default null)
  returns jsonb
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_cid     uuid;
    v_phone   text;
    v_dup     text;
    v_new     boolean := false;
    v_when    timestamptz := now();
    v_debt_id uuid;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'أدخل مبلغًا صحيحًا'; end if;
    if p_amount > 10000000 then raise exception 'المبلغ كبير جدًا'; end if;
    if p_date is not null then
      if p_date > current_date + 1 then raise exception 'التاريخ لا يمكن أن يكون في المستقبل'; end if;
      v_when := (p_date::timestamp + interval '12 hours') at time zone 'Africa/Cairo';
    end if;

    if p_customer_id is null then
      if p_new_name is null or trim(p_new_name) = '' then raise exception 'اكتب اسم العميل'; end if;
      v_phone := nullif(trim(p_new_phone), '');
      if v_phone is not null then
        select name into v_dup from customers where phone = v_phone limit 1;
        if found then raise exception 'فيه عميل مسجّل بنفس الرقم (%) — اختاره من القايمة', v_dup; end if;
      end if;
      insert into customers (name, phone, current_debt, total_purchases)
      values (trim(p_new_name), v_phone, 0, 0)
      returning id into v_cid;
      v_new := true;
    else
      select id into v_cid from customers where id = p_customer_id for update;
      if v_cid is null then raise exception 'العميل غير موجود'; end if;
    end if;

    insert into customer_debts (customer_id, amount, note, occurred_at)
    values (v_cid, p_amount, nullif(trim(p_note), ''), v_when)
    returning id into v_debt_id;

    update customers
       set current_debt = current_debt + p_amount, last_transaction_at = now()
     where id = v_cid;

    return jsonb_build_object('customer_id', v_cid, 'debt_id', v_debt_id, 'created_customer', v_new);
  end;
  $$;

  -- إلغاء مديونية يدوية اتسجلت بالغلط (مالك فقط). بتتمنع لو العميل سدّد جزء منها.
  create or replace function __S__.cancel_customer_debt(p_debt_id uuid)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_d    record;
    v_debt numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;

    select * into v_d from customer_debts where id = p_debt_id for update;
    if not found then raise exception 'المديونية غير موجودة'; end if;
    if v_d.status = 'cancelled' then raise exception 'المديونية ملغاة بالفعل'; end if;

    select current_debt into v_debt from customers where id = v_d.customer_id for update;
    if v_debt < v_d.amount then
      raise exception 'العميل سدّد جزء من الدين، مينفعش تلغي المديونية دي';
    end if;

    update customers
       set current_debt = current_debt - v_d.amount, last_transaction_at = now()
     where id = v_d.customer_id;

    update customer_debts set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
     where id = p_debt_id;
  end;
  $$;

  -- ================= حفظ إقفال اليوم (مالك فقط) =================
  -- بتتحقق من الدور وطرق الدفع، وبتحسب الفرق (المعدود - المتوقع) على السيرفر، وبتحدّث نفس اليوم لو اتقفل قبل كده.
  create or replace function __S__.save_day_closing(p_date date, p_lines jsonb, p_note text default null)
  returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_id       uuid;
    v_line     jsonb;
    v_clean    jsonb := '[]'::jsonb;
    v_method   text;
    v_expected numeric;
    v_counted  numeric;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_date is null then raise exception 'اختار تاريخ الإقفال'; end if;
    if p_date > current_date + 1 then raise exception 'تاريخ غير صحيح'; end if;
    if p_lines is null or jsonb_typeof(p_lines) <> 'array'
       or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 4 then
      raise exception 'بيانات الإقفال غير صحيحة';
    end if;

    for v_line in select * from jsonb_array_elements(p_lines) loop
      v_method := v_line ->> 'method';
      if v_method is null or v_method not in ('cash', 'instapay', 'wallet') then
        raise exception 'طريقة دفع غير صحيحة';
      end if;
      v_expected := coalesce((v_line ->> 'expected')::numeric, 0);
      v_counted  := (v_line ->> 'counted')::numeric;
      if v_counted is null or v_counted < 0 then raise exception 'اكتب المبلغ المعدود لكل طريقة'; end if;
      v_clean := v_clean || jsonb_build_array(
        v_line || jsonb_build_object('difference', round(v_counted - v_expected, 2))
      );
    end loop;

    insert into day_closings (closing_date, lines, note, created_by, updated_at)
    values (p_date, v_clean, nullif(trim(p_note), ''), auth.uid(), now())
    on conflict (closing_date) do update
      set lines = excluded.lines, note = excluded.note, created_by = auth.uid(), updated_at = now()
    returning id into v_id;

    return v_id;
  end;
  $$;

  -- ================= إدارة الموظفين (للمالك فقط) =================
  -- قايمة أعضاء المتجر (النشطين والمعطّلين) مع الإيميل وآخر دخول
  create or replace function __S__.list_members()
  returns table (user_id uuid, email text, full_name text, role text, active boolean,
                 created_at timestamptz, last_sign_in_at timestamptz, is_me boolean)
  language plpgsql stable security definer
  set search_path = __S__, pg_temp
  as $$
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    return query
      select m.user_id, u.email::text, m.full_name, m.role, m.active,
             m.created_at, u.last_sign_in_at, (m.user_id = auth.uid())
        from platform.store_members m
        join auth.users u on u.id = m.user_id
       where m.store_slug = '__SLUG__'
       order by m.active desc, (m.role = 'owner') desc, m.created_at;
  end;
  $$;

  -- إضافة حساب موجود بالفعل (الإيميل متسجّل في Authentication) كعضو في المتجر
  create or replace function __S__.add_member(p_email text, p_role text, p_full_name text default null)
  returns uuid
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_uid uuid;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_role is null or p_role not in ('owner', 'cashier') then raise exception 'دور غير صحيح'; end if;

    select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
    if v_uid is null then raise exception 'مفيش حساب بالإيميل ده'; end if;

    if exists (select 1 from platform.store_members where user_id = v_uid and store_slug = '__SLUG__') then
      raise exception 'الحساب ده عضو بالفعل في المتجر (لو معطّل فعّله من القايمة)';
    end if;

    insert into platform.store_members (user_id, store_slug, role, full_name, active)
    values (v_uid, '__SLUG__', p_role, nullif(trim(p_full_name), ''), true);
    return v_uid;
  end;
  $$;

  -- تعديل الاسم / الدور / التفعيل. ماينفعش المالك يغيّر دوره أو يعطّل نفسه، ولازم يفضل مالك نشط واحد على الأقل.
  create or replace function __S__.update_member(p_user_id uuid, p_role text, p_full_name text, p_active boolean)
  returns void
  language plpgsql security definer
  set search_path = __S__, pg_temp
  as $$
  declare
    v_m      record;
    v_owners int;
  begin
    if not platform.is_owner('__SLUG__') then raise exception 'غير مصرح'; end if;
    if p_role is null or p_role not in ('owner', 'cashier') then raise exception 'دور غير صحيح'; end if;
    if p_active is null then raise exception 'حالة غير صحيحة'; end if;

    select * into v_m from platform.store_members
     where user_id = p_user_id and store_slug = '__SLUG__' for update;
    if not found then raise exception 'العضو غير موجود'; end if;

    if p_user_id = auth.uid() and (p_role <> v_m.role or p_active = false) then
      raise exception 'ماينفعش تغيّر دورك أو تعطّل حسابك بنفسك';
    end if;

    if v_m.role = 'owner' and v_m.active and (p_role <> 'owner' or p_active = false) then
      select count(*) into v_owners from platform.store_members
       where store_slug = '__SLUG__' and role = 'owner' and active and user_id <> p_user_id;
      if v_owners = 0 then raise exception 'لازم يفضل مالك نشط واحد على الأقل'; end if;
    end if;

    update platform.store_members
       set role = p_role, full_name = nullif(trim(p_full_name), ''), active = p_active
     where user_id = p_user_id and store_slug = '__SLUG__';
  end;
  $$;

  -- ---- دور المستخدم الحالي في البراند (الواجهة بتستخدمه بدل جدول profiles) ----
  create or replace function __S__.my_role()
  returns text
  language sql stable security definer
  set search_path = __S__, pg_temp
  as $$
    select role from platform.store_members
     where user_id = auth.uid() and store_slug = '__SLUG__' and active;
  $$;

  -- صلاحيات تنفيذ الدوال: المسجّلين فقط
  revoke all on all functions in schema __S__ from public, anon;
  grant execute on all functions in schema __S__ to authenticated;

  $tpl$;

  v_tpl := replace(replace(replace(v_tpl, '__S__', p_slug), '__SLUG__', p_slug), '__B__', v_bucket);
  execute v_tpl;

  -- التصنيفات الافتراضية: للبراند الجديد فقط (إعادة تشغيل الدالة مش بترجّع تصنيفات اتمسحت)
  if v_is_new then
    execute format(
      'insert into %I.categories (name) select name from platform.default_categories order by name on conflict (name) do nothing',
      p_slug);
  end if;

  -- ---------- Storage: bucket مستقل لكل براند ----------
  v_storage := $st$
    insert into storage.buckets (id, name, public) values ('__B__', '__B__', true)
      on conflict (id) do nothing;

    drop policy if exists "__S__ assets read"   on storage.objects;
    drop policy if exists "__S__ assets insert" on storage.objects;
    drop policy if exists "__S__ assets update" on storage.objects;
    drop policy if exists "__S__ assets delete" on storage.objects;

    create policy "__S__ assets read" on storage.objects for select to authenticated
      using (bucket_id = '__B__' and platform.is_member('__SLUG__'));
    create policy "__S__ assets insert" on storage.objects for insert to authenticated
      with check (bucket_id = '__B__' and platform.is_owner('__SLUG__'));
    create policy "__S__ assets update" on storage.objects for update to authenticated
      using (bucket_id = '__B__' and platform.is_owner('__SLUG__'))
      with check (bucket_id = '__B__' and platform.is_owner('__SLUG__'));
    create policy "__S__ assets delete" on storage.objects for delete to authenticated
      using (bucket_id = '__B__' and platform.is_owner('__SLUG__'));
  $st$;
  v_storage := replace(replace(replace(v_storage, '__S__', p_slug), '__SLUG__', p_slug), '__B__', v_bucket);

  begin
    execute v_storage;
  exception when others then
    raise warning 'تعذّر إعداد Storage تلقائيًا (%). اعمل bucket باسم % (Public) من لوحة Supabase → Storage وأضف سياسات الرفع للـ owner.', sqlerrm, v_bucket;
  end;

  perform pg_notify('pgrst', 'reload schema');

  raise notice 'تم تجهيز البراند "%" (schema=%, bucket=%). متنساش: Settings → API → Exposed schemas → ضيف % ثم Save.',
    p_name, p_slug, v_bucket, p_slug;
end;
$prov$;

revoke all on function platform.provision_store(text, text, text) from public, anon, authenticated;
