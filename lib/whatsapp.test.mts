// ============================================================
// اختبار تحويل رقم العميل للينك واتساب.
//
// التشغيل من جذر المشروع:
//   node --test lib/whatsapp.test.mts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { waLink, waNumber } from "./whatsapp.ts";

test("رقم مصري محلي: الصفر بيتشال وكود الدولة 20 بيتحط", () => {
  assert.equal(waNumber("01012345678"), "201012345678");
  assert.equal(waNumber("01112345678"), "201112345678");
  assert.equal(waNumber("01212345678"), "201212345678");
  assert.equal(waNumber("01512345678"), "201512345678");
});

test("نفس الرقم مكتوب بأشكال مختلفة بيطلع نفس الليّنك", () => {
  for (const raw of [
    "01012345678",
    "0101 234 5678",
    "0101-234-5678",
    "+201012345678",
    "+20 101 234 5678",
    "00201012345678",
    "201012345678",
    "1012345678",
    "  01012345678  ",
  ]) {
    assert.equal(waNumber(raw), "201012345678", `الرقم: ${raw}`);
  }
});

test("أرقام دولية برة مصر بتفضل زي ما هي", () => {
  assert.equal(waNumber("+971501234567"), "971501234567");
  assert.equal(waNumber("+44 7700 900123"), "447700900123");
});

test("رقم مش صالح: بنرجّع فاضي بدل لينك بايظ", () => {
  assert.equal(waNumber(null), "");
  assert.equal(waNumber(undefined), "");
  assert.equal(waNumber(""), "");
  assert.equal(waNumber("   "), "");
  assert.equal(waNumber("مش رقم"), "");
  assert.equal(waNumber("12345"), ""); // قصير أوي
  assert.equal(waNumber("0223456789"), ""); // أرضي: مفيش واتساب
  assert.equal(waNumber("0101234"), ""); // موبايل ناقص
  assert.equal(waNumber("2010123456789"), ""); // زيادة رقم
});

test("اللينك بيشيل الرقم والرسالة بالترميز الصح", () => {
  assert.equal(
    waLink("01012345678", "فاتورة رقم 12\nشكرًا"),
    "https://wa.me/201012345678?text=%D9%81%D8%A7%D8%AA%D9%88%D8%B1%D8%A9%20%D8%B1%D9%82%D9%85%2012%0A%D8%B4%D9%83%D8%B1%D9%8B%D8%A7"
  );
  assert.equal(waLink("01012345678"), "https://wa.me/201012345678");
});

test("من غير رقم صالح: مفيش لينك خالص", () => {
  assert.equal(waLink(null, "فاتورة"), "");
  assert.equal(waLink("0223456789", "فاتورة"), "");
});
