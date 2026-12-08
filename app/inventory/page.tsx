"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { PRODUCT_COLS } from "@/lib/cols";
import { withProductCosts } from "@/lib/ownerCosts";
import { formatEGP, getStockStatus, Product, ProductGroup } from "@/lib/types";
import PageHeader from "@/components/PageHeader";
import StockBadge from "@/components/StockBadge";
import { useRole } from "@/components/RoleProvider";
import { ChevronLeft, ChevronUp, ChevronDown, ShoppingBag, Package } from "lucide-react";

// لا يوجد تنبيه صلاحية لمنتج مخزونه صفر (مفيش حاجة لسه موجودة تنتهي)
function ExpiryNote({ expiryDate, stock }: { expiryDate: string | null; stock: number }) {
  if (!expiryDate || Number(stock) <= 0) return null;
  const daysLeft = Math.ceil((new Date(expiryDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (daysLeft > 90) return null;
  return (
    <p className={`mt-0.5 text-xs font-semibold ${daysLeft < 0 ? "text-red-600" : "text-amber-600"}`}>
      {daysLeft < 0 ? "منتهي الصلاحية" : `ينتهي خلال ${daysLeft} يوم`}
    </p>
  );
}

export default function InventoryPage() {
  const { isOwner } = useRole(); // الكاشير مايشوفش أي أسعار شراء / تكلفة
  const [products, setProducts] = useState<Product[]>([]);
  const [groups, setGroups] = useState<ProductGroup[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "low" | "expiring" | "available">("all");
  const [loading, setLoading] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const [{ data: prods }, { data: grps }] = await Promise.all([
      (supabase as any)
        .from("products")
        .select(`${PRODUCT_COLS}, categories(name)`)
        .eq("is_active", true)
        .order("current_stock", { ascending: true }),
      supabase.from("product_groups").select("*, categories(name)").order("name"),
    ]);
    setProducts(await withProductCosts((prods ?? []) as unknown as Product[]));
    setGroups((grps ?? []) as ProductGroup[]);
    setLoading(false);
  }

  function toggleGroup(id: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function isExpiringSoon(p: Product): boolean {
    if (!p.expiry_date || Number(p.current_stock) <= 0) return false;
    const daysLeft = Math.ceil((new Date(p.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return daysLeft <= 90;
  }

  function matchesStatusFilter(p: Product): boolean {
    if (statusFilter === "all") return true;
    if (statusFilter === "expiring") return isExpiringSoon(p);
    const status = getStockStatus(p);
    if (statusFilter === "low") return status === "low" || status === "out";
    if (statusFilter === "available") return status === "available";
    return true;
  }

  const standaloneProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          !p.group_id &&
          (!search || p.name.toLowerCase().includes(search.toLowerCase())) &&
          matchesStatusFilter(p)
      ),
    [products, search, statusFilter]
  );

  const visibleGroups = useMemo(() => {
    return groups
      .map((g) => {
        const variants = products.filter((p) => p.group_id === g.id && matchesStatusFilter(p));
        const matches =
          !search ||
          g.name.toLowerCase().includes(search.toLowerCase()) ||
          variants.some((v) => v.name.toLowerCase().includes(search.toLowerCase()));
        return { group: g, variants, matches };
      })
      .filter((entry) => entry.variants.length > 0 && entry.matches);
  }, [groups, products, search, statusFilter]);

  const statusCounts = useMemo(() => {
    let low = 0;
    let expiring = 0;
    let available = 0;
    for (const p of products) {
      const status = getStockStatus(p);
      if (status === "low" || status === "out") low++;
      else if (status === "available") available++;
      if (isExpiringSoon(p)) expiring++;
    }
    return { low, expiring, available };
  }, [products]);

  const totalValue = useMemo(
    () => products.reduce((sum, p) => sum + p.current_stock * p.purchase_price, 0),
    [products]
  );

  const isEmpty = standaloneProducts.length === 0 && visibleGroups.length === 0;

  return (
    <div>
      <PageHeader
        title="المخزون"
        action={
          isOwner ? (
            <Link href="/products/new" className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-bold text-white">
              + منتج جديد
            </Link>
          ) : undefined
        }
      />

      <div className="space-y-3 p-4">
        {isOwner && (
        <div className="flex items-center justify-between rounded-2xl bg-white dark:bg-gray-900 p-4 shadow-sm dark:bg-gray-900">
          <div>
            <p className="text-xs text-gray-500 dark:text-gray-400">إجمالي قيمة المخزون (بسعر الشراء)</p>
            <p className="mt-1 text-xl font-bold text-brand-700 dark:text-brand-300">{formatEGP(totalValue)}</p>
          </div>
          <Link href="/products" className="flex shrink-0 items-center gap-1 rounded-xl bg-gray-100 dark:bg-gray-800 px-3 py-2 text-xs font-bold text-gray-700 dark:text-gray-300">
            إدارة المنتجات
            <ChevronLeft className="h-3.5 w-3.5" />
          </Link>
        </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <button
            onClick={() => setStatusFilter(statusFilter === "low" ? "all" : "low")}
            className={`rounded-xl p-2.5 text-center ${
              statusFilter === "low" ? "ring-2 ring-red-500" : ""
            } bg-red-50 dark:bg-red-500/10`}
          >
            <p className="text-lg font-bold text-red-700 dark:text-red-300">{statusCounts.low}</p>
            <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">منخفض</p>
          </button>
          <button
            onClick={() => setStatusFilter(statusFilter === "expiring" ? "all" : "expiring")}
            className={`rounded-xl p-2.5 text-center ${
              statusFilter === "expiring" ? "ring-2 ring-amber-500" : ""
            } bg-amber-50 dark:bg-amber-500/10`}
          >
            <p className="text-lg font-bold text-amber-700 dark:text-amber-300">{statusCounts.expiring}</p>
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">قريب الانتهاء</p>
          </button>
          <button
            onClick={() => setStatusFilter(statusFilter === "available" ? "all" : "available")}
            className={`rounded-xl p-2.5 text-center ${
              statusFilter === "available" ? "ring-2 ring-green-500" : ""
            } bg-green-50 dark:bg-green-500/10`}
          >
            <p className="text-lg font-bold text-green-700 dark:text-green-300">{statusCounts.available}</p>
            <p className="text-[11px] font-semibold text-green-600 dark:text-green-400">متوفر</p>
          </button>
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث عن منتج..."
          className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-3 text-sm shadow-sm focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        />

        {loading ? (
          <p className="py-10 text-center text-sm text-gray-400 dark:text-gray-500 dark:text-gray-400 dark:text-gray-500">جارِ التحميل...</p>
        ) : isEmpty ? (
          <div className="py-10 text-center">
            <p className="text-sm text-gray-400 dark:text-gray-500 dark:text-gray-400 dark:text-gray-500">لا توجد منتجات بعد</p>
            <Link href="/products/new" className="mt-3 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white">
              + إضافة أول منتج
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {visibleGroups.map(({ group, variants }) => {
              const expanded = expandedGroups.has(group.id);
              const totalStock = variants.reduce((sum, v) => sum + v.current_stock, 0);
              const groupValue = variants.reduce((sum, v) => sum + v.current_stock * v.purchase_price, 0);
              return (
                <div key={group.id} className="rounded-2xl bg-white dark:bg-gray-900 shadow-sm">
                  <button onClick={() => toggleGroup(group.id)} className="flex w-full items-center gap-3 p-3 text-right">
                    {group.image_url ? (
                      <img
                        src={group.image_url}
                        alt={group.name}
                        className="h-14 w-14 shrink-0 rounded-xl border border-gray-100 dark:border-gray-800 object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-gray-800 text-gray-300 dark:text-gray-600">
                        <ShoppingBag className="h-6 w-6" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-gray-900 dark:text-gray-100">{group.name}</p>
                      <p className="text-xs text-gray-400 dark:text-gray-500">{variants.length} طعم/حجم</p>
                      <div className="mt-1 flex gap-3 text-xs">
                        <span className="text-gray-500 dark:text-gray-400 dark:text-gray-500">
                          إجمالي الكمية: <b className="text-gray-800 dark:text-gray-200">{totalStock}</b>
                        </span>
                        {isOwner && <span className="font-bold text-brand-700 dark:text-brand-300">{formatEGP(groupValue)}</span>}
                      </div>
                    </div>
                    <span className="shrink-0 text-gray-300 dark:text-gray-600">
                      {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </span>
                  </button>

                  {expanded && (
                    <div className="space-y-2 border-t border-gray-100 dark:border-gray-800 p-3">
                      {variants.map((p) => (
                        <Link
                          key={p.id}
                          href={`/inventory/${p.id}`}
                          className="block rounded-xl bg-gray-50 dark:bg-gray-800 p-3 active:bg-gray-100 dark:active:bg-gray-700"
                        >
                          <div className="flex items-start gap-3">
                            {p.image_url ? (
                              <img
                                src={p.image_url}
                                alt={p.flavor ?? ""}
                                className="h-11 w-11 shrink-0 rounded-lg border border-gray-100 dark:border-gray-700 object-cover"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white dark:bg-gray-900 text-gray-300 dark:text-gray-600">
                                <Package className="h-5 w-5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-sm font-bold text-gray-800 dark:text-gray-200">
                                  {p.flavor || "-"} {p.size ? `· ${p.size}` : ""}
                                </p>
                                <StockBadge status={getStockStatus(p)} />
                              </div>
                              <ExpiryNote expiryDate={p.expiry_date} stock={p.current_stock} />
                            </div>
                          </div>
                          <div className={`mt-2 grid gap-2 text-center text-xs ${isOwner ? "grid-cols-2" : "grid-cols-1"}`}>
                            <div className="rounded-lg bg-white dark:bg-gray-900 py-1.5">
                              <p className="text-gray-400 dark:text-gray-500">الكمية</p>
                              <p className="mt-0.5 font-bold text-gray-800 dark:text-gray-200">{p.current_stock}</p>
                            </div>
                            {isOwner && (
                              <div className="rounded-lg bg-white dark:bg-gray-900 py-1.5">
                                <p className="text-gray-400 dark:text-gray-500">الإجمالي (تكلفة)</p>
                                <p className="mt-0.5 font-bold text-brand-700 dark:text-brand-300">
                                  {formatEGP(p.current_stock * p.purchase_price)}
                                </p>
                              </div>
                            )}
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {standaloneProducts.map((p) => (
              <Link
                key={p.id}
                href={`/inventory/${p.id}`}
                className="block rounded-2xl bg-white dark:bg-gray-900 p-3 shadow-sm active:bg-gray-50 dark:bg-gray-800"
              >
                <div className="flex items-start gap-3">
                  {p.image_url ? (
                    <img
                      src={p.image_url}
                      alt={p.name}
                      className="h-14 w-14 shrink-0 rounded-xl border border-gray-100 dark:border-gray-800 object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-gray-800 text-gray-300 dark:text-gray-600">
                      <Package className="h-6 w-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate font-bold text-gray-900 dark:text-gray-100">{p.name}</p>
                      <StockBadge status={getStockStatus(p)} />
                    </div>
                    <p className="text-xs text-gray-400 dark:text-gray-500">
                      {p.brand || "-"} {p.flavor ? `· ${p.flavor}` : ""} {p.size ? `· ${p.size}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 dark:text-gray-500">{p.categories?.name || "بدون تصنيف"}</p>
                    <ExpiryNote expiryDate={p.expiry_date} stock={p.current_stock} />
                  </div>
                </div>
                <div className={`mt-2 grid gap-2 border-t border-gray-100 dark:border-gray-800 pt-2 text-center text-xs ${isOwner ? "grid-cols-3" : "grid-cols-2"}`}>
                  <div className="rounded-lg bg-gray-50 dark:bg-gray-800 py-2">
                    <p className="text-gray-400 dark:text-gray-500">الكمية</p>
                    <p className="mt-0.5 font-bold text-gray-800 dark:text-gray-200">{p.current_stock}</p>
                  </div>
                  <div className="rounded-lg bg-gray-50 dark:bg-gray-800 py-2">
                    <p className="text-gray-400 dark:text-gray-500">الحد الأدنى</p>
                    <p className="mt-0.5 font-bold text-gray-800 dark:text-gray-200">{p.min_stock}</p>
                  </div>
                  {isOwner && (
                    <div className="rounded-lg bg-gray-50 dark:bg-gray-800 py-2">
                      <p className="text-gray-400 dark:text-gray-500">الإجمالي (سعر الشراء)</p>
                      <p className="mt-0.5 font-bold text-brand-700 dark:text-brand-300">{formatEGP(p.current_stock * p.purchase_price)}</p>
                    </div>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
