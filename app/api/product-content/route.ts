import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { brand } from "@/lib/brand";
import { translateText } from "@/lib/translate";
import { EMPTY_CONTENT, MAX_CONTENT_LEN, normalizeContent, type ProductContent } from "@/lib/productContentTypes";

export const dynamic = "force-dynamic";
// الترجمة بتحصل هنا (مش في المتصفح)، فالسيرفر محتاج وقت كافي لو النص طويل.
export const maxDuration = 30;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

// الحقول النصية اللي ليها نسخة عربي ونسخة إنجليزي، واسمها اللي بيظهر في الرسالة.
type PairKey = "description" | "benefits" | "ingredients" | "usage" | "goals";
const PAIRS: { key: PairKey; label: string }[] = [
  { key: "description", label: "الوصف" },
  { key: "benefits", label: "الفوائد" },
  { key: "ingredients", label: "المكونات" },
  { key: "usage", label: "طريقة الاستخدام" },
  { key: "goals", label: "الأهداف" },
];

const fail = (error: string, status = 400, code?: string) =>
  NextResponse.json({ error, code }, { status });

export async function POST(req: Request) {
  // التحقق من الجلسة، وبعدها صلاحية المالك والمنتج قبل إرسال أي نص للترجمة.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return fail("غير مصرح", 401);

  const userClient = createClient<any>(url, anonKey, {
    db: { schema: brand.webSchema as "public" },
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: u, error: uErr } = await userClient.auth.getUser(token);
  if (uErr || !u?.user) return fail("الجلسة انتهت، سجّل دخول تاني", 401);

  // 2) الطلب
  let body: { productId?: unknown; content?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("طلب غير صالح");
  }

  const productId = String(body?.productId ?? "").trim();
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(productId)) return fail("اختار المنتج الأول");

  if (!body || !body.content || typeof body.content !== "object" || Array.isArray(body.content) ||
      !Object.keys(EMPTY_CONTENT).every(k => typeof (body.content as Record<string, unknown>)[k] === "string")) {
    return fail("المحتوى مش مبعوت صح");
  }
  const content = normalizeContent(body.content);
  for (const [k, v] of Object.entries(content)) {
    if (v.length > MAX_CONTENT_LEN) return fail(`النص في "${k}" أطول من الحد (${MAX_CONTENT_LEN} حرف)`);
  }

  const { error: authError } = await userClient.rpc("web_admin_product_content", { p_product_id: productId });
  if (authError) {
    if (authError.code === "42501") return fail("للمالك فقط", 403);
    if (authError.code === "PGRST202") return fail("محتوى المنتجات لسه مش متاح للبراند ده", 503);
    return fail("تعذّر فتح محتوى المنتج. جرّب تاني قبل الحفظ.", 409);
  }

  // 3) الترجمة: اللي مكتوب بلغة واحدة وباقي التانية فاضي، بيترجم هنا.
  //    لو الترجمة فشلت: بنكمّل باللي اتكتب، وبنسيب الحقل التاني فاضي
  //    (والمتجر بيعرض اللغة الموجودة مؤقتًا) — بنبلّغ الشاشة بالحقول اللي فشلت.
  const translated: string[] = [];
  const failed: string[] = [];

  await Promise.all(
    PAIRS.map(async ({ key, label }) => {
      const arKey = `${key}_ar` as keyof ProductContent;
      const enKey = `${key}_en` as keyof ProductContent;
      const ar = content[arKey].trim();
      const en = content[enKey].trim();
      if (ar && !en) {
        const out = await translateText(ar, "ar", "en");
        if (out && out.length <= MAX_CONTENT_LEN) { content[enKey] = out; translated.push(label); } else failed.push(label);
      } else if (en && !ar) {
        const out = await translateText(en, "en", "ar");
        if (out && out.length <= MAX_CONTENT_LEN) { content[arKey] = out; translated.push(label); } else failed.push(label);
      }
    })
  );

  // 4) الحفظ في القاعدة بجلسة المستخدم نفسه (الدالة بترفض أي حد مش مالك).
  const { data: saved, error: sErr } = await userClient.rpc("web_admin_product_content_save", {
    p_product_id: productId,
    p_content: content,
  });

  if (sErr) {
    // الدالة لسه مش موجودة = ملف الـ SQL ما اتشغّلش على البراند ده.
    if (sErr.code === "PGRST202" || /could not find the function|schema cache/i.test(sErr.message)) {
      return fail(
        "جدول محتوى المنتجات مش متاح على البراند ده. شغّل ملف supabase/migrations/0003_web_product_content.sql مرة واحدة.",
        501,
        "NEEDS_SQL"
      );
    }
    return fail(sErr.code === "P0001" ? sErr.message : "تعذّر حفظ المحتوى، حاول مرة أخرى");
  }

  return NextResponse.json({
    ok: true,
    saved: saved ? normalizeContent(saved) : { ...EMPTY_CONTENT },
    translated,
    failed,
  });
}
