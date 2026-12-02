// ============================================================
// مساعدات السيرفر لإدارة الموظفين (بتتستخدم في app/api/staff/* بس).
// - بنتأكد إن اللي بيطلب مالك للمتجر (بالـ token بتاعه، بنفس دالة my_role بتاعة القاعدة).
// - إنشاء حسابات وتغيير كلمات المرور بيحتاجوا SUPABASE_SERVICE_ROLE_KEY (متغير بيئة على السيرفر فقط، مش NEXT_PUBLIC).
// ============================================================
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { brand } from "@/lib/brand";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

export function fail(error: string, status = 400, code?: string) {
  return NextResponse.json({ error, code }, { status });
}

export interface OwnerContext {
  userClient: SupabaseClient;
  userId: string;
}

/** بيتحقق إن الطلب جاي من مالك المتجر. بيرجّع الـ context أو Response جاهز للرد. */
export async function requireOwner(req: Request): Promise<OwnerContext | NextResponse> {
  if (brand.mode !== "v2") return fail("إدارة الموظفين متاحة للنظام الجديد فقط", 400);
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return fail("غير مصرح", 401);

  const userClient = createClient<any>(url, anonKey, {
    db: { schema: brand.schema as "public" },
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: u, error: uErr } = await userClient.auth.getUser(token);
  if (uErr || !u?.user) return fail("الجلسة منتهية، سجّل دخول تاني", 401);

  const { data: role } = await userClient.rpc("my_role");
  if (role !== "owner") return fail("للمالك فقط", 403);

  return { userClient, userId: u.user.id };
}

/** عميل بصلاحيات كاملة (service role). null لو المفتاح مش متضاف في بيئة السيرفر. */
export function adminClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const NO_SERVICE_KEY_MSG =
  "إنشاء الحسابات من التطبيق محتاج متغير SUPABASE_SERVICE_ROLE_KEY في إعدادات Vercel. تقدر دلوقتي تعمل الحساب من Supabase (Authentication ← Users) وتضيفه هنا بخيار «حساب موجود».";
