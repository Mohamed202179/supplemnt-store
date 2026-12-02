import { supabase } from "@/lib/supabase/client";

export interface Member {
  user_id: string;
  email: string;
  full_name: string | null;
  role: "owner" | "cashier";
  active: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  is_me: boolean;
}

export class StaffApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

// نداء API السيرفر (إنشاء حساب / تغيير كلمة مرور) بالـ token بتاع المالك
export async function staffApi<T = { ok: boolean }>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new StaffApiError("الجلسة منتهية، سجّل دخول تاني");
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new StaffApiError(json?.error || "حدث خطأ، حاول مرة أخرى", json?.code);
  return json as T;
}
