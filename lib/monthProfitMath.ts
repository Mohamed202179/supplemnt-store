// ============================================================
// حساب صافي ربح الشهر (من غير أي اتصال بقاعدة البيانات — دوال صافية).
// الفصل ده عشان الحساب يتختبر لوحده، وعشان app/page.tsx و/reports/profit
// يفضلوا على نفس التعريف.
// ============================================================

/**
 * مفتاح تاريخ محلي YYYY-MM-DD من مكوّنات التاريخ المحلي (مش من الـ ISO/UTC).
 * أعمدة `date` في الداتابيز نص يومي، فالمقارنة بيها نصية ومابتتأثرش بالتوقيت
 * الصيفي. `toISOString().slice(0, 10)` بتاخد تاريخ UTC، وفي القاهرة (UTC+2
 * وUTC+3 في الصيف) ده بيقدّم يوم، فمصروف آخر يوم في الشهر كان بيدخل الشهر اللي بعده.
 */
export function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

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
}

export interface RawSaleRow {
  id: string;
  invoice_number?: number | null;
  created_at: string;
  total?: number | null;
  discount?: number | null;
  customer_name_snapshot?: string | null;
  customers?: { name?: string | null } | null;
}

export interface RawProfitRow {
  profit?: number | null;
}

export interface RawReturnRow {
  sale_id?: string | null;
  profit_reversed?: number | null;
}

/**
 * بتحوّل صفوف الاستعلامات لأرقام الشهر.
 * `profitBySale` مفاتيحها sale_id والربح المسجّل للفاتورة.
 * `returns` هي مرتجعات الشهر (created_at جوّه الشهر).
 */
export function computeMonthProfit(args: {
  sales: RawSaleRow[];
  profitBySale: Map<string, number>;
  returns: RawReturnRow[];
  expensesTotal: number;
}): MonthProfitData {
  const { sales, profitBySale, returns, expensesTotal } = args;

  const returnsBySale = new Map<string, number>();
  let returnsProfit = 0;
  for (const r of returns) {
    const v = Number(r.profit_reversed) || 0;
    const saleId = String(r.sale_id ?? "");
    returnsProfit += v;
    if (saleId) returnsBySale.set(saleId, (returnsBySale.get(saleId) ?? 0) + v);
  }

  const invoices: InvoiceProfit[] = sales.map((s) => {
    const saleId = String(s.id);
    const profit = profitBySale.get(saleId) ?? 0;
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

  return {
    invoices,
    invoicesProfit: round2(invoicesProfit),
    returnsProfit: round2(returnsProfit),
    olderReturnsProfit: round2(olderReturnsProfit),
    expensesTotal: round2(expensesTotal),
    netProfit: round2(invoicesProfit - returnsProfit - expensesTotal),
  };
}
