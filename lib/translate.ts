// ============================================================
// ترجمة نص من عربي لإنجليزي أو العكس — دالة واحدة معزولة.
//
// بتتستخدم وقت حفظ محتوى المنتج من الـ POS بس (app/api/product-content)،
// عشان المتجر ما يحتاجش أي خدمة ترجمة وقت العرض والصفحات تفضل سريعة.
//
// ⚠️ الخدمة اللي تحت **غير رسمية** (نقطة نهاية عامة من غير مفتاح ومش
// موثّقة للاستخدام التجاري)، وممكن تتوقف أو تحدد الاستخدام في أي وقت من
// غير إشعار. عشان كده كل حاجة معزولة هنا في دالة واحدة: لو وقفت، بنبدّلها
// بخدمة مدفوعة بمفتاح من غير ما نلمس أي كود تاني — بنفس التوقيع
// translateText(text, from, to). ومفيش أي حاجة في الشاشة أو القاعدة
// بتعرف مين اللي بيترجم.
// ============================================================

export type Lang = "ar" | "en";

// أقصى طول بنبعته في الطلب الواحد. النص الأطول بيتقسم على جمل/سطور.
const MAX_CHUNK = 1200;
// مدة الانتظار القصوى للخدمة. أطول من كده = الترجمة فشلت، ومنمنعش الحفظ.
const TIMEOUT_MS = 9000;

const ENDPOINT = "https://translate.googleapis.com/translate_a/single";

/** بيقسّم النص لقطع مش أطول من MAX_CHUNK، وبيفضّل يقسّم على سطر أو نقطة. */
function chunk(text: string): string[] {
  if (text.length <= MAX_CHUNK) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHUNK) {
    // آخر سطر أو آخر نقطة قبل الحد، وإلا بنقطع عند الحد بالظبط.
    const window = rest.slice(0, MAX_CHUNK);
    const cut = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(". "), window.lastIndexOf("، "));
    const at = cut > MAX_CHUNK / 2 ? cut + 1 : MAX_CHUNK;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) parts.push(rest);
  return parts;
}

/** بيترجم قطعة واحدة. بيرجّع النص المترجم، أو null لو الخدمة رجّعت حاجة مش مفهومة. */
async function translateChunk(text: string, from: Lang, to: Lang, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ client: "gtx", sl: from, tl: to, dt: "t", q: text }).toString(),
      signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    // الشكل: [[["translated","source",...], ...], ...] — بنلم كل القطع.
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const out = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? (seg[0] as string) : ""))
      .join("");
    return out.trim() ? out : null;
  } catch {
    return null;
  }
}

/**
 * ترجمة نص كامل. السطور بتتنقل سطر سطر عشان القوايم (الفوائد/الأهداف)
 * تفضل سطر لكل عنصر زي ما المالك كتبها.
 * بترجّع null لو الترجمة فشلت — واللي بينادي عليها بيحفظ العربي بس.
 */
export async function translateText(text: string, from: Lang, to: Lang): Promise<string | null> {
  const src = text.trim();
  if (!src || from === to) return src || null;

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const lines = src.split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) { out.push(""); continue; }
    const translated: string[] = [];
    for (const piece of chunk(line)) {
      const r = await translateChunk(piece, from, to, signal);
      if (r === null) return null; // أي جزء فشل = الترجمة كلها فشلت
      translated.push(r.trim());
    }
    out.push(translated.join(" ").replace(/\s+/g, " ").trim());
  }
  const joined = out.join("\n").trim();
  return joined || null;
}
