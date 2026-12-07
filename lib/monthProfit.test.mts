// ============================================================
// اختبار نافذة الشهر في صافي ربح الشهر (كارت الداشبورد + /reports/profit).
//
// المصروفات عمودها `date` (نص YYYY-MM-DD)، فالشهر لازم يبقى الشهر الميلادي
// المحلي: من أول يوم لآخر يوم فيه. قبل الإصلاح كان بيتقري بـ
// toISOString().slice(0, 10)، وده تاريخ UTC — في القاهرة (UTC+2 شتا / UTC+3
// صيف) بيقدّم يوم، فمصروف آخر يوم في الشهر اللي فات كان بيدخل الشهر الجديد.
//
// التشغيل من جذر المشروع:
//   TZ=Africa/Cairo node --test lib/monthProfit.test.mts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { computeMonthProfit, localDateKey } from "./monthProfitMath.ts";

// «دلوقتي» = 7 ديسمبر 2026، 1 الضهر بالتوقيت المحلي (الشهر اللي فيه المشكلة).
const NOW = new Date(2026, 11, 7, 13, 0, 0);

/** نافذة كارت الداشبورد (app/page.tsx): startOfDay ← أول الشهر ← أول الشهر اللي بعده. */
function dashboardWindow(now: Date) {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const startOfMonth = new Date(startOfDay.getFullYear(), startOfDay.getMonth(), 1);
  const end = new Date(startOfMonth.getFullYear(), startOfMonth.getMonth() + 1, 1);
  return { start: startOfMonth, end };
}

/** نافذة شاشة /reports/profit: monthStart(offset) و monthStart(offset + 1). */
function pageWindow(now: Date, offset = 0) {
  const monthStart = (o: number) => new Date(now.getFullYear(), now.getMonth() + o, 1);
  return { start: monthStart(offset), end: monthStart(offset + 1) };
}

/**
 * نفس فلتر المصروفات في lib/monthProfit.ts بالحرف:
 *   .gte("expense_date", fromKey)  و  .lt("expense_date", toKey) للشهور اللي فاتت
 *   (الشهر الحالي من غير حد أعلى، زي المبيعات والمرتجعات).
 * على عمود date المقارنة نصية: >= fromKey و < toKey.
 */
function expensesInMonth(dates: string[], start: Date, end: Date, now: Date): string[] {
  const fromKey = localDateKey(start);
  const toKey = localDateKey(end);
  const isCurrentMonth = end.getTime() > now.getTime();
  return dates.filter((d) => d >= fromKey && (isCurrentMonth || d < toKey));
}

/** الطريقة القديمة (سليلة الـ UTC) — موجودة هنا بس عشان نورّي الباج. */
function oldFromKey(start: Date): string {
  return start.toISOString().slice(0, 10);
}

const DEC = dashboardWindow(NOW);
const PAGE_DEC = pageWindow(NOW, 0);
const DEC_AS_PAST = pageWindow(new Date(2027, 0, 5, 12, 0, 0), -1);

test("نافذة ديسمبر 2026 = 2026-12-01 لحد 2026-12-31 (الحد الأعلى غير شامل: 2027-01-01)", () => {
  assert.equal(localDateKey(DEC.start), "2026-12-01");
  assert.equal(localDateKey(DEC.end), "2027-01-01");
});

test("مصروف 30 نوفمبر مستبعد من ديسمبر", () => {
  assert.deepEqual(expensesInMonth(["2026-11-30"], DEC.start, DEC.end, NOW), []);
  // القديم كان بيبدأ من 2026-11-30
  assert.equal(oldFromKey(DEC.start), "2026-11-30");
});

test("مصروف 1 ديسمبر داخل ديسمبر", () => {
  assert.deepEqual(expensesInMonth(["2026-12-01"], DEC.start, DEC.end, NOW), ["2026-12-01"]);
});

test("مصروف 31 ديسمبر داخل ديسمبر (الشهر الحالي والشهر اللي فات)", () => {
  assert.deepEqual(expensesInMonth(["2026-12-31"], DEC.start, DEC.end, NOW), ["2026-12-31"]);
  assert.deepEqual(
    expensesInMonth(["2026-12-31"], DEC_AS_PAST.start, DEC_AS_PAST.end, new Date(2027, 0, 5)),
    ["2026-12-31"]
  );
});

test("1 يناير مستبعد من ديسمبر لما ديسمبر يبقى شهر فات", () => {
  assert.deepEqual(
    expensesInMonth(["2027-01-01"], DEC_AS_PAST.start, DEC_AS_PAST.end, new Date(2027, 0, 5)),
    []
  );
});

test("نفس المشكلة في شهر فيه توقيت صيفي: أبريل 2026 = 2026-04-01 لحد 2026-04-30", () => {
  const apr = pageWindow(new Date(2026, 3, 15, 12, 0, 0), 0);
  assert.equal(localDateKey(apr.start), "2026-04-01");
  assert.equal(localDateKey(apr.end), "2026-05-01");
  assert.equal(oldFromKey(apr.start), "2026-03-31"); // القديم
  assert.deepEqual(expensesInMonth(["2026-03-31"], apr.start, apr.end, NOW), []);
  assert.deepEqual(expensesInMonth(["2026-04-30"], apr.start, apr.end, NOW), ["2026-04-30"]);
});

