import { NextResponse } from "next/server";
import { adminClient, fail, NO_SERVICE_KEY_MSG, requireOwner } from "@/lib/staffServer";

export const dynamic = "force-dynamic";

// تعيين كلمة مرور جديدة لموظف في المتجر. للمالك فقط.
export async function POST(req: Request) {
  const ctx = await requireOwner(req);
  if (ctx instanceof NextResponse) return ctx;

  let body: { userId?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return fail("طلب غير صالح");
  }
  const userId = String(body.userId ?? "");
  const password = String(body.password ?? "");
  if (!userId) return fail("طلب غير صالح");
  if (password.length < 8) return fail("كلمة المرور لازم تكون 8 حروف على الأقل");

  const admin = adminClient();
  if (!admin) return fail(NO_SERVICE_KEY_MSG, 501, "NO_SERVICE_KEY");

  // مانغيّرش كلمة مرور حد مش عضو في المتجر ده
  const { data: members, error: lErr } = await ctx.userClient.rpc("list_members");
  if (lErr) return fail("تعذّر التحقق من العضو");
  if (!((members ?? []) as { user_id: string }[]).some((m) => m.user_id === userId)) return fail("العضو غير موجود", 404);

  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) return fail("تعذّر تغيير كلمة المرور: " + error.message);

  return NextResponse.json({ ok: true });
}
