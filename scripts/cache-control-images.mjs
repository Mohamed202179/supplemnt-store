#!/usr/bin/env node
/**
 * كاش 30 يوم لصور التخزين: بيعيد كتابة metadata كل صورة في البكتس بتاعة البراند
 * عشان الهيدر اللي بيتقدّم من Supabase يبقى max-age=2592000 بدل ساعة.
 *
 * ليه مش SQL: الـSQL بيعدّل عمود storage.objects.metadata، واللي بيحدد
 * Cache-Control وقت التقديم هو metadata الملف نفسه في التخزين (getPublicObject
 * بيقرا من الـbackend). عشان كده التعديل لازم يعدّي من Storage API.
 *
 * الطريقة: نسخة في مكانها (POST /object/copy بنفس المصدر والهدف مع x-upsert
 * و copyMetadata:false و metadata.cacheControl). دي بتعمل self-copy على الـbackend
 * فالبايتات ما بتتحولش ولا بتتغير، والاسم ما بيتغيرش، والمحتوى زي ما هو.
 * لو الـcopy فشل، بنعمل fallback: تنزيل الملف نفسه ورفعه تاني بنفس البايتات
 * ونفس الاسم مع هيدر cache-control.
 *
 * الترتيب الآمن: أول ملف بيتعمل لوحده، بنقرا هيدره من الـAPI، ولو مش
 * max-age=2592000 السكربت بيقف ويفشل قبل ما يلمس أي ملف تاني.
 *
 * ما بيمسحش ولا بيعيد تسمية ولا بيخرج عن البكتس المحددة.
 *
 * التشغيل: .github/workflows/image-cache.yml (workflow_dispatch)
 *   أو محليًا: SUPABASE_SERVICE_KEYS="eyJ..." node scripts/cache-control-images.mjs --brand bfit --dry-run
 */

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argOf = (f) => (args.indexOf(f) > -1 ? args[args.indexOf(f) + 1] : undefined);

const BRANDS = {
  "daily-dose": { label: "Daily Dose", ref: "hmhgezhxmmsemgzopsbd", buckets: ["product-images", "site-images"] },
  bfit: { label: "B-fit", ref: "vstxbxelqhtvhjrehgmp", buckets: ["assets-bfit"] },
  "mr-supplement": { label: "Mr Supplement", ref: "yxtimzpilewxfqjedpbe", buckets: ["assets-mr-supplement"] },
};

const BRAND_ARG = (argOf("--brand") || "all").toLowerCase();
const DRY = has("--dry-run");
const LIMIT = Number(argOf("--limit") || 0);
const CONCURRENCY = Math.max(1, Number(argOf("--concurrency") || 3));
const TARGET = "max-age=2592000";
const IMAGE_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
const PAGE = 1000;

// ---------- المفاتيح ----------
const rawKeys = (process.env.SUPABASE_SERVICE_KEYS || process.env.SUPABASE_SERVICE_KEY || "").trim();
if (!rawKeys) {
  console.error("ما لقيتش SUPABASE_SERVICE_KEYS. حطه في GitHub Secrets أو في البيئة.");
  process.exit(1);
}

function projectOf(key) {
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1] || "", "base64url").toString("utf8"));
    if (!payload.ref) throw new Error("no ref");
    if (payload.role && payload.role !== "service_role") {
      console.error(`⚠ المفتاح ده دوره "${payload.role}" مش service_role.`);
    }
    return { ref: payload.ref, url: `https://${payload.ref}.supabase.co`, key };
  } catch {
    console.error("⚠ مفتاح مش مقروء (لازم يكون JWT من Supabase)، هيتخطى.");
    return null;
  }
}

const projects = rawKeys.split(/[\n,]/).map((k) => k.trim()).filter(Boolean).map(projectOf).filter(Boolean);

const wanted = BRAND_ARG === "all" ? Object.keys(BRANDS) : [BRAND_ARG];
if (!wanted.every((b) => BRANDS[b])) {
  console.error(`--brand لازم يكون واحد من: all, ${Object.keys(BRANDS).join(", ")}`);
  process.exit(1);
}

