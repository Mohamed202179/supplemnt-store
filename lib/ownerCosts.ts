import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";

// بيجيب سعر الشراء من الـ view بتاعة المالك (owner_product_costs).
// للمالك بيرجّع كل المنتجات، وللكاشير بيرجّع صفر صفوف (فالتكلفة بتبقى 0 عنده).
export async function fetchProductCosts(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (brand.mode !== "v2") return map;
  // من غير range: صفحة واحدة بالحجم الافتراضي (1000 صف) بدل ما نطلب 5000 صف
  // في كل فتحة داشبورد.
  const { data } = await supabase.from("owner_product_costs").select("product_id, purchase_price");
  for (const r of (data ?? []) as { product_id: string; purchase_price: number }[]) {
    map.set(r.product_id, Number(r.purchase_price));
  }
  return map;
}

// بيحط purchase_price على المنتجات (في الـ legacy العمود موجود أصلًا فمفيش حاجة بتتعمل).
export async function withProductCosts<T extends { id: string }>(products: T[]): Promise<(T & { purchase_price: number })[]> {
  if (brand.mode !== "v2") return products as (T & { purchase_price: number })[];
  const costs = await fetchProductCosts();
  return products.map((p) => ({ ...p, purchase_price: costs.get(p.id) ?? 0 }));
}
