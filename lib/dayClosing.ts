// ============================================================
// إقفال اليوم: حساب حركة الفلوس لكل طريقة دفع في فترة، وقراءة آخر إقفال.
// (للمالك فقط: بيقرأ المصروفات والمشتريات وهما جداول للمالك.)
// ============================================================
import { supabase } from "@/lib/supabase/client";

export type ClosingMethod = "cash" | "instapay" | "wallet";
export const CLOSING_METHODS: { key: ClosingMethod; label: string }[] = [
  { key: "cash", label: "كاش (الدرج)" },
  { key: "instapay", label: "إنستا باي" },
  { key: "wallet", label: "فودافون كاش" },
];

export interface MethodFlows {
  sales: number; // مدفوع من فواتير البيع
  collections: number; // تحصيل ديون عملاء
  refunds: number; // مرتجعات اترّدت فلوس
  suppliers: number; // سداد موردين
}
export interface PeriodData {
  flows: Record<ClosingMethod, MethodFlows>;
  unknownMoved: number; // مبالغ بدون طريقة دفع (فواتير قديمة) اتحسبت كاش
  expenses: number; // مصروفات الفترة (بتتحسب من الدرج)
  purchasesPaid: number; // مدفوع من فواتير الشراء (بيتحسب من الدرج)
}

export interface ClosingLine {
  method: ClosingMethod;
  opening: number;
  sales: number;
  collections: number;
  refunds: number;
  suppliers: number;
  expenses: number;
  purchases: number;
  expected: number;
  counted: number;
  difference: number;
}
export interface DayClosing {
  id: string;
  closing_date: string; // YYYY-MM-DD
  lines: ClosingLine[];
  note: string | null;
  created_at: string;
  updated_at: string;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

// أرقام عربية/فاصلة عربية -> رقم (الكيبورد العربي على الموبايل بيكتب ٣٠٠)
export function parseNum(s: string): number {
  const map: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "٫": ".", "،": "." };
  const clean = s.trim().replace(/[٠-٩٫،]/g, (c) => map[c] ?? c).replace(/,/g, ".");
  if (clean === "") return NaN;
  return Number(clean);
}

export const todayKey = () => dateKey(new Date());
export function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(key: string, days: number): string {
  const d = new Date(key + "T12:00:00");
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

const emptyFlows = (): MethodFlows => ({ sales: 0, collections: 0, refunds: 0, suppliers: 0 });

/** حركة الفلوس من بداية يوم fromKey لنهاية يوم toKey (بتوقيت الجهاز). */
export async function loadPeriod(fromKey: string, toKey: string): Promise<PeriodData> {
  const startISO = new Date(fromKey + "T00:00:00").toISOString();
  const endISO = new Date(toKey + "T23:59:59.999").toISOString();

  const [{ data: sales }, { data: pays }, { data: rets }, { data: exps }, { data: purs }] = await Promise.all([
    supabase
      .from("sales")
      .select("paid_amount, payment_method")
      .eq("status", "completed")
      .gt("paid_amount", 0)
      .gte("created_at", startISO)
      .lte("created_at", endISO),
    supabase
      .from("payments")
      .select("amount, payment_method, supplier_id")
      .eq("status", "active")
      .gte("created_at", startISO)
      .lte("created_at", endISO),
    supabase
      .from("sale_returns")
      .select("refund_amount, refund_method")
      .gt("refund_amount", 0)
      .gte("created_at", startISO)
      .lte("created_at", endISO),
    supabase.from("expenses").select("amount").gte("expense_date", fromKey).lte("expense_date", toKey),
    supabase
      .from("purchases")
      .select("paid_amount")
      .eq("status", "completed")
      .gt("paid_amount", 0)
      .gte("created_at", startISO)
      .lte("created_at", endISO),
  ]);

  const flows: Record<ClosingMethod, MethodFlows> = { cash: emptyFlows(), instapay: emptyFlows(), wallet: emptyFlows() };
  let unknownMoved = 0;
  // طريقة غير معروفة (فواتير قديمة قبل تسجيل الطرق) بنحسبها كاش
  const slot = (m: string | null | undefined, amount: number): MethodFlows => {
    if (m === "cash" || m === "instapay" || m === "wallet") return flows[m];
    if (amount > 0) unknownMoved += amount;
    return flows.cash;
  };

  for (const s of (sales ?? []) as { paid_amount: number; payment_method: string | null }[]) {
    slot(s.payment_method, Number(s.paid_amount)).sales += Number(s.paid_amount);
  }
  for (const p of (pays ?? []) as { amount: number; payment_method: string | null; supplier_id: string | null }[]) {
    const f = slot(p.payment_method, Number(p.amount));
    if (p.supplier_id) f.suppliers += Number(p.amount);
    else f.collections += Number(p.amount);
  }
  for (const r of (rets ?? []) as { refund_amount: number; refund_method: string | null }[]) {
    slot(r.refund_method, Number(r.refund_amount)).refunds += Number(r.refund_amount);
  }

  return {
    flows,
    unknownMoved: r2(unknownMoved),
    expenses: r2(((exps ?? []) as { amount: number }[]).reduce((sum, e) => sum + Number(e.amount), 0)),
    purchasesPaid: r2(((purs ?? []) as { paid_amount: number }[]).reduce((sum, p) => sum + Number(p.paid_amount), 0)),
  };
}

/** آخر إقفال قبل تاريخ معيّن (بيتحسب منه رصيد أول المدة). */
export async function loadPreviousClosing(beforeKey: string): Promise<DayClosing | null> {
  const { data } = await supabase
    .from("day_closings")
    .select("*")
    .lt("closing_date", beforeKey)
    .order("closing_date", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as DayClosing) ?? null;
}

export async function loadClosingOn(key: string): Promise<DayClosing | null> {
  const { data } = await supabase.from("day_closings").select("*").eq("closing_date", key).limit(1);
  return ((data ?? [])[0] as DayClosing) ?? null;
}

export async function loadRecentClosings(limit = 14): Promise<DayClosing[]> {
  const { data } = await supabase.from("day_closings").select("*").order("closing_date", { ascending: false }).limit(limit);
  return (data ?? []) as DayClosing[];
}
