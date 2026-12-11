// ============================================================
// اختبار قرار "النسخة قديمة وغلط" وأسماء النسخ.
//
// التشغيل من جذر المشروع:
//   node --test lib/imageVariants.test.mts
//
// الأرقام الحقيقية دي من bucket المنتجات (ديلي دوز) بعد أول تشغيل:
// نسخة PNG اسمها .webp حجمها 276,156 بايت والأصل 73,703 بايت.
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { isStaleCopy, shouldWriteCopy, sniffImageFormat, variantName } from "./imageVariants.ts";

test("PNG متسمّي webp بيتشال حتى لو حجمه مش معروف", () => {
  assert.equal(isStaleCopy({ size: null, mime: "image/png" }, 73703), true);
  assert.equal(isStaleCopy({ size: 276156, mime: "image/png" }, 73703), true);
});

test("نسخة PNG أكبر من الأصل: بتتشال (الحالة اللي في البكت دلوقتي)", () => {
  assert.equal(isStaleCopy({ size: 276156, mime: "image/webp" }, 73703), true);
});

test("نسخة مساوية للأصل: بتتشال — مش أصغر فمش مفيدة", () => {
  assert.equal(isStaleCopy({ size: 50000, mime: "image/jpeg" }, 50000), true);
});

test("نسخة سليمة وأصغر من الأصل: بتفضل مكانها", () => {
  assert.equal(isStaleCopy({ size: 33263, mime: "image/jpeg" }, 115859), false);
  assert.equal(isStaleCopy({ size: 88191, mime: "image/jpeg" }, 155140), false);
  assert.equal(isStaleCopy({ size: 30000, mime: "image/webp" }, 73703), false);
});

test("حجم مش معروف ونوعه مش PNG: بنسيبها زي ما هي", () => {
  assert.equal(isStaleCopy({ size: null, mime: "image/webp" }, 73703), false);
  assert.equal(isStaleCopy({ size: null, mime: null }, 73703), false);
  assert.equal(isStaleCopy({ size: 0, mime: "image/jpeg" }, 73703), false);
});

test("اسم النسخة بيشيل امتداد الأصل وبس", () => {
  assert.equal(variantName("1796932360777-9mt4udd93tl.png", 600, "jpg"), "1796932360777-9mt4udd93tl-w600.jpg");
  assert.equal(variantName("1788948553944-td3e5w7d6no.jpeg", 1200, "webp"), "1788948553944-td3e5w7d6no-w1200.webp");
  assert.equal(variantName("1796501870630-zyyffc8exgl.webp", 1200, "webp"), "1796501870630-zyyffc8exgl-w1200.webp");
});

test("اسم النسخة عمره ما بيساوي مسار الأصل", () => {
  for (const original of ["a.png", "a.jpeg", "a.webp", "a.b.jpg", "noext"]) {
    for (const width of [600, 1200]) {
      for (const format of ["webp", "jpg"] as const) {
        assert.notEqual(variantName(original, width, format), original);
      }
    }
  }
});

test("الصيغة بتتقرا من البايتات مش من نوع المتصفح", () => {
  assert.equal(sniffImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpg");
  assert.equal(sniffImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), "png");
  assert.equal(
    sniffImageFormat(
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
    ),
    "webp"
  );
  assert.equal(sniffImageFormat(new Uint8Array([])), "unknown");
  assert.equal(sniffImageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38])), "unknown");
});

test("نسخة أصغر وصيغتها مقبولة: بتتكتب", () => {
  assert.equal(shouldWriteCopy(42000, 73703, "webp"), true);
  assert.equal(shouldWriteCopy(55000, 73703, "jpg"), true);
});

test("PNG أو صيغة مش معروفة: مبتتكتبش حتى لو أصغر", () => {
  assert.equal(shouldWriteCopy(1000, 73703, "png"), false);
  assert.equal(shouldWriteCopy(1000, 73703, "unknown"), false);
});

test("نسخة مساوية أو أكبر من الأصل: مبتتكتبش", () => {
  assert.equal(shouldWriteCopy(73703, 73703, "webp"), false);
  assert.equal(shouldWriteCopy(276156, 73703, "webp"), false);
});

test("أحجام غلط: مبتتكتبش", () => {
  assert.equal(shouldWriteCopy(0, 73703, "webp"), false);
  assert.equal(shouldWriteCopy(1000, 0, "jpg"), false);
  assert.equal(shouldWriteCopy(Number.NaN, 73703, "webp"), false);
});
