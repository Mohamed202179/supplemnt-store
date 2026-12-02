import { NextResponse } from "next/server";
import { adminClient, fail, NO_SERVICE_KEY_MSG, requireOwner } from "@/lib/staffServer";

export const dynamic = "force-dynamic";

// إنشاء حساب موظف جديد (إيميل + كلمة مرور) وإضافته للمتجر. للمالك فقط.
export async function POST(req: Request) {
  const ctx = await requireOwner(req);
  if (ctx instanceof NextResponse) return ctx;

  let body: { email?: string; password?: string; fullName?: string; role?: string };
  try {
    body = await req.json();
  } catch {
    return fail("طلب غير صالح");
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const fullName = String(body.fullName ?? "").trim();
  const role = body.role === "owner" ? "owner" : "cashier";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("اكتب إيميل صحيح");
  if (!fullName) return fail("اكتب اسم الموظف");
  if (password.length < 8) return fail("كلمة المرور لازم تكون 8 حروف على الأقل");

  const admin = adminClient();
  if (!admin) return fail(NO_SERVICE_KEY_MSG, 501, "NO_SERVICE_KEY");

  // 1) إنشاء الحساب (متأكَّد الإيميل علشان يقدر يسجّل دخول على طول)
  const { data: created, error: cErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });

  let newId: string | null = created?.user?.id ?? null;
  let existing = false;
  if (cErr) {
    const exists = (cErr as { code?: string }).code === "email_exists" || /already|registered|exists/i.test(cErr.message);
    if (!exists) return fail("تعذّر إنشاء الحساب: " + cErr.message);
    existing = true; // الحساب موجود قبل كده: بنضيفه للمتجر من غير ما نغيّر كلمة مروره
    newId = null;
  }

  // 2) إضافته كعضو (بصلاحية المالك نفسه، فدالة add_member بتتحقق)
  const { error: mErr } = await ctx.userClient.rpc("add_member", { p_email: email, p_role: role, p_full_name: fullName });
  if (mErr) {
    if (newId) await admin.auth.admin.deleteUser(newId); // مانسيبش حساب يتيم لو الإضافة فشلت
    return fail(mErr.code === "P0001" ? mErr.message : "تعذّرت إضافة الموظف للمتجر");
  }

  return NextResponse.json({ ok: true, existing });
}
