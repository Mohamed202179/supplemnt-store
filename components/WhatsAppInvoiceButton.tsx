"use client";

// زرار واحد للفاتورة: «إرسال الفاتورة صورة على واتساب» — بيشارك صورة
// الفاتورة نفسها اللي بيجهّزها lib/invoiceImage.ts عن طريق shareInvoice()
// بتاعة زرار «مشاركة». واتساب بيستقبلها كصورة، والكاشير بيختار الشات.
// لو الجهاز مش بيدعم مشاركة الملفات (غالبًا الكمبيوتر): بيرجع للينك wa.me
// برسالة مكتوبة عشان الزرار مايبقاش بيعمل حاجة.
// مفيش API ولا مفاتيح ولا تكلفة.

import { useEffect, useState } from "react";
import { waLink } from "@/lib/whatsapp";
import WhatsAppGlyph from "@/components/WhatsAppIcon";

const BTN =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] py-3.5 text-sm font-bold text-white shadow-sm transition active:scale-[0.99] active:bg-[#1da851]";
const CAP = "mt-1 text-center text-[11px] text-gray-400 dark:text-gray-500";

export default function WhatsAppInvoiceButton({
  phone,
  text,
  imageState,
  onShareImage,
}: {
  phone: string | null | undefined;
  text: string;
  imageState: "preparing" | "ready" | "failed";
  onShareImage: () => void;
}) {
  const href = waLink(phone, text);
  // هل الجهاز بيعرف يشارك ملفات؟ (الموبايل: أيوه، الكمبيوتر: غالبًا لأ)
  const [fileShare, setFileShare] = useState(false);

  useEffect(() => {
    try {
      const probe = new File([new Uint8Array([0])], "invoice.png", { type: "image/png" });
      setFileShare(!!(navigator.canShare && navigator.canShare({ files: [probe] })));
    } catch {
      setFileShare(false);
    }
  }, []);

  const canImage = imageState !== "failed";

  return (
    <div className="space-y-2">
      {/* ١) مشاركة الصورة على واتساب (نفس مسار زرار «مشاركة») */}
      {canImage && fileShare && (
        <div>
          <button type="button" onClick={onShareImage} className={BTN}>
            <WhatsAppGlyph className="h-5 w-5" />
            إرسال الفاتورة صورة على واتساب
          </button>
          <p className={CAP}>
            {imageState === "preparing" ? "جارِ تجهيز صورة الفاتورة…" : "تفتح قايمة المشاركة — اختار واتساب"}
          </p>
        </div>
      )}
      {!canImage && href && (
        <div>
          <a href={href} target="_blank" rel="noopener noreferrer" className={BTN}>
            <WhatsAppGlyph className="h-5 w-5" />
            إرسال الفاتورة على واتساب
          </a>
          <p className={CAP}>تعذّر تجهيز صورة الفاتورة — هيفتح واتساب برسالة مكتوبة، اضغط إرسال</p>
        </div>
      )}
      {!fileShare && canImage && href && (
        <div>
          <a href={href} target="_blank" rel="noopener noreferrer" className={BTN}>
            <WhatsAppGlyph className="h-5 w-5" />
            إرسال الفاتورة نص على واتساب
          </a>
          <p className={CAP}>الجهاز ده مش بيشارك صور — الرسالة بتتبعت مكتوبة على رقم العميل</p>
        </div>
      )}

      {!canImage && !href && (
        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-3 py-2.5 text-center dark:border-gray-700 dark:bg-gray-900">
          <p className="text-sm font-bold text-gray-700 dark:text-gray-200">مفيش رقم واتساب للعميل</p>
          <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
            وتعذّر تجهيز صورة الفاتورة على الجهاز ده — جرّب من الموبايل
          </p>
        </div>
      )}
    </div>
  );
}
