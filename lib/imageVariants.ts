// ============================================================
// قواعد أسماء نسخ الصور وقرار "النسخة دي قديمة وغلط؟"
//
// نفس القواعد دي مستخدمة في زرار ضغط الصور القديمة (components/ImageBackfill.tsx).
// اتشالت هنا عشان تبقى قابلة للاختبار لوحدها من غير متصفح:
//   node --test lib/imageVariants.test.mts
//
// الأصل ما بيتلمسش. النسخة بتتسمى جنبه في نفس الـbucket:
//   <الاسم بدون الامتداد>-w1200.webp  (صفحة المنتج)
//   <الاسم بدون الامتداد>-w600.webp   (الكارت)
// ============================================================

export type VariantFormat = "webp" | "jpg";

export type CopyInfo = {
  /** حجم النسخة بالبايت، أو null لو مش معروف. */
  size: number | null;
  /** نوع المحتوى اللي التخزين بيرجّعه، أو null لو مش معروف. */
  mime: string | null;
};

/** اسم النسخة عند مقاس معين. بيشيل امتداد الأصل بس. */
export const variantName = (path: string, width: number, format: VariantFormat) =>
  `${path.replace(/\.[^./]+$/, "")}-w${width}.${format}`;

/**
 * النسخة دي لازم تتشال؟
 *
 * بتتشال في حالتين بس:
 *   1. محتواها PNG — أول تشغيل على سفاري كتب PNG تحت اسم .webp،
 *      والموقع بيفضّل النسخة على الأصل فبيقدّم صورة أثقل.
 *   2. حجمها مش أصغر من الأصل — يعني مش نسخة مفيدة أصلًا.
 *
 * نسخة سليمة وأصغر من الأصل بتفضل مكانها. ولو الحجم مش معروف
 * ومش واضح إنها PNG، بنسيبها: مش بنشيل حاجة من غير ما نتأكد إنها غلط.
 */
export function isStaleCopy(info: CopyInfo, sourceSize: number): boolean {
  if (/png/i.test(info.mime ?? "")) return true;
  if (typeof info.size !== "number" || info.size <= 0) return false;
  return info.size >= sourceSize;
}
