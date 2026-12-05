// ============================================================
// العمليات المالية للبراندات من نوع "v2": كل عملية = استدعاء دالة واحدة في قاعدة
// البيانات (Transaction واحدة، قفل للصفوف، فحص صلاحيات). مش بتستخدم في Daily Dose.
// ============================================================
import { supabase } from "@/lib/supabase/client";
import type { Member } from "@/lib/staffApi";

/** رسالة مناسبة للعرض. رسائل RAISE EXCEPTION من القاعدة (P0001) عربي جاهز؛ غيرها عام. */
export function opError(e: unknown): string {
  const err = e as { code?: string; message?: string } | null;
  if (err?.code === "P0001" && err.message) return err.message;
  return "حدث خطأ غير متوقع، حاول مرة أخرى";
}

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const ops = {
  createSale: (a: {
    customerId: string | null;
    walkInName: string;
    items: { product_id: string; quantity: number }[];
    discount: number;
    paid: number;
    createdAt: string;
    paymentMethod?: string | null;
  }) =>
    rpc<string>("create_sale", {
      p_customer_id: a.customerId,
      p_walk_in_name: a.walkInName,
      p_items: a.items,
      p_discount: a.discount,
      p_paid: a.paid,
      p_created_at: a.createdAt,
      p_payment_method: a.paymentMethod ?? null,
    }),

  cancelSale: (saleId: string) => rpc("cancel_sale", { p_sale_id: saleId }),

  createSaleReturn: (saleId: string, items: { sale_item_id: string; quantity: number }[], note: string | null, refundMethod: string | null) =>
    rpc<string>("create_sale_return", {
      p_sale_id: saleId,
      p_items: items,
      p_note: note,
      p_refund_method: refundMethod,
    }),

  createPurchase: (a: {
    supplierId: string | null;
    items: { product_id: string; quantity: number; unit_cost: number }[];
    discount: number;
    paid: number;
  }) =>
    rpc<string>("create_purchase", {
      p_supplier_id: a.supplierId,
      p_items: a.items,
      p_discount: a.discount,
      p_paid: a.paid,
    }),

  cancelPurchase: (purchaseId: string) => rpc("cancel_purchase", { p_purchase_id: purchaseId }),

  adjustStock: (productId: string, target: number, reason: string | null) =>
    rpc("adjust_stock", { p_product_id: productId, p_target: target, p_reason: reason }),

  customerPayment: (customerId: string, amount: number, note: string | null = null, method: string | null = null) =>
    rpc<string>("record_customer_payment", { p_customer_id: customerId, p_amount: amount, p_note: note, p_method: method }),

  listMembers: () => rpc<Member[]>("list_members", {}),
  addMember: (email: string, role: "owner" | "cashier", fullName: string | null) =>
    rpc<string>("add_member", { p_email: email, p_role: role, p_full_name: fullName }),
  updateMember: (userId: string, role: "owner" | "cashier", fullName: string | null, active: boolean) =>
    rpc("update_member", { p_user_id: userId, p_role: role, p_full_name: fullName, p_active: active }),
  saveDayClosing: (date: string, lines: unknown[], note: string | null) =>
    rpc<string>("save_day_closing", { p_date: date, p_lines: lines, p_note: note }),
  addCustomerDebt: (a: {
    customerId: string | null;
    amount: number;
    note?: string | null;
    newName?: string | null;
    newPhone?: string | null;
    date?: string | null; // YYYY-MM-DD (اختياري)
  }) =>
    rpc<{ customer_id: string; debt_id: string; created_customer: boolean }>("add_customer_debt", {
      p_customer_id: a.customerId,
      p_amount: a.amount,
      p_note: a.note ?? null,
      p_new_name: a.newName ?? null,
      p_new_phone: a.newPhone ?? null,
      p_date: a.date || null,
    }),
  cancelCustomerDebt: (debtId: string) => rpc("cancel_customer_debt", { p_debt_id: debtId }),
  cancelPayment: (paymentId: string) => rpc("cancel_payment", { p_payment_id: paymentId }),
  supplierPayment: (supplierId: string, amount: number, note: string | null = null, method: string | null = null) =>
    rpc<string>("record_supplier_payment", { p_supplier_id: supplierId, p_amount: amount, p_note: note, p_method: method }),
  // طلبات الموقع (web orders): نفس دوال الموقع، بجلسة المالك جوه الـ POS.
  webOrdersList: (state: string | null = null) => rpc<unknown[]>("web_orders_list", { p_limit: 200, p_state: state }),
  webOrderSetState: (orderId: string, state: string, reference: string | null = null) =>
    rpc<{ order_id: string; state: string }>("web_order_set_state", {
      p_order_id: orderId,
      p_state: state,
      p_payment_reference: reference,
    }),
};
