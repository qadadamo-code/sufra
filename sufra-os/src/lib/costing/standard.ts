/**
 * التكلفة المعيارية of a product made in house: what one base unit (gram / piece) costs from its formula, before any
 * batch was made. Uses the Cost Control formulas (./calc.ts) with the recipe as written and no waste:
 *   by weight  → calcWeight with the net weight = the weight of the ingredients → سعر الكيلو ÷ 1000
 *   by portion → calcPortion with the count = العدد المتوقع → سعر القطعة
 * Sub-recipes and marinades inside a recipe are priced the same way, recursively. Pure: no data access.
 *
 * Sufra ships no manufacturing screens, so a product's stock item usually has no last-batch price; the menu cost
 * (أصناف البيع، المنيو) uses this price for it instead of 0.
 */
import type { MfgProduct, StockItem } from "@/data/types";
import type { Units } from "@/lib/money";
import { calcPortion, calcWeight, type CalcLine } from "./calc";

export interface StandardCtx {
  /** products by the id of their stock item */
  productOfStock: Map<string, Pick<MfgProduct, "method" | "unit" | "portionGrams" | "lines" | "packaging" | "stockItemId" | "chickenMode">>;
  items: Map<string, Pick<StockItem, "baseUnit" | "lastCost">>;
}

/** price of one base unit of a stock item: its last price, else (a product made in house) its standard cost */
export function standardUnitCost(stockItemId: string, ctx: StandardCtx, seen: Set<string> = new Set()): Units {
  const item = ctx.items.get(stockItemId);
  if (item && item.lastCost > 0) return item.lastCost;
  const p = ctx.productOfStock.get(stockItemId);
  if (!p || seen.has(stockItemId)) return 0;
  seen.add(stockItemId);
  const line = (l: { itemId: string; qty: number }, packaging: boolean): CalcLine => {
    const it = ctx.items.get(l.itemId);
    if (!it || !(l.qty > 0)) return { cost: 0, weightG: 0 };
    const unit = standardUnitCost(l.itemId, ctx, new Set(seen));
    return { cost: Math.round(l.qty * unit), weightG: packaging || it.baseUnit === "pc" ? 0 : l.qty };
  };
  const lines = p.lines.map((l) => line(l, false));
  const packaging = p.packaging.map((l) => line(l, true));
  const grossG = lines.reduce((a, l) => a + l.weightG, 0);
  if (!grossG) return 0;
  const byPiece = p.unit === "pc" && (p.portionGrams ?? 0) > 0;
  if (byPiece) {
    const portionG = p.portionGrams!;
    const expected = Math.floor(grossG / portionG + 1e-9);
    if (!expected) return 0;
    return calcPortion({ lines, packaging, portionG, netCount: expected }).perPc;
  }
  const r = calcWeight({ lines, packaging, netKg: grossG / 1000 });
  return Math.round(r.perKg / 1000);
}

/** the context from the rows the screens already read */
export function standardCtx(products: Pick<MfgProduct, "method" | "unit" | "portionGrams" | "lines" | "packaging" | "stockItemId" | "chickenMode" | "active">[], items: Pick<StockItem, "id" | "baseUnit" | "lastCost">[]): StandardCtx {
  return {
    productOfStock: new Map(products.filter((p) => p.active).map((p) => [p.stockItemId, p])),
    items: new Map(items.map((i) => [i.id, i])),
  };
}
