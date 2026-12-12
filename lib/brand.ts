// ============================================================
// إعدادات البراندات. كل براند = اسم + هوية + مصدر بيانات مستقل.
// البراند بيتحدد بمتغير البيئة NEXT_PUBLIC_BRAND وقت البناء.
//   - مش متحدد  → daily_dose (نفس السلوك الحالي بالظبط)
//   - قيمة غلط → البناء بيفشل (علشان مايتفتحش على بيانات براند تاني بالغلط)
//
// mode:
//   "legacy" → الجداول في schema public، والعمليات المالية بنفس المنطق القديم (Daily Dose)
//   "v2"     → schema مستقل، والعمليات عن طريق دوال قاعدة البيانات (RPC)
// ============================================================

export type BrandMode = "legacy" | "v2";

export interface Palette {
  50: string;
  100: string;
  200: string;
  300: string;
  400: string;
  500: string;
  600: string;
  700: string;
  800: string;
  dark: string;
  darker: string;
}

export interface Brand {
  slug: string;
  mode: BrandMode;
  schema: string;
  // schema اللي فيه جداول الموقع (web_product_images ودوال المالك). مش دايماً
  // نفس schema الـPOS: Daily Dose الـPOS بتاعه على public والموقع على daily_dose.
  webSchema: string;
  name: string; // الاسم الكامل
  shortName: string;
  tagline: string; // سطر صغير تحت الاسم (ممكن فاضي)
  description: string;
  icon192: string;
  icon512: string;
  manifest: string;
  themeColor: string;
  imageBucket: string; // صور المنتجات والتصنيفات
  assetsBucket: string; // صورة الهيدر وخلافه
  palette: Palette;
}

const BRANDS: Record<string, Brand> = {
  daily_dose: {
    slug: "daily_dose",
    mode: "legacy",
    schema: "public",
    webSchema: "daily_dose",
    name: "Daily Dose Supplements",
    shortName: "Daily Dose",
    tagline: "Supplements",
    description: "نظام إدارة متجر Daily Dose Supplements",
    icon192: "/icons/icon-192.png",
    icon512: "/icons/icon-512.png",
    manifest: "/manifest.json",
    themeColor: "#302cb7",
    imageBucket: "product-images",
    assetsBucket: "app-assets",
    palette: {
      50: "#eef0fb",
      100: "#dbdff7",
      200: "#c3c7f2",
      300: "#a3a7ea",
      400: "#7a7cdf",
      500: "#4641d2",
      600: "#302cb7",
      700: "#24219c",
      800: "#1c1860",
      dark: "#211b72",
      darker: "#1a1740",
    },
  },
  bfit: {
    slug: "bfit",
    mode: "v2",
    schema: "bfit",
    webSchema: "bfit",
    name: "B-fit",
    shortName: "B-fit",
    tagline: "",
    description: "نظام إدارة متجر B-fit",
    icon192: "/brands/bfit/icon-192.png",
    icon512: "/brands/bfit/icon-512.png",
    manifest: "/brands/bfit/manifest.json",
    themeColor: "#437a0a",
    imageBucket: "assets-bfit",
    assetsBucket: "assets-bfit",
    palette: {
      50: "#f6fee8",
      100: "#e6fbc4",
      200: "#d3f79a",
      300: "#b6ea6d",
      400: "#86c33a",
      500: "#5b9e12",
      600: "#437a0a",
      700: "#335f08",
      800: "#26470a",
      dark: "#0b0f06",
      darker: "#12200a",
    },
  },
  mr_supplement: {
    slug: "mr_supplement",
    mode: "v2",
    schema: "mr_supplement",
    webSchema: "mr_supplement",
    name: "Mr Supplement",
    shortName: "Mr Supplement",
    tagline: "",
    description: "نظام إدارة متجر Mr Supplement",
    icon192: "/brands/mr-supplement/icon-192.png",
    icon512: "/brands/mr-supplement/icon-512.png",
    manifest: "/brands/mr-supplement/manifest.json",
    themeColor: "#0a0a0a",
    imageBucket: "assets-mr-supplement",
    assetsBucket: "assets-mr-supplement",
    palette: {
      50: "#f5f5f5",
      100: "#e5e5e5",
      200: "#d4d4d4",
      300: "#bdbdbd",
      400: "#8a8a8a",
      500: "#525252",
      600: "#171717",
      700: "#0a0a0a",
      800: "#262626",
      dark: "#0a0a0a",
      darker: "#000000",
    },
  },
};


function resolveBaseBrand(): Brand {
  const key = process.env.NEXT_PUBLIC_BRAND;
  if (!key) return BRANDS.daily_dose;
  const found = BRANDS[key];
  if (!found) {
    throw new Error(
      `NEXT_PUBLIC_BRAND="${key}" غير معروف. القيم المتاحة: ${Object.keys(BRANDS).join(", ")}`
    );
  }
  return found;
}

// اختياري: NEXT_PUBLIC_STORE_SCHEMA بيحوّل أي براند لنظام "v2" على schema مخصص.
// بنستخدمه لنقل Daily Dose من جداول public القديمة لـ schema مستقل (daily_dose):
//   - مش موجود  → السلوك الحالي بالظبط (legacy على public).
//   - موجود     → كل العمليات بتروح لدوال قاعدة البيانات على الـ schema ده.
// الرجوع للقديم = شيل المتغير وأعد النشر.
function resolveBrand(): Brand {
  const base = resolveBaseBrand();
  const schema = process.env.NEXT_PUBLIC_STORE_SCHEMA;
  if (!schema) return base;
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(schema) || schema === "public") {
    throw new Error(`NEXT_PUBLIC_STORE_SCHEMA="${schema}" غير صالح`);
  }
  return { ...base, mode: "v2", schema };
}

export const brand: Brand = resolveBrand();

function toTriplet(hex: string): string {
  const h = hex.replace("#", "");
  return `${parseInt(h.slice(0, 2), 16)} ${parseInt(h.slice(2, 4), 16)} ${parseInt(h.slice(4, 6), 16)}`;
}

/** متغيرات CSS للألوان (بتتحط على <html>). */
export function brandCssVars(): Record<string, string> {
  const p = brand.palette;
  return {
    "--brand-50": toTriplet(p[50]),
    "--brand-100": toTriplet(p[100]),
    "--brand-200": toTriplet(p[200]),
    "--brand-300": toTriplet(p[300]),
    "--brand-400": toTriplet(p[400]),
    "--brand-500": toTriplet(p[500]),
    "--brand-600": toTriplet(p[600]),
    "--brand-700": toTriplet(p[700]),
    "--brand-800": toTriplet(p[800]),
    "--brand-dark": toTriplet(p.dark),
    "--brand-darker": toTriplet(p.darker),
  };
}