test("الشهور اللي فاتت: نوفمبر 2026 = 2026-11-01 لحد 2026-11-30", () => {
  const nov = pageWindow(NOW, -1);
  assert.equal(localDateKey(nov.start), "2026-11-01");
  assert.equal(localDateKey(nov.end), "2026-12-01");
  const dates = ["2026-10-31", "2026-11-01", "2026-11-29", "2026-11-30"];
  assert.deepEqual(expensesInMonth(dates, nov.start, nov.end, NOW), [
    "2026-11-01",
    "2026-11-29",
    "2026-11-30",
  ]);
});

test("حدود created_at (المبيعات والمرتجعات) لسه صح: بداية الشهر لحظة صحيحة", () => {
  // 1 ديسمبر 00:00 في القاهرة = 2026-11-30T22:00Z — يعني فاتورة 30 نوفمبر
  // الساعة 11 بالليل (21:00Z) بتفضل بره الشهر، وآخر لحظة في 31 ديسمبر جواه.
  assert.equal(DEC.start.toISOString(), "2026-11-30T22:00:00.000Z");
  assert.equal(DEC.end.toISOString(), "2026-12-31T22:00:00.000Z");
  assert.ok(new Date("2026-11-30T21:00:00.000Z").getTime() < DEC.start.getTime());
  assert.ok(new Date("2026-12-31T21:59:00.000Z").getTime() < DEC.end.getTime());
});

// ---------- الكارت = صفحة التفصيل على نفس البيانات ----------

const EXPENSE_AMOUNTS: Record<string, number> = {
  "2026-11-29": 1000,
  "2026-11-30": 7, // آخر يوم في الشهر اللي فات: هو اللي كان بيتحسب غلط
  "2026-12-01": 10,
  "2026-12-15": 20,
  "2026-12-31": 30,
};
const EXPENSE_DATES = Object.keys(EXPENSE_AMOUNTS);

function buildMonth(start: Date, end: Date, now: Date) {
  const expensesTotal = expensesInMonth(EXPENSE_DATES, start, end, now).reduce(
    (sum, d) => sum + EXPENSE_AMOUNTS[d],
    0
  );
  return computeMonthProfit({
    sales: [
      { id: "s1", invoice_number: 1, created_at: "2026-12-02T10:00:00.000Z", total: 500, discount: 0 },
      { id: "s2", invoice_number: 2, created_at: "2026-12-20T10:00:00.000Z", total: 300, discount: 0 },
    ],
    profitBySale: new Map([
      ["s1", 100],
      ["s2", 50],
    ]),
    returns: [{ sale_id: "s1", profit_reversed: 20 }],
    expensesTotal,
  });
}

test("الكارت = صفحة التفصيل: نفس المصروفات ونفس صافي الربح (ديسمبر الحالي)", () => {
  const card = buildMonth(DEC.start, DEC.end, NOW);
  const page = buildMonth(PAGE_DEC.start, PAGE_DEC.end, NOW);

  // مصروفات ديسمبر: 10 + 20 + 30 (من غير 30 نوفمبر)
  assert.equal(card.expensesTotal, 60);
  assert.equal(page.expensesTotal, 60);
  assert.equal(card.expensesTotal, page.expensesTotal);

  // 100 + 50 ربح − 20 مرتجع − 60 مصروفات
  assert.equal(card.netProfit, 70);
  assert.equal(page.netProfit, 70);
  assert.equal(card.netProfit, page.netProfit);

  // القديم كان بيدخّل 7 جنيه بتاعة 30 نوفمبر (67 بدل 60)
  const oldTotal = EXPENSE_DATES.filter((d) => d >= oldFromKey(DEC.start)).reduce(
    (sum, d) => sum + EXPENSE_AMOUNTS[d],
    0
  );
  assert.equal(oldTotal, 67);
});

test("الكارت = صفحة التفصيل كمان لما ديسمبر يبقى شهر فات", () => {
  const card = buildMonth(DEC.start, DEC.end, NOW);
  const past = buildMonth(DEC_AS_PAST.start, DEC_AS_PAST.end, new Date(2027, 0, 5));
  assert.equal(past.expensesTotal, 60);
  assert.equal(past.netProfit, card.netProfit);
});

// ============================================================
// نافذة صفحة التقارير (/reports) — نفس الباج في مكان تاني
//
// app/reports/page.tsx بيبني النافذة محليًا (بداية اليوم/الأسبوع/الشهر
// الساعة 00:00 محلي، والنهاية 23:59:59.999 محلي)، وكانت حدود المصروفات
// بتتاخد بـ startISO.slice(0, 10) / endISO.slice(0, 10) — تاريخ UTC.
// دلوقتي بتتاخد بـ localDateKey(start) / localDateKey(end) زي
// lib/monthProfit.ts.
// ============================================================

