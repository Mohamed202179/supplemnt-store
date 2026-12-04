"use client";

import { useMemo, useState } from "react";
import { ops, opError } from "@/lib/ops";
import { Customer, formatEGP } from "@/lib/types";
import { parseNum } from "@/lib/dayClosing";
import { Search, X } from "lucide-react";

const inputCls =
  "w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100";

export interface AddDebtResult {
  customerId: string;
  customerName: string;
  createdCustomer: boolean;
  amount: number;
}

// إضافة مديونية على عميل من غير عملية بيع (دين قديم / سلفة).
// - عميل مسجّل: بتدوّر عليه بالاسم أو الرقم وتختاره.
// - عميل جديد: بتكتب اسمه (ورقمه) وبيتسجّل في العملاء تلقائيًا مع المديونية.
// - fixedCustomer: لو الفورم مفتوح من صفحة عميل معيّن (مفيش اختيار).
export default function AddDebtForm({
  customers = [],
  fixedCustomer,
  onDone,
  onCancel,
}: {
  customers?: Customer[];
  fixedCustomer?: Customer;
  onDone: (r: AddDebtResult) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Customer | null>(fixedCustomer ?? null);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return customers
      .filter((c) => c.name.toLowerCase().includes(q) || (c.phone ?? "").includes(q))
      .slice(0, 6);
  }, [customers, search]);

  const today = useMemo(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const value = parseNum(amount);
    if (!value || Number.isNaN(value) || value <= 0) return setError("أدخل مبلغًا صحيحًا");

    const isNew = !fixedCustomer && mode === "new";
    if (isNew && !newName.trim()) return setError("اكتب اسم العميل");
    if (!isNew && !picked) return setError("اختار العميل الأول");

    const who = isNew ? newName.trim() : picked!.name;
    if (!window.confirm(`إضافة مديونية ${formatEGP(value)} على ${who}${isNew ? " (عميل جديد)" : ""}؟`)) return;

    setSaving(true);
    try {
      const res = await ops.addCustomerDebt({
        customerId: isNew ? null : picked!.id,
        amount: value,
        note: note.trim() || null,
        newName: isNew ? newName.trim() : null,
        newPhone: isNew ? newPhone.trim() || null : null,
        date: date || null,
      });
      onDone({ customerId: res.customer_id, customerName: who, createdCustomer: res.created_customer, amount: value });
    } catch (err) {
      setError(opError(err));
    }
    setSaving(false);
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">إضافة مديونية</h2>
          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            من غير عملية بيع (دين قديم أو سلفة). بتتحط على رصيد العميل بس، ومش بتدخل في المبيعات ولا الأرباح.
          </p>
        </div>
        <button type="button" onClick={onCancel} aria-label="إغلاق" className="text-gray-400">
          <X className="h-4 w-4" />
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 p-2.5 text-center text-xs font-semibold text-red-600 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </div>
      )}

      {!fixedCustomer && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {(["existing", "new"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-xl border-2 py-2 text-xs font-bold ${
                  mode === m
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-gray-200 text-gray-700 dark:border-gray-700 dark:text-gray-200"
                }`}
              >
                {m === "existing" ? "عميل مسجّل" : "عميل جديد"}
              </button>
            ))}
          </div>

          {mode === "existing" ? (
            picked ? (
              <div className="flex items-center justify-between rounded-xl bg-brand-50 p-3 text-sm dark:bg-brand-600/20">
                <div className="min-w-0">
                  <p className="truncate font-bold text-gray-900 dark:text-gray-100">{picked.name}</p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    {picked.phone || "بدون رقم"} · الرصيد الحالي {formatEGP(picked.current_debt)}
                  </p>
                </div>
                <button type="button" onClick={() => setPicked(null)} className="shrink-0 text-xs font-bold text-brand-700 dark:text-brand-300">
                  تغيير
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-gray-400" />
                  <input
                    className={`${inputCls} ps-9`}
                    placeholder="ابحث بالاسم أو رقم الهاتف..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                {search.trim() && matches.length === 0 && (
                  <p className="text-center text-xs text-gray-400 dark:text-gray-500">
                    مفيش عميل بالاسم ده.{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("new");
                        setNewName(search.trim());
                      }}
                      className="font-bold text-brand-700 dark:text-brand-300"
                    >
                      سجّله كعميل جديد
                    </button>
                  </p>
                )}
                {matches.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setPicked(c);
                      setSearch("");
                    }}
                    className="flex w-full items-center justify-between rounded-xl border border-gray-100 px-3 py-2 text-start text-sm active:bg-gray-50 dark:border-gray-800 dark:active:bg-gray-800"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-gray-900 dark:text-gray-100">{c.name}</span>
                      <span className="block text-[11px] text-gray-400 dark:text-gray-500">{c.phone || "بدون رقم"}</span>
                    </span>
                    <span className={`shrink-0 text-xs font-bold ${c.current_debt > 0 ? "text-red-600" : "text-gray-400"}`}>
                      {formatEGP(c.current_debt)}
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-2">
              <input className={inputCls} placeholder="اسم العميل *" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <input
                className={inputCls}
                placeholder="رقم الهاتف (اختياري)"
                inputMode="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
              />
              <p className="text-[11px] text-gray-400 dark:text-gray-500">هيتسجّل في قايمة العملاء تلقائيًا.</p>
            </div>
          )}
        </>
      )}

      {fixedCustomer && (
        <p className="rounded-xl bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-200">
          العميل: <span className="font-bold">{fixedCustomer.name}</span> · الرصيد الحالي {formatEGP(fixedCustomer.current_debt)}
        </p>
      )}

      <input
        className={inputCls}
        inputMode="decimal"
        placeholder="مبلغ المديونية *"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400">
        تاريخ المديونية (اختياري، لو قديمة)
        <input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      <input className={inputCls} placeholder="ملاحظة (اختياري): سلفة، دين قديم..." value={note} onChange={(e) => setNote(e.target.value)} />

      <button
        type="submit"
        disabled={saving}
        className="w-full rounded-xl bg-brand-600 py-3 text-sm font-bold text-white disabled:opacity-60"
      >
        {saving ? "جارِ الحفظ..." : "إضافة المديونية"}
      </button>
    </form>
  );
}
