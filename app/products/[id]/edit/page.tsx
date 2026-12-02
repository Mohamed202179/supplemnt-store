"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { Product } from "@/lib/types";
import PageHeader from "@/components/PageHeader";
import ProductForm from "@/components/ProductForm";
import OwnerGate from "@/components/OwnerGate";
import { PRODUCT_COLS } from "@/lib/cols";
import { withProductCosts } from "@/lib/ownerCosts";

function EditProductPageContent({ params }: { params: { id: string } }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    (supabase as any)
      .from("products")
      .select(PRODUCT_COLS)
      .eq("id", params.id)
      .single()
      .then(async ({ data, error }: any) => {
        if (error || !data) {
          setNotFound(true);
        } else {
          setProduct((await withProductCosts([data as unknown as Product]))[0]);
        }
      });
  }, [params.id]);

  return (
    <div>
      <PageHeader showBack title="تعديل المنتج" />
      {notFound && <p className="p-6 text-center text-sm text-gray-400 dark:text-gray-500">المنتج غير موجود</p>}
      {product && <ProductForm initial={product} />}
    </div>
  );
}

export default function EditProductPage({ params }: { params: { id: string } }) {
  return (
    <OwnerGate>
      <EditProductPageContent params={params} />
    </OwnerGate>
  );
}
