/** the tabs of الوصفات والتكلفة this employee may see; the page and the phone menu both use them */
import { BookOpenCheck, ChefHat, UtensilsCrossed } from "lucide-react";
import { useTabs } from "../useAccess";

export function useRecipeTabs() {
  return useTabs([
    { to: "/recipes", end: true, label: "أصناف البيع وتكلفتها", icon: <UtensilsCrossed />, area: "catalog.sale" },
    { to: "/recipes/products", label: "المنتجات المصنعة", icon: <ChefHat />, area: "catalog.products" },
    { to: "/recipes/formulas", label: "الوصفات", icon: <BookOpenCheck />, area: "mfg.recipes" },
  ]);
}
