#!/usr/bin/env bash
# ============================================================
# مشغّل ملفات SQL على مشاريع البراندات (supabase/migrations).
#
# الاستخدام:
#   bash scripts/db-migrate.sh                 # كل البراندات اللي في brands.json
#   bash scripts/db-migrate.sh daily_dose      # براند واحد
#   bash scripts/db-migrate.sh all --dry-run   # اعرض بس، من غير أي اتصال
#   BRANDS_FILE=/tmp/test-brands.json bash scripts/db-migrate.sh all
#
# كل براند بياخد connection string من متغير بيئة اسمه زي db_secret بالحرف
# (DB_URL_DAILY_DOSE مثلًا). مفيش أي سر مكتوب في الريبو.
#
# قواعد الأمان:
#   * الملفات بتشتغل بالترتيب الأبجدي، كل ملف في transaction واحدة:
#     لو الملف فشل، مفيش حاجة منه بتتثبت.
#   * جدول <schema>.schema_migrations بيسجّل اللي اتطبّق، فالملف اللي خلص
#     مش بيتنفّذ تاني.
#   * ملفات الموقع (web_*) بتتخطى لو الداتابيز نفسها مفيهاش جداول الموقع
#     (web_orders / storefront_prices / web_bundles). مفيش أي علامة في الملفات
#     بتقول إن البراند عنده موقع، فمستحيل حد يغلط فيها.
#   * أي فشل بيوقف البراند ده ويرجّع كود غير صفر، فالـworkflow يبقى أحمر.
# ============================================================
set -uo pipefail

BRANDS_FILE="${BRANDS_FILE:-supabase/brands.json}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-supabase/migrations}"
ONLY="${1:-all}"
DRY_RUN=0
for a in "$@"; do [ "$a" = "--dry-run" ] && DRY_RUN=1; done

fail=0
declare -a SUMMARY=()

say() { printf '%s\n' "$*"; }

# السطور اللي بتظهر في صفحة الـworkflow نفسها
summary() {
  SUMMARY+=("$*")
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$*" >> "$GITHUB_STEP_SUMMARY"; fi
}

if [ ! -f "$BRANDS_FILE" ]; then
  say "مش لاقي ملف البراندات: $BRANDS_FILE"
  exit 2
fi
if [ ! -d "$MIGRATIONS_DIR" ]; then
  say "مش لاقي فولدر الملفات: $MIGRATIONS_DIR"
  exit 2
fi

mapfile -t FILES < <(find "$MIGRATIONS_DIR" -maxdepth 1 -name '*.sql' -printf '%f\n' | sort)
if [ "${#FILES[@]}" -eq 0 ]; then
  say "مفيش ملفات SQL في $MIGRATIONS_DIR"
  exit 2
fi

summary "## ملفات قاعدة البيانات"
summary ""
summary "المكان: \`$MIGRATIONS_DIR\` — الملفات: ${FILES[*]}"
summary ""
summary "| البراند | الملف | النتيجة |"
summary "| --- | --- | --- |"

