// ============================================================
// صافي ربح الشهر: الاستعلامات (مصدر واحد).
//
// كارت «صافي ربح الشهر» في الداشبورد و شاشة /reports/profit بيستخدموا
// fetchMonthProfit دي، عشان رقم الكارت = مجموع شاشة التفصيل بالقرش.
//
// التعريف (نفس تعريف الكارت من الأول):
//   ربح الفواتير (sales.profit / owner_sale_costs.profit)
//   − الربح اللي اتلغى بمرتجعات اتسجلت في الشهر (owner_return_costs.profit_reversed)
//   − مصروفات الشهر (expenses.expense_date)
// ============================================================
import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";
import { SALE_COLS } from "@/lib/cols";
import {
  computeMonthProfit,
  localDateKey,
  MonthProfitData,
  round2,
} from "@/lib/monthProfitMath";

export { round2 };
export type { InvoiceProfit, MonthProfitData } from "@/lib/monthProfitMath";

/** بداية الشهر بإزاحة بالشهور (0 = الشهر الحالي). */
export function monthStart(offset = 0): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + offset, 1);
}

const PAGE = 1000;

// Supabase بيرجّع 1000 صف كحد أقصى للطلب الواحد، فبنلف على الصفحات.
async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await build(from, from + PAGE - 1);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * بيانات الشهر. `end` (بداية الشهر اللي بعده) بتتطبق على الشهور اللي فاتت،
 * أما الشهر الحالي فبنجيب من غير حد أعلى — بالظبط زي كارت الداشبورد.
 */
export async function fetchMonthProfit(start: Date, end: Date): Promise<MonthProfitData> {
  const startISO = start.toISOString();
  const endISO = end.toISOString();
  const isCurrentMonth = end.getTime() > Date.now();
  // المصروفات عمودها `date` نصي (YYYY-MM-DD)، فبنقارن بمفاتيح تاريخ محلية:
  // startDate = أول يوم في الشهر، و endDate = أول يوم الشهر اللي بعده (غير
  // شامل، يعني لحد آخر يوم في الشهر نفسه). المقارنة نصية على عمود date
  // فمفيش أي انزياح من التوقيت الصيفي (مصر UTC+2 شتا وUTC+3 صيف).
  const startDate = localDateKey(start);
  const endDate = localDateKey(end);

  const costSalesTable = brand.mode === "v2" ? "owner_sale_costs" : "sales";
  const profitIdCol = brand.mode === "v2" ? "sale_id" : "id";

  const [profitRows, saleRows, returnRows, expenseRows] = await Promise.all([
    fetchAll<any>((from, to) => {
      let q = supabase
        .from(costSalesTable)
        .select(`${profitIdCol}, profit`)
        .eq("status", "completed")
        .gte("created_at", startISO);
      if (!isCurrentMonth) q = q.lt("created_at", endISO);
      return q.range(from, to) as any;
    }),
    fetchAll<any>((from, to) => {
      let q = supabase
        .from("sales")
        .select(`${SALE_COLS}, customers(name)`)
        .eq("status", "completed")
        .gte("created_at", startISO);
      if (!isCurrentMonth) q = q.lt("created_at", endISO);
      return q.order("created_at", { ascending: true }).range(from, to) as any;
    }),
    // في الـ legacy الـ view مش موجودة، فبترجع خطأ ومفيش صفوف — نفس اللي بيحصل في الكارت.
    fetchAll<any>((from, to) => {
      let q = supabase
        .from("owner_return_costs")
        .select("sale_id, profit_reversed")
        .eq("sale_status", "completed")
        .gte("created_at", startISO);
      if (!isCurrentMonth) q = q.lt("created_at", endISO);
      return q.range(from, to) as any;
    }),
    fetchAll<any>((from, to) => {
      let q = supabase
        .from("expenses")
        .select("amount")
        .gte("expense_date", startDate);
      if (!isCurrentMonth) q = q.lt("expense_date", endDate);
      return q.range(from, to) as any;
    }),
  ]);

  const profitBySale = new Map<string, number>();
  for (const r of profitRows) {
    const id = String(r[profitIdCol] ?? "");
    if (id) profitBySale.set(id, Number(r.profit) || 0);
  }

  const expensesTotal = expenseRows.reduce(
    (sum, e: any) => sum + (Number(e.amount) || 0),
    0
  );

  return computeMonthProfit({
    sales: saleRows as any,
    profitBySale,
    returns: returnRows as any,
    expensesTotal,
  });
}
