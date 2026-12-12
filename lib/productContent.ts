"use client";

// ============================================================
// محتوى المنتج (وصف، فوائد، مكونات، طريقة استخدام، جرعات، أهداف).
// نفس جدول الموقع web_product_content ودوال المالك اللي الملف
// supabase/migrations/0003_web_product_content.sql بيعملها:
//   web_admin_product_content(id)              قراءة محتوى منتج
//   web_admin_product_content_save(id, json)   حفظ محتوى منتج
//
// المفتاح هو نفسه اللي الموقع بيستخدمه: مجموعة المنتج (group_id) لو المنتج
// جوه مجموعة، وإلا المنتج نفسه. يعني المحتوى واحد لكل النكهات والأحجام.
//
// الحفظ مش من المتصفح على طول: بيعدّي على /api/product-content عشان السيرفر
// يترجم النص الناقص (عربي↔إنجليزي) قبل ما يحفظ (lib/translate.ts).
// ============================================================

import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";
import { normalizeContent, type ProductContent } from "@/lib/productContentTypes";

export { EMPTY_CONTENT, MAX_CONTENT_LEN, normalizeContent } from "@/lib/productContentTypes";
export type { ProductContent } from "@/lib/productContentTypes";

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.schema(brand.webSchema).rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export type SaveResult = {
  saved: ProductContent;
  /** أسماء الحقول اللي اتترجمت أوتوماتيك (لرسالة التأكيد). */
  translated: string[];
  /** أسماء الحقول اللي الترجمة فشلت فيها (اتحفظت بلغة واحدة). */
  failed: string[];
};

export const productContent = {
  /** محتوى منتج واحد. null = لسه ملهوش محتوى. */
  async get(productId: string): Promise<ProductContent | null> {
    const raw = await rpc<unknown>("web_admin_product_content", { p_product_id: productId });
    if (raw === null || raw === undefined) return null;
    const c = normalizeContent(raw);
    return (Object.keys(c) as (keyof ProductContent)[]).some((k) => c[k].trim()) ? c : null;
  },

  /** حفظ المحتوى: السيرفر بيترجم الناقص الأول، وبعدها بيحفظ ويرجّع اللي اتحفظ. */
  async save(productId: string, content: ProductContent): Promise<SaveResult> {
    const { data: session } = await supabase.auth.getSession();
    const token = session?.session?.access_token ?? "";
    if (!token) throw new Error("الجلسة انتهت، سجّل دخول تاني");

    const res = await fetch("/api/product-content", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ productId, content }),
    });

    const body = (await res.json().catch(() => null)) as
      | { error?: string; saved?: unknown; translated?: unknown; failed?: unknown }
      | null;

    if (!res.ok) throw new Error(body?.error || "تعذّر حفظ المحتوى، حاول مرة أخرى");

    return {
      saved: normalizeContent(body?.saved),
      translated: Array.isArray(body?.translated) ? (body!.translated as string[]) : [],
      failed: Array.isArray(body?.failed) ? (body!.failed as string[]) : [],
    };
  },
};
