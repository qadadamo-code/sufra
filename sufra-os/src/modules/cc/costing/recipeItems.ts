/**
 * What a recipe of a manufactured product may contain (Cost Control document, 5.2). Moved out of the manufacturing
 * screens, which Sufra does not ship: only the formulas (src/lib/costing) and the recipe definitions remain.
 */
import type { MfgCategoryDef, MfgProduct, StockItem } from "@/data/types";
import { rawCatOf, rawCatsOf, setupItemIds } from "@/lib/costing/methodSetup";
import type { Prod } from "./useProduction";

/** the storage packaging a product may use: raw materials of the categories whose kind is «تغليف» */
export function packagingItems(prod: Pick<Prod, "items" | "settings">, selfStockId?: string): StockItem[] {
  const cats = rawCatsOf(prod.settings?.lists, "packaging");
  return prod.items.filter((i) => i.kind === "raw" && i.id !== selfStockId && (!cats.size || cats.has(rawCatOf(i))));
}

/**
 * What a recipe may contain, by its type: a main recipe takes raw materials, sub-recipes and marinades; a sub-recipe
 * takes raw materials and marinades; a marinade takes raw materials only. The raw meats weighed by the methods on their
 * own (ثوابت النظام > فئة الخام للحوم, تعريف اللحوم) never appear; fat does.
 */
export function recipeItems(prod: Pick<Prod, "items" | "products" | "settings"> & { categories?: MfgCategoryDef[] }, type: MfgProduct["recipeType"], selfStockId?: string): StockItem[] {
  const s = prod.settings;
  const fat = (i: StockItem) => i.id === s?.rawFatItemId || i.name.ar.includes("دهن");
  const used = setupItemIds(prod.products, s, prod.categories ?? s?.productCategories ?? []);
  const named = new Set<string>([s?.chickenItemId, s?.mincedChickenItemId, ...(s?.meatTypes ?? []).map((m) => m.stockItemId), ...used.main, selfStockId].filter((x): x is string => !!x && x !== s?.rawFatItemId && !used.fat.has(x)));
  const meatCats = rawCatsOf(s?.lists, "meat");
  const hidden = new Set<string>([...named, ...prod.items.filter((i) => i.kind === "raw" && meatCats.has(rawCatOf(i)) && !fat(i)).map((i) => i.id)]);
  const typeOf = new Map(prod.products.map((p) => [p.stockItemId, p.recipeType]));
  const allowed = type === "main" ? ["sub", "marinade"] : type === "sub" ? ["marinade"] : [];
  return prod.items.filter((i) => !hidden.has(i.id) && (i.kind !== "prep" || allowed.includes(typeOf.get(i.id) ?? "main")));
}