/** نفس بناء النافذة في app/reports/page.tsx. */
function reportsWindow(opts: {
  range: "today" | "week" | "month" | "custom";
  now: Date;
  customStart?: string;
  customEnd?: string;
}) {
  const now = opts.now;
  let start: Date;
  let end = new Date(now);
  end.setHours(23, 59, 59, 999);

  if (opts.range === "today") {
    start = new Date(now);
    start.setHours(0, 0, 0, 0);
  } else if (opts.range === "week") {
    start = new Date(now);
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
  } else if (opts.range === "month") {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
  } else {
    start = opts.customStart ? new Date(opts.customStart) : new Date(now.getFullYear(), now.getMonth(), 1);
    start.setHours(0, 0, 0, 0);
    if (opts.customEnd) {
      end = new Date(opts.customEnd);
      end.setHours(23, 59, 59, 999);
    }
  }
  return { start, end };
}

/** نفس فلتر المصروفات في app/reports/page.tsx بعد الإصلاح: >= startDateKey و <= endDateKey. */
function expensesInReport(dates: string[], start: Date, end: Date): string[] {
  const fromKey = localDateKey(start);
  const toKey = localDateKey(end);
  return dates.filter((d) => d >= fromKey && d <= toKey);
}

/** حدود المصروفات القديمة في نفس الصفحة (slice من الـ ISO) — للتوضيح بس. */
function oldReportKeys(start: Date, end: Date) {
  return { fromKey: start.toISOString().slice(0, 10), toKey: end.toISOString().slice(0, 10) };
}

test("تقارير — شهر ديسمبر: 30 نوفمبر مستبعد", () => {
  const { start, end } = reportsWindow({ range: "month", now: NOW });
  assert.equal(localDateKey(start), "2026-12-01");
  assert.deepEqual(expensesInReport(["2026-11-30", "2026-12-01", "2026-12-06"], start, end), [
    "2026-12-01",
    "2026-12-06",
  ]);
  // القديم كان بيبدأ من 2026-11-30 فيدخّل مصروف آخر يوم في نوفمبر
  assert.equal(oldReportKeys(start, end).fromKey, "2026-11-30");
});

test("تقارير — آخر يوم في الشهر نفسه داخل (31 ديسمبر)", () => {
  const lastDay = new Date(2026, 11, 31, 13, 0, 0);
  const { start, end } = reportsWindow({ range: "month", now: lastDay });
  assert.equal(localDateKey(start), "2026-12-01");
  assert.equal(localDateKey(end), "2026-12-31");
  assert.deepEqual(
    expensesInReport(["2026-11-30", "2026-12-30", "2026-12-31", "2027-01-01"], start, end),
    ["2026-12-30", "2026-12-31"]
  );
});

test("تقارير — شهر فات (نوفمبر 2026) صح من الطرفين", () => {
  const { start, end } = reportsWindow({
    range: "custom",
    now: NOW,
    customStart: "2026-11-01",
    customEnd: "2026-11-30",
  });
  assert.equal(localDateKey(start), "2026-11-01");
  assert.equal(localDateKey(end), "2026-11-30");
  assert.deepEqual(
    expensesInReport(["2026-10-31", "2026-11-01", "2026-11-15", "2026-11-30", "2026-12-01"], start, end),
    ["2026-11-01", "2026-11-15", "2026-11-30"]
  );
  // القديم كان بيبدأ من 2026-10-31 (آخر يوم في أكتوبر كان بيدخل نوفمبر)
  assert.equal(oldReportKeys(start, end).fromKey, "2026-10-31");
});

test("تقارير — أبريل 2026 (توقيت صيفي) صح من الطرفين", () => {
  const { start, end } = reportsWindow({
    range: "custom",
    now: NOW,
    customStart: "2026-04-01",
    customEnd: "2026-04-30",
  });
  // النافذة بتعدّي على تغيير التوقيت الصيفي (آخر جمعة في أبريل): البداية UTC+2 والنهاية UTC+3
  assert.equal(start.getTimezoneOffset(), -120);
  assert.equal(end.getTimezoneOffset(), -180);
  assert.equal(localDateKey(start), "2026-04-01");
  assert.equal(localDateKey(end), "2026-04-30");
  assert.deepEqual(expensesInReport(["2026-03-31", "2026-04-01", "2026-04-30", "2026-05-01"], start, end), [
    "2026-04-01",
    "2026-04-30",
  ]);
  assert.equal(oldReportKeys(start, end).fromKey, "2026-03-31");
});

test("تقارير — الحد الأعلى القديم كان بيطلع صح في القاهرة بالصدفة", () => {
  // النهاية 23:59:59.999 محليًا، ففي UTC+2/+3 لسه نفس اليوم في UTC. المفاتيح
  // المحلية بتشيل الاعتماد على إشارة فرق التوقيت خالص.
  const windows = [
    reportsWindow({ range: "month", now: NOW }),
    reportsWindow({ range: "custom", now: NOW, customStart: "2026-04-01", customEnd: "2026-04-30" }),
  ];
  for (const w of windows) {
    assert.equal(w.end.toISOString().slice(0, 10), localDateKey(w.end));
  }
});
