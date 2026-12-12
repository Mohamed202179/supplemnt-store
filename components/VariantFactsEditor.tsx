"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { brand } from "@/lib/brand";

type Facts = { servings: string; serving_size: string };
const blank: Facts = { servings: "", serving_size: "" };

export default function VariantFactsEditor({ id, label }: { id: string; label: string }) {
  const [facts, setFacts] = useState<Facts>(blank);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("جارِ تحميل بيانات الجرعة…");
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.schema(brand.webSchema).rpc("web_admin_product_variant_facts", {p_variant_id: id}))
      .then(({data, error}) => {
        if (error) throw error;
        if (!active) return;
        setFacts((data as Facts | null) ?? blank); setReady(true); setStatus("");
      }).catch(() => { if (active) setStatus("تعذّر تحميل بيانات الجرعة. افتح التعديل مرة تانية."); });
    return () => { active = false; };
  }, [id]);
  async function save() {
    if (!ready || busy || !dirty) return;
    setBusy(true); setStatus("");
    try {
      const {data, error} = await supabase.schema(brand.webSchema).rpc("web_admin_product_variant_facts_save", {
        p_variant_id: id, p_servings: facts.servings.trim(), p_serving_size: facts.serving_size.trim(),
      });
      if (error) throw error;
      setFacts((data as Facts | null) ?? blank); setDirty(false); setStatus("بيانات الجرعة اتحفظت للنوع ده.");
    } catch { setStatus("تعذّر حفظ بيانات الجرعة. التعديل لسه موجود، جرّب تاني."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800">
    <h2 className="text-xs font-semibold">معلومات الجرعة للنوع ده</h2>
    {label && <p className="text-xs font-medium" dir="auto">{label}</p>}
    <p className="text-xs text-gray-500 dark:text-gray-400">بتظهر للعميل لما يختار النوع ده بس.</p>
    {ready && <fieldset disabled={busy} className="grid grid-cols-2 gap-2">
      {([["servings", "عدد الجرعات"], ["serving_size", "حجم الجرعة"]] as const).map(([key, name]) => <label key={key} className="block text-xs">{name}
        <input className="input mt-1" maxLength={60} dir="auto" value={facts[key]} onChange={e => {setFacts({...facts, [key]: e.target.value}); setDirty(true); setStatus("");}} />
      </label>)}
      <button type="button" disabled={!dirty || busy} onClick={save} className="col-span-2 rounded-xl bg-brand-600 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busy ? "جارِ الحفظ…" : "حفظ بيانات الجرعة"}</button>
    </fieldset>}
    {status && <p role="status" className="text-xs">{status}</p>}
  </section>;
}
