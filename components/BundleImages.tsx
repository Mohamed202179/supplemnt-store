"use client";

// صور الباكدج: نفس جاليري الصور المشترك (components/ImageGallery.tsx)،
// ونفس الرفع اللي المنتجات بتستخدمه. الملف ده بس بيدي النصوص الخاصة بالباكدج.

import ImageGallery, { type GalleryImage } from "@/components/ImageGallery";
import { MAX_BUNDLE_IMAGES } from "@/lib/bundles";

export default function BundleImages({
  bundleId,
  images,
  onChange,
}: {
  bundleId: string | null;
  images: GalleryImage[] | null;
  onChange: (next: GalleryImage[]) => Promise<void>;
}) {
  return (
    <ImageGallery
      id={bundleId}
      images={images}
      onChange={onChange}
      max={MAX_BUNDLE_IMAGES}
      title="صور الباكدج"
      hint="الصورة الأساسية هي اللي بتظهر على كارت الباكدج وأول صفحته على الموقع. التغيير بيظهر على طول."
      saveFirstText="احفظ الباكدج الأول، وبعد كده ترفع صوره هنا."
      missingTableText="جدول صور الباكدج مش موجود في القاعدة. شغّل ملف sql/24_web_bundles_pos.sql مرة واحدة، أو استخدم لينك الصورة."
    />
  );
}
