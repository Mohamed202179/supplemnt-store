// ============================================================
// صافي ربح الشهر: مصدر واحد للحساب.
//
// كارت «صافي ربح الشهر» في الداشبورد بيحسب:
//   ربح الفواتير (sales.profit / owner_sale_costs.profit)
//   − الربح اللي اتلغى بالمرتجعات اللي اتسجلت في الشهر (owner_return_costs.profit_reversed)
//   − مصروفات الشهر (expenses.expense_date)
//
// الشاشة دي بتستخدم نفس الاستعلامات بنفس الفلاتر بالظبط، عشان مجموع الصفحة
// يطلع نفس رقم الكارت بالقرش. أي تغيير في تعريف الربح لازم يتعمل هنا وفي
// app/page.tsx مع بعض.
// ============================================================
import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";
import { SALE_COLS } from "@/lib/cols";

/** تقريب للقرش (٢ خانة). كل قيم الداتابيز numeric(12,2) فأي جمع ليها بيفضل بالقروش. */
export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export interface InvoiceProfit {
  saleId: string;
  invoiceNumber: number | null;
  createdAt: string;
  customerName: string;
  total: number;
  discount: number;
  profit: number; // ربح الفاتورة زي ما هو مسجّل (بعد خصم الفاتورة)
  returnsProfit: number; // الربح اللي اتلغى بمرتجعات الشهر على الفاتورة دي
  net: number; // profit − returnsProfit
}

export interface MonthProfitData {
  invoices: InvoiceProfit[];
  invoicesProfit: number; // مجموع ربح فواتير الشهر
  returnsProfit: number; // مجموع الربح الملغي بمرتجعات الشهر (كل الفواتير)
  olderReturnsProfit: number; // الجزء الخاص بفواتير من شهور سابقة
  expensesTotal: number;
  netProfit: number; // = رقم الكارت
  returnsTracked: boolean; // false في الـ legacy (مفيش view للمرتجعات)
}

/** بداية الشهر وبداية الشهر اللي بعده، بإزاحة بالشهور (0 = الشهر الحالي). */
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
  // المصروفات بتتقري بـ slice(0,10) من الـ ISO — نفس اللي كارت الداشبورد بيعمله
  // بالحرف (ده بيقدّم يوم في التوقيت بتاعنا، ولازم يتصلّح في الاتنين مع بعض لو
  // اتصلّح).
  const startDate = startISO.slice(0, 10);
  const endDate = endISO.slice(0, 10);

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

  const profitById = new Map<string, number>();
  for (const r of profitRows) {
    const id = String(r[profitIdCol] ?? "");
    if (id) profitById.set(id, Number(r.profit) || 0);
  }

  const returnsBySale = new Map<string, number>();
  let returnsProfit = 0;
  for (const r of returnRows) {
    const v = Number(r.profit_reversed) || 0;
    const saleId = String(r.sale_id ?? "");
    returnsProfit += v;
    if (saleId) returnsBySale.set(saleId, (returnsBySale.get(saleId) ?? 0) + v);
  }

  const invoices: InvoiceProfit[] = saleRows.map((s: any) => {
    const saleId = String(s.id);
    const profit = profitById.get(saleId) ?? 0;
    const returnsProfitForSale = returnsBySale.get(saleId) ?? 0;
    return {
      saleId,
      invoiceNumber: s.invoice_number ?? null,
      createdAt: s.created_at,
      customerName: s.customers?.name ?? s.customer_name_snapshot ?? "عميل نقدي",
      total: Number(s.total) || 0,
      discount: Number(s.discount) || 0,
      profit,
      returnsProfit: returnsProfitForSale,
      net: profit - returnsProfitForSale,
    };
  });

  const inMonth = new Set(invoices.map((i) => i.saleId));
  let olderReturnsProfit = 0;
  for (const [saleId, v] of returnsBySale) {
    if (!inMonth.has(saleId)) olderReturnsProfit += v;
  }

  const invoicesProfit = invoices.reduce((sum, i) => sum + i.profit, 0);
  const expensesTotal = expenseRows.reduce((sum, e: any) => sum + (Number(e.amount) || 0), 0);
  const netProfit = invoicesProfit - returnsProfit - expensesTotal;

  return {
    invoices,
    invoicesProfit: round2(invoicesProfit),
    returnsProfit: round2(returnsProfit),
    olderReturnsProfit: round2(olderReturnsProfit),
    expensesTotal: round2(expensesTotal),
    netProfit: round2(netProfit),
    returnsTracked: returnRows.length > 0 || brand.mode === "v2",
  };
}
