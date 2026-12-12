"use client";

// ============================================================
// صور نوع واحد (نكهة/حجم) — sql/22_web_variant_images.sql.
// نفس جدول الموقع web_product_variant_images ونفس دوال المالك:
//   web_admin_variant_images()                كل صور الأنواع
//   web_admin_variant_images_save(id, images) حفظ صور نوع واحد
//
// الموقع بيعرض صور النوع لو النوع ليه صور، ولو ملوش صور بيرجع لجاليري
// المنتج (lib/productImages.ts). فالصور هنا اختيارية: اللي يحب يخصّص
// نكهة بصور يرفعها، والباقي بيفضل على صور المنتج.
// ============================================================

import { supabase } from "@/lib/supabase/client";
import type { GalleryImage } from "@/components/ImageGallery";

export const MAX_VARIANT_IMAGES = 12;

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function normalize(raw: any): GalleryImage {
  return {
    image_url: String(raw?.image_url ?? ""),
    position: num(raw?.position),
    is_main: !!raw?.is_main,
  };
}

function toList(data: unknown): GalleryImage[] {
  // دالة الحفظ بترجّع قايمة الصور نفسها (مش كائن جواها).
  const rows = Array.isArray(data) ? data : [];
  return rows.map(normalize).sort((a, b) => a.position - b.position);
}

export const variantImages = {
  /** كل صور كل الأنواع، مفتاحها variant_id. */
  async all(): Promise<Record<string, GalleryImage[]>> {
    const rows = await rpc<unknown[]>("web_admin_variant_images");
    const map: Record<string, GalleryImage[]> = {};
    for (const raw of Array.isArray(rows) ? rows : []) {
      const id = String((raw as any)?.variant_id ?? "");
      if (!id) continue;
      (map[id] ||= []).push(normalize(raw));
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.position - b.position);
    }
    return map;
  },

  /** حفظ صور نوع واحد: القايمة بتحل مكان اللي موجودة. */
  async save(variantId: string, images: GalleryImage[]): Promise<GalleryImage[]> {
    const r = await rpc<unknown>("web_admin_variant_images_save", {
      p_variant_id: variantId,
      p_images: images.map((img, i) => ({
        image_url: img.image_url,
        position: i + 1,
        is_main: img.is_main,
      })),
    });
    return toList(r);
  },
};
