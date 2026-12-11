// ============================================================
// لينك واتساب للفاتورة — الطريقة المجانية: wa.me برسالة جاهزة.
// مفيش API ولا مفاتيح ولا تكلفة: الكاشير بيضغط، واتساب بيفتح على رقم العميل
// والرسالة مكتوبة، وهو بس بيضغط إرسال.
//
// wa.me بيقبل أرقام دولية بأرقام إنجليزي بس. أرقام عملائنا متخزنة محلية
// (01012345678)، فبنحوّلها: نشيل الصفر ونحط كود الدولة 20.
// لو الرقم مش صالح للواتساب بنرجّع نص فاضي، والشاشة بتقول للكاشير إن مفيش رقم
// بدل ما تفتح لينك مش شغال.
// ============================================================

const EG = "20";

// موبايل مصري بعد كود الدولة: 2010 / 2011 / 2012 / 2015 + 8 أرقام.
// الأرقام الأرضية مش بتتشال لأنها مفيهاش واتساب.
const EG_MOBILE = /^201[0125]\d{8}$/;

/**
 * رقم دولي جاهز للواتساب (أرقام إنجليزي بس)، أو "" لو الرقم مش صالح.
 * "+20 101 234 5678" و "00201012345678" و "01012345678" كلهم → "201012345678".
 */
export function waNumber(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  let digits = text.replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) digits = digits.slice(2); // مفتاح دولي مكتوب 00
  if (digits.startsWith("0")) digits = EG + digits.slice(1); // رقم مصري محلي
  else if (!digits.startsWith(EG) && /^1[0125]\d{8}$/.test(digits)) digits = EG + digits; // 1012345678

  if (digits.startsWith(EG)) return EG_MOBILE.test(digits) ? digits : "";
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}

/** لينك wa.me برسالة جاهزة، أو "" لو مفيش رقم صالح. */
export function waLink(raw: string | null | undefined, text?: string): string {
  const digits = waNumber(raw);
  if (!digits) return "";
  return text ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/${digits}`;
}
