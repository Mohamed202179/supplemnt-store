import { brand } from "@/lib/brand";

// قوايم الأعمدة الصريحة (من غير التكلفة والربح). لما قفل التكلفة بيتفعّل على السيرفر
// `select("*")` بيفشل لأن فيه أعمدة مش مسموحة، فالواجهة بتطلب الأعمدة بالاسم.
// في الـ legacy الأعمدة دي مش كلها موجودة فبنرجع "*".
const v2 = brand.mode === "v2";

export const PRODUCT_COLS = v2
  ? "id, name, category_id, group_id, brand, flavor, size, barcode, selling_price, current_stock, min_stock, expiry_date, image_url, is_active, created_at, updated_at"
  : "*";

export const SALE_COLS = v2
  ? "id, invoice_number, customer_id, customer_name_snapshot, subtotal, discount, total, paid_amount, remaining_amount, payment_status, status, created_at, cancelled_at, payment_method, created_by, cancelled_by"
  : "*";

export const SALE_ITEM_COLS = v2
  ? "id, sale_id, product_id, product_name_snapshot, quantity, unit_price, line_total, created_at, bundle_id, bundle_name_snapshot, bundle_qty, bundle_paid"
  : "*";

// نفس القايمة من غير أعمدة الباندل: بتستخدم لو قاعدة البراند لسه ما اشتغلتش
// عليها أعمدة الباندل (provision_store / sql/24). الفاتورة بتفتح عادي من غير وسم الباندل.
export const SALE_ITEM_COLS_NO_BUNDLE = v2
  ? "id, sale_id, product_id, product_name_snapshot, quantity, unit_price, line_total, created_at"
  : "*";

export const SALE_RETURN_COLS = v2
  ? "id, return_number, sale_id, customer_id, items_value, discount_share, net_value, debt_reduction, refund_amount, refund_method, note, created_at, created_by"
  : "*";

export const SALE_RETURN_ITEM_COLS = v2
  ? "id, return_id, sale_item_id, product_id, product_name_snapshot, quantity, unit_price, line_total, created_at"
  : "*";
