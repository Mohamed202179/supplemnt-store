"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";
import { isStaleCopy, variantName, type CopyInfo } from "@/lib/imageVariants";

// ضغط الصور القديمة من المتصفح، تحت جلسة صاحب المتجر نفسه:
// بيقرا لينكات صور المنتجات من القاعدة، وينزّل الأصل، ويعمل نسختين WebP
// جنبه في نفس الـbucket: -w1200.webp لصفحة المنتج و -w600.webp للكارت.
// الأصل ما بيتلمسش، ومفيش نسخة بتتكتب لو طلعت مش أصغر من الأصل.

const MIN_KB = 40;

type Counts = {
  total: number;
  done: number;
  skipped: number;
  failed: number;
  stale: number;
  before: number;
  after: number;
};

const empty: Counts = { total: 0, done: 0, skipped: 0, failed: 0, stale: 0, before: 0, after: 0 };

const kb = (n: number) => `${Math.round(n / 1024)} KB`;
const mb = (n: number) => `${(n / 1048576).toFixed(2)} ميجا`;

function storagePath(url: string): string | null {
  const marker = `/storage/v1/object/public/${brand.imageBucket}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  const path = decodeURIComponent(url.slice(at + marker.length).split("?")[0]);
  if (/-w(600|1200)\.webp$/i.test(path)) return null;
  return path;
}

function drawToBlob(
  bitmap: ImageBitmap,
  maxDimension: number,
  quality: number,
  type: string
): Promise<Blob | null> {
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

// مش بنثق في اللي المتصفح بيقول عليه. بنقرا أول بايتات الملف ونعرف الصيغة
// الحقيقية بنفسنا: JPEG بتبدأ FF D8 FF، PNG بتبدأ 89 50 4E 47،
// وWebP بتبدأ RIFF و بعدها WEBP. سفاري بيرجّع PNG أو نوع غلط لما بنطلب WebP،
// فالتسمية والرفع بيتم على حسب البايتات مش على حسب الطلب.
type Sniffed = "webp" | "jpg" | "png" | "unknown";

async function sniff(blob: Blob): Promise<Sniffed> {
  try {
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpg";
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "png";
    if (
      head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
      head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
    ) {
      return "webp";
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

// نفس القراءة بس على مربع صغير، عشان نقول له في الصفحة إذا كان المتصفح
// بيعمل WebP ولا لأ. القرار النهائي دايمًا من بايتات النسخة نفسها.
async function canEncodeWebp(): Promise<boolean> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/webp", 0.8);
    });
    return !!blob && (await sniff(blob)) === "webp";
  } catch {
    return false;
  }
}

// بنجرب WebP الأول (أصغر). لو اللي رجع مش WebP حقيقي، بنجرب JPEG وبنقرا
// البايتات تاني. اللي بيتقبل: webp أو jpg بس. PNG بيترفض.
async function encodeCopy(
  bitmap: ImageBitmap,
  width: number
): Promise<{ blob: Blob; format: "webp" | "jpg" } | { failed: Sniffed }> {
  const webp = await drawToBlob(bitmap, width, width === 1200 ? 0.82 : 0.78, "image/webp");
  if (webp) {
    const kind = await sniff(webp);
    if (kind === "webp" || kind === "jpg") return { blob: webp, format: kind };
  }

  const jpeg = await drawToBlob(bitmap, width, width === 1200 ? 0.82 : 0.8, "image/jpeg");
  if (jpeg) {
    const kind = await sniff(jpeg);
    if (kind === "jpg" || kind === "webp") return { blob: jpeg, format: kind };
    return { failed: kind };
  }

  return { failed: "unknown" };
}

const isExists = (message: string, status?: string) =>
  status === "409" || /already exists|duplicate|resource already/i.test(message);

const isDenied = (message: string, status?: string) =>
  status === "403" ||
  /row-level security|policy|not authorized|unauthorized|jwt/i.test(message);

export default function ImageBackfill() {
  const [running, setRunning] = useState(false);
  const [counts, setCounts] = useState<Counts>(empty);
  const [current, setCurrent] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [overwrite, setOverwrite] = useState(true);
  const [webpOk, setWebpOk] = useState<boolean | null>(null);
  const stopRef = useRef(false);

  useEffect(() => {
    let alive = true;
    canEncodeWebp().then((ok) => {
      if (alive) setWebpOk(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  // قايمة اللي موجود في الـbucket بأحجامه وأنواعه. مش ضرورية للرفع،
  // بس بها بنعرف النسخة القديمة من غير ما ننزّلها.
  async function existingCopies(): Promise<Map<string, CopyInfo>> {
    const known = new Map<string, CopyInfo>();
    try {
      for (let offset = 0; offset < 2000; offset += 100) {
        const { data, error: listError } = await supabase.storage
          .from(brand.imageBucket)
          .list("", { limit: 100, offset });
        if (listError) break;
        (data ?? []).forEach((row) => {
          const meta = (row as { metadata?: { size?: number; mimetype?: string } | null }).metadata ?? null;
          known.set(row.name, {
            size: typeof meta?.size === "number" ? meta.size : null,
            mime: meta?.mimetype ?? null,
          });
        });
        if (!data || data.length < 100) break;
      }
    } catch {
      // القايمة مش ضرورية: من غيرها بنحاول رفع كل نسخة، والموجود بيرجع "موجود"،
      // وبنقرا حجم أي نسخة قديمة بسؤال التخزين عنها وقت الحاجة.
    }
    return known;
  }

  async function run() {
    setRunning(true);
    stopRef.current = false;
    setResult("");
    setError("");
    setCurrent("");
    const tally: Counts = { ...empty };
    setCounts(tally);

    try {
      const formatsUsed = new Set<string>();

      const [products, groups] = await Promise.all([
        supabase.from("products").select("image_url"),
        supabase.from("product_groups").select("image_url"),
      ]);

      if (products.error) throw products.error;

      const urls = Array.from(
        new Set(
          [...(products.data ?? []), ...(groups.data ?? [])]
            .map((row) => (row as { image_url: string | null }).image_url)
            .filter((url): url is string => !!url)
        )
      );

      const targets = urls
        .map((url) => ({ url, path: storagePath(url) }))
        .filter((t): t is { url: string; path: string } => !!t.path);

      tally.total = targets.length;
      setCounts({ ...tally });

      if (!targets.length) {
        setResult("مفيش صور منتجات محتاجة ضغط.");
        return;
      }

      const known = await existingCopies();
      const have = new Set<string>(known.keys());
      const bucket = supabase.storage.from(brand.imageBucket);

      // بتشيل أي نسخة قديمة عند مقاس معين: webp أو jpg. النسخة السليمة
      // (أصغر من الأصل ومش PNG) بتفضل. اللي بتتشال بيرجع الموقع للأصل بدله.
      const dropStale = async (path: string, width: number, sourceSize: number) => {
        let removed = 0;
        for (const format of ["webp", "jpg"] as const) {
          const name = variantName(path, width, format);
          let info = known.get(name) ?? null;
          if (!info) {
            try {
              const res = await fetch(
                supabase.storage.from(brand.imageBucket).getPublicUrl(name).data.publicUrl,
                { method: "HEAD", cache: "no-store" }
              );
              if (!res.ok) continue;
              const size = Number(res.headers.get("content-length") ?? "");
              info = {
                size: Number.isFinite(size) && size > 0 ? size : null,
                mime: res.headers.get("content-type"),
              };
              known.set(name, info);
            } catch {
              continue;
            }
          }
          if (!isStaleCopy(info, sourceSize)) continue;
          const { error: removeError } = await bucket.remove([name]);
          if (removeError) continue;
          removed++;
          known.delete(name);
          have.delete(name);
        }
        return removed;
      };

      for (const target of targets) {
        if (stopRef.current) {
          setResult("اتوقف. اللي خلص محفوظ، وتقدر تكمل في أي وقت.");
          return;
        }

        setCurrent(target.path);

        try {
          const res = await fetch(target.url, { cache: "no-store" });
          if (!res.ok) {
            tally.failed++;
            setCounts({ ...tally });
            continue;
          }

          const source = await res.blob();
          tally.before += source.size;

          if (source.size < MIN_KB * 1024) {
            tally.skipped++;
            setCounts({ ...tally });
            continue;
          }

          const bitmap = await createImageBitmap(source);
          const originalIsWebp = source.type === "image/webp";
          const heroFits = originalIsWebp && bitmap.width <= 1200;

          let made = 0;
          let wrote = 0;
          let permissionStopped = false;

          for (const width of [1200, 600] as const) {
            if (width === 1200 && heroFits) {
              // الأصل webp وعرضه 1200 أو أقل: مفيش نسخة 1200 محتاجة، فأي نسخة
              // قديمة عند المقاس ده (زي PNG اتسمّى webp) بتتشال.
              if (overwrite) {
                tally.stale += await dropStale(target.path, width, source.size);
                setCounts({ ...tally });
              }
              continue;
            }

            const encoded = await encodeCopy(bitmap, width);

            if ("failed" in encoded) {
              bitmap.close();
              setError(
                `المتصفح بيرجّع صورة بصيغة غير مدعومة (${encoded.failed})، فمش هنكتب نسخ غلط. ` +
                  "مفيش حاجة اتغيرت في الصور الأصلية."
              );
              setResult(`اتوقف عند ${tally.done} صورة من ${tally.total}.`);
              return;
            }

            const { blob, format } = encoded;
            const name = variantName(target.path, width, format);

            // النسخة مش أصغر من الأصل؟ مش بنكتبها، وبنسحب أي نسخة قديمة
            // عند المقاس ده (webp أو jpg) بدل ما نسيبها هي كمان مش أصغر من الأصل.
            if (blob.size >= source.size) {
              if (overwrite) {
                tally.stale += await dropStale(target.path, width, source.size);
                setCounts({ ...tally });
              }
              continue;
            }

            const { error: uploadError } = await bucket.upload(name, blob, {
              upsert: overwrite,
              contentType: `image/${format}`,
              cacheControl: "3600",
            });

            if (uploadError) {
              const status = (uploadError as { statusCode?: string }).statusCode;
              if (isExists(uploadError.message, status)) {
                have.add(name);
                continue;
              }
              if (isDenied(uploadError.message, status)) {
                permissionStopped = true;
                break;
              }
              throw new Error(uploadError.message);
            }

            formatsUsed.add(format);
            have.add(name);
            made += blob.size;
            wrote++;

            // بنسيب نسخة واحدة لكل مقاس: لو كتبنا jpg بنشيل webp القديمة
            // (اللي سفاري كتبها PNG بالغلط)، والعكس.
            const other = variantName(target.path, width, format === "webp" ? "jpg" : "webp");
            await bucket.remove([other]);
            have.delete(other);
          }

          bitmap.close();

          if (permissionStopped) {
            tally.after += made;
            setCounts({ ...tally });
            setError(
              `الجلسة دي مش مسموح لها تكتب في bucket "${brand.imageBucket}". ` +
                "ادخل بحساب صاحب المتجر (owner) وكرر المحاولة. " +
                "مفيش حاجة اتغيرت في الصور الأصلية."
            );
            setResult(
              `اتوقف عند ${tally.done} صورة من ${tally.total}. اللي اتعمل قبل كده محفوظ.`
            );
            return;
          }

          tally.after += made;
          if (wrote) tally.done++;
          else tally.skipped++;
          setCounts({ ...tally });
        } catch {
          tally.failed++;
          setCounts({ ...tally });
        }

        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      const saved = Math.max(0, tally.before - tally.after);
      const percent = tally.before ? Math.round((saved / tally.before) * 100) : 0;
      setResult(
        `خلص: ${tally.done} صورة اتعملت، ${tally.stale} نسخة قديمة اتشالت، ${tally.skipped} متخطية، ${tally.failed} فشل. ` +
          `الأصول ${mb(tally.before)} ← النسخ ${mb(tally.after)} (وفّرت ${mb(saved)}، ${percent}%). ` +
          `الصيغة: ${formatsUsed.size ? Array.from(formatsUsed).join(", ") : "مفيش"}. ` +
          "الأصول زي ما هي."
      );
    } catch (e) {
      setError(
        `مش عارف أقرا صور المنتجات من القاعدة: ${
          e instanceof Error ? e.message : String(e)
        }`
      );
    } finally {
      setCurrent("");
      setRunning(false);
    }
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm dark:bg-gray-900">
      <h2 className="mb-1 text-sm font-bold text-gray-900 dark:text-gray-100">ضغط الصور القديمة</h2>
      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
        بيعمل نسختين WebP لكل صورة منتج قديمة: واحدة 1200px لصفحة المنتج وواحدة
        600px للكارت. الأصل ما بيتلمسش، ومفيش نسخة بتتكتب إلا لو طلعت أصغر من الأصل.
        ولو لقى نسخة قديمة مش أصغر من الأصل، بيشيلها.
      </p>

      {webpOk === false && (
        <p className="mb-3 rounded-xl bg-gray-100 p-3 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          المتصفح ده مش بيعمل صور WebP، فالنسخ هتتعمل JPEG. النتيجة أصغر من الأصل
          بكتير، ولو حبيت WebP بالظبط افتح الصفحة من Chrome أو Edge.
          الصيغة النهائية بتتحدد من الصورة نفسها وبتظهر في سطر النتيجة.
        </p>
      )}

      <label className="mb-3 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={overwrite}
          onChange={(e) => setOverwrite(e.target.checked)}
          disabled={running}
        />
        استبدل النسخ الموجودة (لو كانت اتعملت قبل كده بحجم غلط)
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={running}
          className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
        >
          {running ? "بيشتغل..." : "اضغط الصور القديمة"}
        </button>

        {running && (
          <button
            type="button"
            onClick={() => {
              stopRef.current = true;
            }}
            className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm font-bold text-gray-600 dark:bg-gray-800 dark:text-gray-300"
          >
            وقف
          </button>
        )}

        {(running || counts.total > 0) && (
          <span className="text-xs text-gray-600 dark:text-gray-400">
            {counts.done + counts.skipped + counts.failed} / {counts.total}
            {" · "}اتعمل {counts.done}
            {counts.stale > 0 && ` · شال ${counts.stale} نسخة قديمة`}
            {" · "}متخطي {counts.skipped}
            {counts.failed > 0 && ` · فشل ${counts.failed}`}
            {counts.after > 0 && ` · ${mb(counts.after)}`}
          </span>
        )}
      </div>

      {running && current && (
        <p className="mt-2 truncate text-xs text-gray-400">{current}</p>
      )}

      {result && (
        <p className="mt-3 rounded-xl bg-gray-100 p-3 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-200">
          {result}
        </p>
      )}

      {error && (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-600">{error}</p>
      )}

      <p className="mt-3 text-[11px] text-gray-400">
        التشغيل التلقائي (اختياري، من غير ما تفتح الصفحة): GitHub → Actions →
        Image variants، بعد إضافة المفتاح في Secrets.
      </p>
    </section>
  );
}
