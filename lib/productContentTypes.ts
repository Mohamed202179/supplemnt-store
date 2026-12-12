// ============================================================
// شكل محتوى المنتج — مشترك بين شاشة الـ POS (متصفح) والسيرفر
// (app/api/product-content). مفيش أي "use client" هنا عشان السيرفر
// يقدر يستوردها من غير مشاكل.
// ============================================================

export type ProductContent = {
  description_ar: string;
  description_en: string;
  benefits_ar: string;
  benefits_en: string;
  ingredients_ar: string;
  ingredients_en: string;
  usage_ar: string;
  usage_en: string;
  goals_ar: string;
  goals_en: string;
};

export const EMPTY_CONTENT: ProductContent = {
  description_ar: "",
  description_en: "",
  benefits_ar: "",
  benefits_en: "",
  ingredients_ar: "",
  ingredients_en: "",
  usage_ar: "",
  usage_en: "",
  goals_ar: "",
  goals_en: "",
};

const KEYS = Object.keys(EMPTY_CONTENT) as (keyof ProductContent)[];

/** بينضّف اللي راجع من القاعدة/السيرفر لشكل ثابت (كل الحقول نص، ومفيش undefined). */
export function normalizeContent(raw: unknown): ProductContent {
  const src = (raw ?? {}) as Record<string, unknown>;
  const out = { ...EMPTY_CONTENT };
  for (const k of KEYS) out[k] = typeof src[k] === "string" ? (src[k] as string) : "";
  return out;
}

/** أقصى طول لأي حقل نصي — نفس الحد اللي في دالة الحفظ في القاعدة. */
export const MAX_CONTENT_LEN = 6000;