brand_count=0
while IFS=$'\t' read -r key schema db_secret; do
  [ -z "${key:-}" ] && continue
  if [ "$ONLY" != "all" ] && [ "$ONLY" != "$key" ]; then continue; fi
  brand_count=$((brand_count + 1))

  if ! printf '%s' "$schema" | grep -Eq '^[a-z][a-z0-9_]{1,30}$'; then
    say "✗ $key: اسم السكيمة غير صالح: $schema"
    summary "| $key | — | ✗ اسم السكيمة غير صالح |"
    fail=1
    continue
  fi

  # الـworkflow بيحط الرابط في DB_URL (لأن اسم السر بيتغيّر لكل براند)،
  # ولو شغّلت الملف على جهازك ينفع تحط DB_URL_<KEY> في البيئة.
  url_var="${db_secret}"
  url="${!url_var:-}"
  [ -z "$url" ] && url="${DB_URL:-}"
  if [ -z "$url" ]; then
    if [ "$DRY_RUN" = "1" ]; then
      say "  (dry-run: مفيش رابط متاح، بس هنعرض الملفات)"
    else
      say "✗ $key: مفيش connection string (سر $url_var أو DB_URL)"
      summary "| $key | — | ✗ ناقص السر \`$url_var\` |"
      fail=1
      continue
    fi
  fi

  say "── $key (schema: $schema)"

  # السكيمة لازم تكون موجودة على المشروع ده (اتعملت بـ platform.provision_store)
  if [ "$DRY_RUN" != "1" ]; then
    has_schema=$(PGCONNECT_TIMEOUT=15 psql "$url" -X -tAq -v ON_ERROR_STOP=1 \
      -c "select case when exists (select 1 from information_schema.schemata where schema_name = '$schema') then 'yes' else 'no' end" 2>/dev/null)
    if [ "$has_schema" != "yes" ]; then
      say "  ✗ السكيمة \"$schema\" مش موجودة على المشروع اللي في السر — اتأكد من brands.json، أو جهّز البراند الأول (platform.provision_store)"
      summary "| $key | — | ✗ السكيمة \`$schema\` مش موجودة |"
      fail=1
      continue
    fi
  fi

  # هل الداتابيز فيها جداول الموقع؟ بنسأل الداتابيز نفسها، مش علامة في الملفات.
  # web = yes / no_orders / no_prices / no_bundles
  web="unknown"
  if [ "$DRY_RUN" = "1" ]; then
    web="dry"
  else
    web=$(PGCONNECT_TIMEOUT=15 psql "$url" -X -tAq -v ON_ERROR_STOP=1 -c "
      select case
               when to_regclass('$schema.web_orders')        is null then 'no_orders'
               when to_regclass('$schema.storefront_prices') is null then 'no_prices'
               when to_regclass('$schema.web_bundles')       is null then 'no_bundles'
               else 'yes' end" 2>/dev/null)
    [ -z "$web" ] && web="unknown"
  fi
  case "$web" in
    yes)       say "  • الداتابيز فيها جداول الموقع — ملفات الموقع هتشتغل" ;;
    no_orders) say "  • مفيش جداول موقع (web_orders) — ملفات الموقع هتتخطى" ;;
    no_prices) say "  • الموقع موجود بس طبقة الأسعار (storefront_prices) مش متشغّلة — ملفات الموقع هتتخطى" ;;
    no_bundles) say "  • جدول الباكدجات (web_bundles) مش موجود — ملفات الموقع هتتخطى" ;;
  esac

  for f in "${FILES[@]}"; do
    case "$f" in
      0002_*|*_web_*)
        if [ "$web" = "no_orders" ]; then
          say "  ↷ $f — متخطى: مفيش جداول موقع على السكيمة دي"
          summary "| $key | $f | ↷ متخطى — مفيش جداول موقع |"
          continue
        fi
        if [ "$web" = "no_prices" ]; then
          say "  ↷ $f — متخطى: طبقة أسعار الموقع (storefront_prices) مش متشغّلة"
          summary "| $key | $f | ↷ متخطى — ملفات الموقع (07) مش متشغّلة |"
          continue
        fi
        if [ "$web" = "no_bundles" ]; then
          say "  ↷ $f — متخطى: جدول web_bundles مش موجود"
          summary "| $key | $f | ↷ متخطى — جدول الباكدجات مش موجود (شغّل 07) |"
          continue
        fi
        ;;
    esac

    if [ "$DRY_RUN" = "1" ]; then
      say "  → $f (dry-run)"
      summary "| $key | $f | → هيتنفّذ (dry-run) |"
      continue
    fi

    # هل اتطبّق قبل كده؟
    applied=$(PGCONNECT_TIMEOUT=15 psql "$url" -X -tAq -v ON_ERROR_STOP=1 \
      -c "select case when to_regclass('$schema.schema_migrations') is null then 'no'
                      when exists (select 1 from $schema.schema_migrations where filename = '$f') then 'yes'
                      else 'no' end" 2>/dev/null)
    if [ "$applied" = "yes" ]; then
      say "  ✓ $f — متطبّق قبل كده"
      summary "| $key | $f | ✓ متطبّق قبل كده |"
      continue
    fi

    log=$(mktemp)
    {
      printf 'begin;\n'
      printf 'create table if not exists %s.schema_migrations (filename text primary key, applied_at timestamptz not null default now());\n' "$schema"
      sed "s/__S__/$schema/g" "$MIGRATIONS_DIR/$f"
      printf "\ninsert into %s.schema_migrations (filename) values ('%s') on conflict do nothing;\n" "$schema" "$f"
      printf 'commit;\n'
    } | PGCONNECT_TIMEOUT=15 psql "$url" -X -q -v ON_ERROR_STOP=1 > "$log" 2>&1
    rc=$?

    if [ "$rc" -ne 0 ]; then
      say "  ✗ $f — فشل:"
      sed 's/^/      /' "$log" | tail -20
      summary "| $key | $f | ✗ فشل |"
      fail=1
      rm -f "$log"
      break
    fi

    # تحذيرات (زي «column already exists, skipping») مش أخطاء، بس بنوريها
    if [ -s "$log" ]; then sed 's/^/      /' "$log" | tail -5; fi
    rm -f "$log"
    say "  ✓ $f — تم"
    summary "| $key | $f | ✓ تم |"
  done
done < <(jq -r '.brands[] | [.key, .schema, .db_secret] | @tsv' "$BRANDS_FILE")

if [ "$brand_count" -eq 0 ]; then
  say "مفيش براند بالاسم ده في $BRANDS_FILE"
  exit 2
fi

summary ""
if [ "$fail" -ne 0 ]; then
  summary "**فيه براند فشل — شوف اللوج فوق.**"
  say ""
  say "خلص بفشل."
  exit 1
fi
summary "**كل حاجة تمام.**"
say ""
say "خلص بنجاح."
