"use client";

// ============================================================
// صور الباكدج. نفس فكرة قايمة صور المنتجات في الموقع: صف لكل صورة،
// واحدة أساسية، والباقي بترتيب. الرفع من lib/uploadImage.ts (نفس رفع
// المنتجات في الـ POS بالظبط: نفس التصغير ونفس نسخ WebP).
// كل تعديل بيتحفظ على طول في web_bundle_images، فالموقع بيشوفه في نفس اللحظة.
// ============================================================

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Link2, Star, Trash2 } from "lucide-react";
import { uploadImageFile, MAX_IMAGE_BYTES } from "@/lib/uploadImage";
import { MAX_BUNDLE_IMAGES, type BundleImage } from "@/lib/bundles";

export default function BundleImages({
  bundleId,
  images,
  onChange,
}: {
  /** null = الباكدج لسه ما اتحفظش، فمفيش صور تتحفظ عليه */
  bundleId: string | null;
  /** null = جدول الصور مش متاح في القاعدة (ملف sql/24 لسه ما اتشغّلش) */
  images: BundleImage[] | null;
  onChange: (next: BundleImage[]) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const list = images ?? [];

  async function run(next: BundleImage[]) {
    setBusy(true);
    setErr("");
    try {
      await onChange(next);
      setDraft("");
    } catch (e) {
      setErr((e as { message?: string } | null)?.message || "تعذّر حفظ الصور، حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  }

  async function pickFiles(files: FileList | null) {
    if (!files || files.length === 0) return;

    const room = MAX_BUNDLE_IMAGES - list.length;
    if (room <= 0) {
      setErr(`أقصى عدد صور للباكدج ${MAX_BUNDLE_IMAGES}`);
      return;
    }

    const chosen = Array.from(files).slice(0, room);
    setBusy(true);
    setErr("");

    try {
      const urls: string[] = [];
      for (const file of chosen) {
        if (file.size > MAX_IMAGE_BYTES) {
          setErr("صورة أكبر من 5 ميجا — كبّرها من غير ما تقلّها");
          continue;
        }
        const res = await uploadImageFile(file);
        if (res.failed || !res.url) {
          setErr("تعذّر رفع الصورة، حاول مرة أخرى");
          continue;
        }
        urls.push(res.url);
      }

      if (urls.length === 0) return;

      const next: BundleImage[] = [
        ...list,
        ...urls.map((image_url) => ({ image_url, position: 0, is_main: false })),
      ];
      if (!next.some((x) => x.is_main)) next[0].is_main = true;
      await onChange(next);

      if (files.length > room) setErr(`رفعت أول ${room} صور بس (الحد ${MAX_BUNDLE_IMAGES}).`);
    } catch (e) {
      setErr((e as { message?: string } | null)?.message || "تعذّر رفع الصورة، حاول مرة أخرى");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function addUrl() {
    const url = draft.trim();
    if (!url) return;
    if (!/^(https?:\/\/|\/)/i.test(url)) {
      setErr("اللينك لازم يبدأ بـ https:// أو /");
      return;
    }
    if (list.some((x) => x.image_url === url)) {
      setErr("الصورة دي مضافة بالفعل");
      return;
    }
    if (list.length >= MAX_BUNDLE_IMAGES) {
      setErr(`أقصى عدد صور للباكدج ${MAX_BUNDLE_IMAGES}`);
      return;
    }
    void run([...list, { image_url: url, position: 0, is_main: list.length === 0 }]);
  }

  function move(index: number, dir: -1 | 1) {
    const next = [...list];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    void run(next);
  }

  function makeMain(index: number) {
    void run(list.map((img, i) => ({ ...img, is_main: i === index })));
  }

  function remove(index: number) {
    const next = list.filter((_, i) => i !== index);
    if (next.length > 0 && !next.some((x) => x.is_main)) next[0].is_main = true;
    void run(next);
  }

  return (
    <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-gray-900">
      <p className="text-sm font-bold text-gray-900 dark:text-gray-100">صور الباكدج</p>
      <p className="mt-0.5 text-[11px] leading-5 text-gray-500 dark:text-gray-400">
        الصورة الأساسية هي اللي بتظهر على كارت الباكدج وأول صفحته على الموقع. التغيير بيظهر على طول.
      </p>

      {!bundleId ? (
        <p className="mt-2 rounded-xl bg-gray-50 p-3 text-[11px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
          احفظ الباكدج الأول، وبعد كده ترفع صوره هنا.
        </p>
      ) : images === null ? (
        <p className="mt-2 rounded-xl bg-amber-50 p-3 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          جدول صور الباكدج مش موجود في القاعدة. شغّل ملف sql/24_web_bundles_pos.sql مرة واحدة، أو استخدم لينك الصورة.
        </p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              <ImagePlus className="h-4 w-4" />
              ارفع صورة
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void pickFiles(e.target.files)}
            />
            <span className="self-center text-[11px] text-gray-400">
              {list.length}/{MAX_BUNDLE_IMAGES}
            </span>
          </div>

          <div className="mt-2 flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="أو حط لينك صورة…"
              dir="ltr"
              className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
            />
            <button
              type="button"
              onClick={addUrl}
              disabled={busy}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200"
            >
              <Link2 className="h-4 w-4" />
              ضيف
            </button>
          </div>

          {list.length > 0 && (
            <ul className="mt-3 space-y-2">
              {list.map((img, i) => (
                <li
                  key={img.image_url}
                  className="flex items-center gap-2 rounded-xl bg-gray-50 p-2 dark:bg-gray-800"
                >
                  <img
                    src={img.image_url}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-lg border border-gray-200 bg-white object-cover dark:border-gray-700"
                  />
                  <div className="min-w-0 flex-1">
                    {img.is_main ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300">
                        <Star className="h-3 w-3" />
                        الأساسية
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => makeMain(i)}
                        disabled={busy}
                        className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-gray-600 disabled:opacity-50 dark:bg-gray-900 dark:text-gray-300"
                      >
                        خليها الأساسية
                      </button>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => move(i, -1)}
                      disabled={busy || i === 0}
                      aria-label="قدّم الصورة"
                      className="rounded-lg p-1.5 text-gray-500 disabled:opacity-30 dark:text-gray-400"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(i, 1)}
                      disabled={busy || i === list.length - 1}
                      aria-label="أخّر الصورة"
                      className="rounded-lg p-1.5 text-gray-500 disabled:opacity-30 dark:text-gray-400"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(i)}
                      disabled={busy}
                      aria-label="امسح الصورة"
                      className="rounded-lg p-1.5 text-red-500 disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {err && <p className="mt-2 text-xs font-semibold text-red-600">{err}</p>}
    </div>
  );
}
