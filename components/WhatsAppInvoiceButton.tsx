"use client";

// زرارين للفاتورة:
//   ١) «إرسال الفاتورة صورة على واتساب» — بيشارك صورة الفاتورة نفسها اللي
//      بيجهّزها lib/invoiceImage.ts عن طريق shareInvoice() بتاعة زرار «مشاركة».
//      واتساب بيستقبلها كصورة، ومفيش طريقة من الصفحة نختار منها «مستند».
//   ٢) «حفظ صورة الفاتورة كملف» — بتنزّل نفس الصورة على الجهاز، فيرفقها
//      الكاشير في واتساب من «مستند» بنفسه.
// لو الجهاز مش بيدعم مشاركة الملفات (غالبًا الكمبيوتر): الأول بيرجع للينك
// wa.me برسالة مكتوبة عشان الزرار مايبقاش بيعمل حاجة.
// مفيش API ولا مفاتيح ولا تكلفة.

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { waLink } from "@/lib/whatsapp";

function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

const BTN =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] py-3.5 text-sm font-bold text-white shadow-sm transition active:scale-[0.99] active:bg-[#1da851]";
const BTN_2 =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white py-3 text-sm font-bold text-gray-700 transition active:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200";
const CAP = "mt-1 text-center text-[11px] text-gray-400 dark:text-gray-500";

export default function WhatsAppInvoiceButton({
  phone,
  text,
  imageState,
  onShareImage,
  onSaveImage,
}: {
  phone: string | null | undefined;
  text: string;
  imageState: "preparing" | "ready" | "failed";
  onShareImage: () => void;
  onSaveImage: () => void;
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

      {/* ٢) تنزيل الصورة، للعميل اللي عايز يبعتها «مستند» من جوه واتساب */}
      {canImage && (
        <div>
          <button type="button" onClick={onSaveImage} className={BTN_2}>
            <Download className="h-4 w-4" />
            حفظ صورة الفاتورة كملف
          </button>
          <p className={CAP}>تنزل على الجهاز — ترفقها في واتساب من «مستند»</p>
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
