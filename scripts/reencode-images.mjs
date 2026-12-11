#!/usr/bin/env node
/**
 * نسخ WebP لكل صورة في تخزين Supabase، والأصول ما بتتلمسش:
 *
 *   <الاسم>-w1200.webp   صفحة المنتج
 *   <الاسم>-w600.webp    الكارت في القوايم
 *
 * بيشتغل على كل bucket في المشروع (صور المنتجات، صور البراندات... إلخ)،
 * وأي bucket جديد بيتغطى لوحده. تحدد buckets بعينها بـ --buckets a,b.
 *
 * النسخ بتتحط جنب الأصل بنفس الاسم، لأن الموقع بيشتق اسم النسخة من لينك الأصل
 * (lib/images.ts). لو الأصل WebP وعرضه 1200 أو أقل، الأصل نفسه هو نسخة الـ1200
 * فمفيش داعي نعمل نسخة زيادة، وبنعمل نسخة 600 بس.
 *
 * --------------
 * التشغيل التلقائي: .github/workflows/image-variants.yml
 *   بيشتغل لوحده على كل push للـmain وكل يوم، وبيقرا المفاتيح من
 *   GitHub Secrets باسم SUPABASE_SERVICE_KEYS.
 *
 * التشغيل اليدوي (اختياري):
 *   SHARP_PATH أو npm i --no-save sharp
 *   SUPABASE_SERVICE_KEYS="مفتاح1,مفتاح2" node scripts/reencode-images.mjs --dry-run
 *   أو حطهم في .env.local (مستثنى من git) بنفس الاسم.
 *
 * كل مفتاح: الـURL بيتعرف لوحده من المشروع اللي جوه المفتاح (claim اسمه ref)،
 * فمفيش حاجة تانية تتحط. تقدر تحدد مشروع واحد بـ --only <ref>.
 *
 * التراجع:
 *   node scripts/reencode-images.mjs --undo --dry-run    يعرض النسخ
 *   node scripts/reencode-images.mjs --undo              يشيلها، والأصول تفضل
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argOf = (f) => (args.indexOf(f) > -1 ? args[args.indexOf(f) + 1] : undefined);

const DRY = has("--dry-run") || has("-n");
const UNDO = has("--undo");
const ONLY = argOf("--only");
const BUCKETS_ARG = argOf("--buckets");
const MIN_KB = Number(argOf("--min-kb") ?? 40);
const CONCURRENCY = Number(argOf("--concurrency") ?? 3);
const MAX_WIDTH = 1200;

// ---------- الإعدادات ----------
function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

const envFile = readEnvFile(path.join(process.cwd(), ".env.local"));
const rawKeys = process.env.SUPABASE_SERVICE_KEYS || process.env.SUPABASE_SERVICE_KEY || envFile.SUPABASE_SERVICE_KEYS || envFile.SUPABASE_SERVICE_KEY || "";
const KEYS = rawKeys.split(/[\n,]/).map((k) => k.trim()).filter(Boolean);

if (!KEYS.length) {
  console.error(`
ما لقيتش مفاتيح. حط المفتاح (أو المفاتيح مفصولة بفاصلة أو سطر جديد) في:
  - GitHub Secrets باسم SUPABASE_SERVICE_KEYS (التشغيل التلقائي)، أو
  - .env.local في مجلد المشروع (مستثنى من git):
      SUPABASE_SERVICE_KEYS=eyJhbGciOi...
  - أو في نفس سطر الأمر.

المفتاح هو service_role من Supabase: Project Settings → API.
`);
  process.exit(1);
}

let sharp;
try {
  sharp = require(process.env.SHARP_PATH || "sharp");
} catch {
  console.error("محتاج sharp:  npm i --no-save sharp");
  process.exit(1);
}

// المشروع جوه المفتاح نفسه: {"ref":"hmhgezhxmmsemgzopsbd","role":"service_role",...}
function projectOf(key) {
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1] || "", "base64url").toString("utf8"));
    if (!payload.ref) throw new Error("no ref");
    if (payload.role && payload.role !== "service_role") {
      console.warn(`⚠ المفتاح ده دوره "${payload.role}" مش service_role، هيتجاهل الكتابة اللي مش مسموحة.`);
    }
    return { ref: payload.ref, url: `https://${payload.ref}.supabase.co`, key };
  } catch {
    console.error("⚠ مفتاح مش مقروء (لازم يكون JWT من Supabase)، هيتخطى.");
    return null;
  }
}

const projects = KEYS.map(projectOf).filter(Boolean).filter((p) => !ONLY || p.ref === ONLY);
if (!projects.length) {
  console.error("مفيش مشروع صالح بعد الفلترة.");
  process.exit(1);
}

// كل الـbuckets اللي في المشروع، عشان أي براند جديد أو bucket جديد يتغطى لوحده
// من غير تعديل في الكود. تقدر تحدد buckets بعينها بـ --buckets a,b.
async function bucketsFor(p) {
  if (BUCKETS_ARG) return BUCKETS_ARG.split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const r = await fetch(`${p.url}/storage/v1/bucket`, { headers: { apikey: p.key, Authorization: `Bearer ${p.key}` } });
    if (!r.ok) throw new Error(String(r.status));
    const rows = await r.json();
    const names = (Array.isArray(rows) ? rows : []).map((b) => b.name || b.id).filter(Boolean);
    if (names.length) return names;
  } catch (e) {
    console.warn(`  ⚠ مقدرتش أجيب قايمة الـbuckets (${e.message})، هستخدم product-images.`);
  }
  return ["product-images"];
}

const variantPath = (p, w) => `${p.replace(/\.[^./]+$/, "")}-w${w}.webp`;
const isVariant = (p) => /-w(600|1200)\.webp$/i.test(p);
const isImage = (o) => (o.mime ? o.mime.startsWith("image/") : /\.(jpe?g|png|webp|avif)$/i.test(o.path));
const kb = (n) => `${Math.round(n / 1024)} KB`;
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;

async function listAll(p, bucket) {
  const out = [];
  const auth = { apikey: p.key, Authorization: `Bearer ${p.key}` };
  async function walk(prefix) {
    for (let offset = 0; ; offset += 1000) {
      const r = await fetch(`${p.url}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
      });
      if (r.status === 401 || r.status === 403) throw new Error(`المفتاح مرفوض (${r.status}) على ${bucket}`);
      if (!r.ok) throw new Error(`قراءة ${bucket}/${prefix} فشلت (${r.status}): ${(await r.text()).slice(0, 200)}`);
      const rows = await r.json();
      for (const row of rows) {
        const path_ = prefix ? `${prefix}/${row.name}` : row.name;
        if (row.id === null && !row.metadata) { await walk(path_); continue; }
        out.push({ path: path_, size: Number(row.metadata?.size ?? 0), mime: row.metadata?.mimetype ?? "" });
      }
      if (rows.length < 1000) break;
    }
  }
  await walk("");
  return out;
}

async function getObject(p, bucket, path_) {
  const r = await fetch(`${p.url}/storage/v1/object/${bucket}/${encodeURI(path_)}`, { headers: { apikey: p.key, Authorization: `Bearer ${p.key}` } });
  if (!r.ok) throw new Error(`تنزيل ${path_} فشل (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

async function putObject(p, bucket, path_, buf) {
  const r = await fetch(`${p.url}/storage/v1/object/${bucket}/${encodeURI(path_)}`, {
    method: "POST",
    headers: { apikey: p.key, Authorization: `Bearer ${p.key}`, "Content-Type": "image/webp", "cache-control": "31536000", "x-upsert": "true" },
    body: buf,
  });
  if (!r.ok) throw new Error(`رفع ${path_} فشل (${r.status}): ${(await r.text()).slice(0, 200)}`);
}

async function deleteObjects(p, bucket, paths) {
  for (let i = 0; i < paths.length; i += 100) {
    const r = await fetch(`${p.url}/storage/v1/object/${bucket}`, {
      method: "DELETE",
      headers: { apikey: p.key, Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: paths.slice(i, i + 100) }),
    });
    if (!r.ok) throw new Error(`مسح دفعة فشل (${r.status}): ${(await r.text()).slice(0, 200)}`);
  }
}

const grand = { done: 0, before: 0, after: 0, failed: 0, scanned: 0 };

for (const p of projects) {
  console.log(`\n=== ${p.ref}`);
  const buckets = await bucketsFor(p);

  if (UNDO) {
    let removed = 0, freed = 0;
    for (const bucket of buckets) {
      const copies = (await listAll(p, bucket)).filter((o) => isVariant(o.path));
      if (!copies.length) { console.log(`  ${bucket}: مفيش نسخ`); continue; }
      console.log(`  ${bucket}: ${copies.length} نسخة (${mb(copies.reduce((a, o) => a + o.size, 0))})`);
      if (DRY) copies.slice(0, 20).forEach((c) => console.log(`    هيتشال ${c.path}`));
      else await deleteObjects(p, bucket, copies.map((c) => c.path));
      removed += copies.length;
      freed += copies.reduce((a, o) => a + o.size, 0);
    }
    console.log(`  ${DRY ? "معاينة: " : ""}${removed} نسخة، ${mb(freed)}. الأصول ما اتلمستش.`);
    grand.done += removed;
    continue;
  }

  const t = { scanned: 0, done: 0, skippedHave: 0, skippedSmall: 0, skippedOther: 0, failed: 0, before: 0, after: 0 };
  for (const bucket of buckets) {
    const objects = await listAll(p, bucket);
    const have = new Set(objects.map((o) => o.path));
    t.scanned += objects.length;

    const work = objects.filter((o) => {
      if (isVariant(o.path)) { t.skippedOther++; return false; }
      if (!isImage(o)) { t.skippedOther++; return false; }
      if (o.size && o.size < MIN_KB * 1024) { t.skippedSmall++; return false; }
      const need = [600, 1200].filter((w) => !have.has(variantPath(o.path, w)));
      if (!need.length) { t.skippedHave++; return false; }
      return true;
    });
    console.log(`  ${bucket}: ${objects.length} ملف، ${work.length} محتاج نسخ`);

    const total = work.length;
    let n = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let o = work.shift(); o; o = work.shift()) {
        n++;
        const tag = `[${n}/${total}]`;
        if (DRY) { console.log(`  ${tag} هيعمل نسخ ${o.path} (${kb(o.size)})`); t.done++; t.before += o.size; continue; }
        try {
          const src = await getObject(p, bucket, o.path);
          const meta = await sharp(src).metadata();
          // الأصل WebP وعرضه 1200 أو أقل؟ الأصل نفسه يكفي للكبير، بنعمل 600 بس.
          const alreadyHero = (meta.format === "webp") && (meta.width || 0) <= MAX_WIDTH;
          let made = 0;
          for (const [w, q] of [[1200, 82], [600, 78]]) {
            const target = variantPath(o.path, w);
            if (have.has(target)) continue;
            if (w === 1200 && alreadyHero) continue;
            const buf = await sharp(src).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: q }).toBuffer();
            await putObject(p, bucket, target, buf);
            made += buf.length;
          }
          t.done++; t.before += o.size; t.after += made;
          console.log(`  ${tag} ${o.path}  ${kb(o.size)} → ${kb(made)}`);
        } catch (e) {
          t.failed++;
          console.error(`  ${tag} فشل ${o.path}: ${e.message}`);
        }
      }
    }));
  }

  console.log(`  الخلاصة: ${t.done} صورة، الأصول ${mb(t.before)}، النسخ ${mb(t.after)}، فشل ${t.failed}`);
  grand.done += t.done; grand.before += t.before; grand.after += t.after; grand.failed += t.failed; grand.scanned += t.scanned;
}

console.log(`
${DRY ? "معاينة من غير تنفيذ. " : ""}الإجمالي على ${projects.length} مشروع
  ملفات          ${grand.scanned}
  اتعمل          ${grand.done}
  فشل            ${grand.failed}
  حجم الأصول     ${mb(grand.before)}
  حجم النسخ      ${mb(grand.after)}
${UNDO ? "" : `
الموقع بيستخدم النسخ لوحده بعد كده. التراجع في أي وقت:
  node scripts/reencode-images.mjs --undo --dry-run     (معاينة)
  node scripts/reencode-images.mjs --undo               (تنفيذ)
`}`);
