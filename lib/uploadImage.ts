"use client";

// ============================================================
// رفع صورة من الـ POS — مكان واحد للرفع كله (المنتجات والباكدجات).
// الصورة الرئيسية (1200px) هي اللي بيتحفظ لينكها في القاعدة، وجنبها نسختين
// WebP بنفس الاسم، والموقع بيشتق اسمهم من لينك الأصل (lib/images.ts في
// المستودع التاني):
//   <الاسم>-w1200.webp   صفحة المنتج
//   <الاسم>-w600.webp    الكارت في القوايم
// الأصل ما بيتلمسش، ولو نسخة مش موجودة الموقع بيرجع للصورة الرئيسية.
//
// النوع بيتحدد من بايتات الملف نفسه (sniffImageFormat) مش من الاسم، ولو
// المتصفح رجّع حاجة غير WebP/JPEG بنجرب JPEG، ولو الاتنين مش أصغر من الأصل
// مفيش نسخة خالص.
// ============================================================

import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";
import {
  sniffImageFormat,
  shouldWriteCopy,
  variantName,
  type SniffedFormat,
  type VariantFormat,
} from "@/lib/imageVariants";

export const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

// نفس الحد اللي في شاشة المنتجات.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type Copy = { blob: Blob; format: VariantFormat };

type ImageSet = {
  main: File;
  mainFormat: VariantFormat | null;
  hero: Copy | null;
  card: Copy | null;
};

function drawToBlob(
  bitmap: ImageBitmap,
  maxDimension: number,
  quality: number,
  type: "image/webp" | "image/jpeg"
): Promise<Blob | null> {
  const scale = Math.min(
    1,
    maxDimension / Math.max(bitmap.width, bitmap.height)
  );

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const context = canvas.getContext("2d");

  if (!context) return Promise.resolve(null);

  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

async function sniffBlob(blob: Blob): Promise<SniffedFormat> {
  try {
    return sniffImageFormat(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
  } catch {
    return "unknown";
  }
}

// بنجرب WebP الأول. المتصفح اللي مش بيعمل WebP (سفاري بيرجّع PNG) بنجرب معاه
// JPEG. النسخة بتتقبل بس لو البايتات نفسها بتقول إنها WebP أو JPEG، وحجمها
// أصغر من الأصل. غير كده مفيش نسخة، والأصل هو اللي بيتعرض.
async function makeCopy(
  bitmap: ImageBitmap,
  width: number,
  quality: number,
  sourceSize: number
): Promise<Copy | null> {
  for (const [type, q] of [
    ["image/webp", quality],
    ["image/jpeg", quality],
  ] as const) {
    const blob = await drawToBlob(bitmap, width, q, type);
    if (!blob) continue;
    const format = await sniffBlob(blob);
    if (shouldWriteCopy(blob.size, sourceSize, format)) {
      return { blob, format: format as VariantFormat };
    }
  }
  return null;
}

async function buildImages(file: File): Promise<ImageSet> {
  const fallback: ImageSet = {
    main: file,
    mainFormat: null,
    hero: null,
    card: null,
  };

  if (!SUPPORTED_IMAGE_TYPES.includes(file.type)) return fallback;

  try {
    const bitmap = await createImageBitmap(file);
    const hero = await makeCopy(bitmap, 1200, 0.82, file.size);
    const card = await makeCopy(bitmap, 600, 0.78, file.size);
    const mainCopy = await makeCopy(bitmap, 1200, 0.85, file.size);
    bitmap.close();

    if (!mainCopy) return { ...fallback, hero, card };

    const baseName = file.name.replace(/\.[^.]+$/, "") || "product-image";
    const main = new File([mainCopy.blob], `${baseName}.${mainCopy.format}`, {
      type: `image/${mainCopy.format}`,
      lastModified: Date.now(),
    });

    return { main, mainFormat: mainCopy.format, hero, card };
  } catch {
    return fallback;
  }
}

/**
 * بيرفع الصورة (وثلاث نسخ) على bucket البراند ويرجّع لينكها العام.
 * failed = true يعني الصورة ما اترفعتش، والمستخدم يقدر يعيد المحاولة.
 */
export async function uploadImageFile(
  file: File
): Promise<{ url: string | null; failed: boolean }> {
  try {
    const { main, mainFormat, hero, card } = await buildImages(file);
    const originalExt = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const ext = mainFormat ?? originalExt;
    const mainType = mainFormat ? `image/${mainFormat}` : main.type || file.type;

    const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    const base = path.replace(/\.[^.]+$/, "");
    const bucket = supabase.storage.from(brand.imageBucket);

    const { error: uploadErr } = await bucket.upload(path, main, {
      upsert: false,
      contentType: mainType,
      cacheControl: "2592000",
    });

    if (uploadErr) return { url: null, failed: true };

    // النسخ بتترفع بعد الأصل. لو واحدة فيهم فشلت، الصورة الرئيسية موجودة
    // والموقع بيعرضها زي ما هو. الاسم والامتداد على حسب البايتات الحقيقية،
    // ولو مفيش نسخة (مش أصغر من الأصل) بنشيل أي نسخة قديمة عند نفس العرض.
    for (const [copy, width] of [
      [hero, 1200],
      [card, 600],
    ] as const) {
      if (copy) {
        await bucket.upload(variantName(base, width, copy.format), copy.blob, {
          upsert: true,
          contentType: `image/${copy.format}`,
          cacheControl: "2592000",
        });
      } else {
        await bucket.remove([`${base}-w${width}.webp`, `${base}-w${width}.jpg`]);
      }
    }

    const { data } = supabase.storage.from(brand.imageBucket).getPublicUrl(path);

    return { url: data.publicUrl, failed: false };
  } catch {
    return { url: null, failed: true };
  }
}
