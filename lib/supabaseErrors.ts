"use client";

// أخطاء PostgREST اللي معناها «الدالة/الجدول لسه مش موجود في القاعدة»
// (يعني ملف الـ SQL بتاع الميزة لسه ما اتشغّلش على المشروع ده).
export function isMissingFn(e: unknown): boolean {
  const err = e as { code?: string; message?: string; details?: string } | null;
  const text = `${err?.message ?? ""} ${err?.details ?? ""}`.toLowerCase();
  return (
    err?.code === "PGRST202" ||
    text.includes("could not find the function") ||
    text.includes("schema cache")
  );
}