const jobs = [];
for (const b of wanted) {
  const brand = BRANDS[b];
  const project = projects.find((p) => p.ref === brand.ref);
  if (!project) {
    console.error(`مفيش مفتاح للمشروع ${brand.ref} (${brand.label}). حط مفتاحه في SUPABASE_SERVICE_KEYS.`);
    process.exit(1);
  }
  for (const bucket of brand.buckets) jobs.push({ brandKey: b, brand, project, bucket });
}

// ---------- نداءات Storage ----------
async function call(project, method, path, { body, headers = {}, raw = false } = {}) {
  const res = await fetch(`${project.url}/storage/v1${path}`, {
    method,
    headers: {
      apikey: project.key,
      authorization: `Bearer ${project.key}`,
      ...(body && !raw ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text, headers: res.headers };
}

const enc = (name) => name.split("/").map(encodeURIComponent).join("/");

async function listObjects(project, bucket) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await call(project, "POST", `/object/list/${encodeURIComponent(bucket)}`, {
      body: { prefix: "", limit: PAGE, offset, sortBy: { column: "name", order: "asc" } },
    });
    if (!res.ok) throw new Error(`list ${bucket} فشل (${res.status}): ${res.text.slice(0, 200)}`);
    const rows = Array.isArray(res.json) ? res.json : [];
    for (const row of rows) {
      // الفولدرات بترجع من غير id/metadata
      if (!row || !row.name || !row.id) continue;
      out.push(row);
    }
    if (rows.length < PAGE) break;
    if (LIMIT && out.length >= LIMIT) break;
  }
  return out;
}

// نسخة في مكانها: نفس الاسم، نفس البايتات، metadata جديدة
async function copyInPlace(project, bucket, name) {
  return call(project, "POST", "/object/copy", {
    headers: { "x-upsert": "true" },
    body: {
      bucketId: bucket,
      sourceKey: name,
      destinationBucket: bucket,
      destinationKey: name,
      copyMetadata: false,
      metadata: { cacheControl: TARGET },
    },
  });
}

// fallback: نفس البايتات بالظبط، رفع تاني بنفس الاسم مع الهيدر
async function reupload(project, bucket, name) {
  const dl = await fetch(`${project.url}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${enc(name)}`, {
    headers: { apikey: project.key, authorization: `Bearer ${project.key}` },
  });
  if (!dl.ok) return { ok: false, status: dl.status, text: `download فشل: ${(await dl.text()).slice(0, 120)}` };
  const bytes = Buffer.from(await dl.arrayBuffer());
  const type = dl.headers.get("content-type") || "application/octet-stream";
  const res = await fetch(`${project.url}/storage/v1/object/${encodeURIComponent(bucket)}/${enc(name)}`, {
    method: "PUT",
    headers: {
      apikey: project.key,
      authorization: `Bearer ${project.key}`,
      "content-type": type,
      "cache-control": TARGET,
      "x-upsert": "true",
    },
    body: bytes,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function readHeader(project, bucket, name) {
  const info = await call(project, "GET", `/object/info/public/${encodeURIComponent(bucket)}/${enc(name)}`);
  const fromApi = info.ok && info.json ? info.json.cache_control ?? null : null;
  const etag = info.ok && info.json ? info.json.etag ?? null : null;
  const lastModified = info.ok && info.json ? info.json.last_modified ?? null : null;
  // قراءة تانية من اللينك العام نفسه (بكاش باستر) كتأكيد
  const publicUrl = `${project.url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${enc(name)}?cb=${Date.now()}`;
  const pub = await fetch(publicUrl, { headers: { "cache-control": "no-cache" } });
  return { api: fromApi, served: pub.headers.get("cache-control"), status: pub.status, etag, lastModified };
}

async function rewriteOne(project, bucket, name) {
  const copy = await copyInPlace(project, bucket, name);
  if (copy.ok) return { via: "copy" };
  const re = await reupload(project, bucket, name);
  if (re.ok) return { via: "reupload" };
  return { error: `copy ${copy.status} / reupload ${re.status}` };
}

// ---------- التشغيل ----------
function log(...a) {
  console.log(...a);
}

let considered = 0;
let rewritten = 0;
let skipped = 0;
const failures = [];
let first = null;
let last = null;

for (const job of jobs) {
  const { project, bucket, brand } = job;
  log(`\n== ${brand.label} / ${bucket}`);
  const rows = await listObjects(project, bucket);
  const images = rows.filter((r) => IMAGE_RE.test(r.name));
  log(`   ${rows.length} كائن، ${images.length} صورة`);
  if (first === null && images.length) first = `${bucket}/${images[0].name}`;

  const todo = [];
  for (const row of images) {
    const cc = (row.metadata && row.metadata.cacheControl) || "";
    if (cc === TARGET) {
      skipped++;
      continue;
    }
    todo.push(row);
    if (LIMIT && todo.length >= LIMIT) break;
  }
  log(`   محتاج تعديل: ${todo.length} (متخطى بالفعل: ${images.length - todo.length})`);
  if (!todo.length) continue;

  if (DRY) {
    considered += todo.length;
    log(`   dry-run: ${todo.slice(0, 5).map((r) => r.name).join(", ")}${todo.length > 5 ? " ..." : ""}`);
    continue;
  }

  // بايلوت: أول ملف لوحده، وبعدين نتأكد من الهيدر
  const pilot = todo[0];
  const before = await readHeader(project, bucket, pilot.name);
  const pilotResult = await rewriteOne(project, bucket, pilot.name);
  if (pilotResult.error) {
    console.error(`✗ فشل البايلوت ${pilot.name}: ${pilotResult.error}`);
    process.exit(1);
  }
  const read = await readHeader(project, bucket, pilot.name);
  log(`   بايلوت ${pilot.name} (${pilotResult.via})`);
  log(`      قبل: cache ${before.api} | etag ${before.etag} | آخر تعديل ${before.lastModified}`);
  log(`      بعد: cache ${read.api} | etag ${read.etag} | آخر تعديل ${read.lastModified} | served ${read.served}`);
  if (read.etag && before.etag && read.etag !== before.etag) {
    log("      ملاحظة: الـetag اتغير. البايتات المفروض تكون زي ما هي، فراجع الملف ده قبل ما تكمّل.");
  }
  if (read.api !== TARGET) {
    console.error(`✗ توقفت: البايلوت رجع "${read.api}" بدل "${TARGET}". مفيش أي ملف تاني اتلمس.`);
    process.exit(1);
  }
  considered++;
  rewritten++;
  last = `${bucket}/${pilot.name}`;

  let consecutive = 0;
  for (let i = 0; i < todo.length; ) {
    const batch = todo.slice(i, i + CONCURRENCY);
    i += batch.length;
    const results = await Promise.all(batch.map(async (row) => ({ row, res: await rewriteOne(project, bucket, row.name) })));
    for (const { row, res } of results) {
      considered++;
      if (res.error) {
        failures.push(`${bucket}/${row.name}: ${res.error}`);
        consecutive++;
        if (consecutive >= 5) {
          console.error(`✗ 5 إخفاقات متتالية، وقفت. آخر واحد: ${row.name}`);
          printSummary();
          process.exit(1);
        }
      } else {
        consecutive = 0;
        rewritten++;
        last = `${bucket}/${row.name}`;
      }
    }
    if ((i / CONCURRENCY) % 5 === 0) log(`   ... ${i}/${todo.length}`);
  }
}

function printSummary() {
  log("\n== ملخص");
  log(`   اتعرض: ${considered}`);
  log(`   اتعدّل: ${rewritten}`);
  log(`   متخطى (كان 30 يوم بالفعل): ${skipped}`);
  log(`   فشل: ${failures.length}`);
  if (first) log(`   أول ملف: ${first}`);
  if (last) log(`   آخر ملف: ${last}`);
  for (const f of failures.slice(0, 10)) log(`   ✗ ${f}`);
}

printSummary();
if (failures.length) process.exit(1);
