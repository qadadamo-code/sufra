/**
 * الوصفات والتكلفة: the recipe of every menu item (أصناف البيع) and the formulas of the products made in house
 * (المنتجات المصنعة + الوصفات), priced by src/lib/costing. Sufra does not ship the manufacturing screens (batches,
 * production plan, stickers): only these definitions and the costing formulas.
 */
import { Navigate, Route, Routes } from "react-router-dom";
import { BookOpenCheck } from "lucide-react";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { AreaGate } from "../useAccess";
import Products from "../catalog/Products";
import SaleItems from "../catalog/SaleItems";
import Recipes from "./Recipes";
import { useRecipeTabs } from "./tabs";

export default function RecipesPage() {
  const { tabs, first } = useRecipeTabs();
  return (
    <div className="grid gap-5">
      <PageHeader icon={<BookOpenCheck />} title="الوصفات والتكلفة" />
      <RouteTabs label="الوصفات والتكلفة" items={tabs} />
      <Routes>
        <Route index element={<AreaGate id="catalog.sale" fallback={first}><SaleItems /></AreaGate>} />
        <Route path="products" element={<AreaGate id="catalog.products" fallback={first}><Products /></AreaGate>} />
        <Route path="formulas" element={<AreaGate id="mfg.recipes" fallback={first}><Recipes /></AreaGate>} />
        <Route path="*" element={<Navigate to="/recipes" replace />} />
      </Routes>
    </div>
  );
}
