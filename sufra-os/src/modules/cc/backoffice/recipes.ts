/**
 * معادلات الوصفات (formulas only — the manufacturing screens stay out): theoretical cost per dish with yield %,
 * nested sub-recipes, the cost roll-up when an ingredient price changes, actual-vs-theoretical usage variance and the
 * menu price suggested by a target food-cost %.
 */
import type { Pt, Recipe, StoreItem } from "@/data/backOfficeTypes";
import { roundPt } from "./money";

export class RecipeError extends Error {}

type Items = ReadonlyMap<string, Pick<StoreItem, "lastCost" | "yield">>;
type Recipes = ReadonlyMap<string, Recipe>;

export const indexItems = (xs: readonly StoreItem[]) => new Map(xs.map((x) => [x.id, x]));
export const indexRecipes = (xs: readonly Recipe[]) => new Map(xs.map((x) => [x.id, x]));

/** as-purchased quantity for an edible-portion quantity: 100 g of trimmed onion at 85% yield needs 117.6 g bought */
export function apQty(epQty: number, yieldRatio: number): number {
  if (!(yieldRatio > 0 && yieldRatio <= 1)) throw new RecipeError("yield must be in (0, 1]");
  return epQty / yieldRatio;
}

/** yield % from a test: weight before and after trimming/cooking */
export const yieldFromTest = (before: number, after: number) => (before > 0 ? Math.min(1, after / before) : 0);

/**
 * Cost of a whole batch of a recipe in piastres (fractional — rounded only for display). A sub-recipe line costs
 * (its batch cost ÷ its yield quantity) × the quantity used. Cycles throw.
 */
export function batchCost(id: string, items: Items, recipes: Recipes, seen: readonly string[] = []): number {
  if (seen.includes(id)) throw new RecipeError(`cycle: ${[...seen, id].join(" → ")}`);
  const r = recipes.get(id);
  if (!r) throw new RecipeError(`unknown recipe ${id}`);
  let cost = 0;
  for (const l of r.lines) {
    if (l.ref.kind === "item") {
      const it = items.get(l.ref.id);
      if (!it) throw new RecipeError(`unknown item ${l.ref.id}`);
      cost += apQty(l.qty, it.yield) * it.lastCost;
    } else {
      const sub = recipes.get(l.ref.id);
      if (!sub) throw new RecipeError(`unknown recipe ${l.ref.id}`);
      cost += (batchCost(sub.id, items, recipes, [...seen, id]) / sub.yieldQty) * l.qty;
    }
  }
  return cost;
}

/** cost of one portion (yieldQty portions per batch), whole piastres, plus packaging for the channel */
export function portionCost(id: string, items: Items, recipes: Recipes, channel?: keyof NonNullable<Recipe["packaging"]>): Pt {
  const r = recipes.get(id)!;
  return roundPt(batchCost(id, items, recipes) / r.yieldQty) + (channel ? r.packaging?.[channel] ?? 0 : 0);
}

/** food cost % against the price excluding VAT */
export function foodCostPct(cost: Pt, priceInclVat: Pt, vatRate: number, pricesIncludeVat = true): number {
  const net = pricesIncludeVat ? priceInclVat / (1 + vatRate) : priceInclVat;
  return net > 0 ? (cost / net) * 100 : 0;
}

export interface PriceSuggestion { exVat: Pt; inclVat: Pt; rounded: Pt; achievedPct: number }

/**
 * السعر المقترح: cost ÷ target% gives the net price; add VAT when menu prices include it; round UP to the step
 * (default 5 EGP) and optionally to a “charm” ending (…9 or …5). Never rounds below the target.
 */
export function suggestPrice(cost: Pt, o: { targetPct: number; vatRate: number; pricesIncludeVat: boolean; stepPt?: Pt; charm?: "none" | "9" | "5" }): PriceSuggestion {
  if (o.targetPct <= 0 || o.targetPct >= 100) throw new RecipeError("target % must be between 0 and 100");
  const exVat = roundPt(cost / (o.targetPct / 100));
  const shelf = o.pricesIncludeVat ? roundPt(exVat * (1 + o.vatRate)) : exVat;
  const step = o.stepPt ?? 500;
  let rounded = Math.ceil(shelf / step) * step;
  // the smallest price ≥ the shelf price that ends in …9 or …5 EGP
  if (o.charm === "9") rounded = Math.ceil((shelf - 900) / 1000) * 1000 + 900;
  if (o.charm === "5") rounded = Math.ceil((shelf - 500) / 1000) * 1000 + 500;
  return { exVat, inclVat: shelf, rounded, achievedPct: foodCostPct(cost, rounded, o.vatRate, o.pricesIncludeVat) };
}

/** the recipes that use an item or a sub-recipe, directly or through other sub-recipes (the roll-up set) */
export function usedBy(ref: { kind: "item" | "recipe"; id: string }, recipes: Recipes): string[] {
  const hit = new Set<string>();
  const direct = (k: "item" | "recipe", id: string) => [...recipes.values()].filter((r) => r.lines.some((l) => l.ref.kind === k && l.ref.id === id)).map((r) => r.id);
  const queue = direct(ref.kind, ref.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (hit.has(id)) continue;
    hit.add(id);
    queue.push(...direct("recipe", id));
  }
  return [...hit];
}

/** what-if: new portion costs of every dish affected by a price change of one item */
export function rollUp(itemId: string, newCost: number, items: ReadonlyMap<string, StoreItem>, recipes: Recipes): { recipeId: string; before: Pt; after: Pt; delta: Pt }[] {
  const next = new Map(items);
  const it = items.get(itemId);
  if (!it) throw new RecipeError(`unknown item ${itemId}`);
  next.set(itemId, { ...it, lastCost: newCost });
  return usedBy({ kind: "item", id: itemId }, recipes)
    .filter((id) => !recipes.get(id)!.sub)
    .map((id) => {
      const before = portionCost(id, items, recipes), after = portionCost(id, next, recipes);
      return { recipeId: id, before, after, delta: after - before };
    });
}

/** explode portions sold into as-purchased item quantities (sub-recipes resolved) */
export function explode(id: string, portions: number, items: Items, recipes: Recipes, out = new Map<string, number>(), seen: readonly string[] = []): Map<string, number> {
  if (seen.includes(id)) throw new RecipeError("cycle");
  const r = recipes.get(id);
  if (!r) throw new RecipeError(`unknown recipe ${id}`);
  const factor = portions / r.yieldQty;
  for (const l of r.lines) {
    if (l.ref.kind === "item") {
      const it = items.get(l.ref.id);
      if (!it) throw new RecipeError(`unknown item ${l.ref.id}`);
      out.set(l.ref.id, (out.get(l.ref.id) ?? 0) + apQty(l.qty * factor, it.yield));
    } else explode(l.ref.id, l.qty * factor, items, recipes, out, [...seen, id]);
  }
  return out;
}

export interface AvtRow { itemId: string; theoretical: number; actual: number; diff: number; diffPct: number; value: Pt; flagged: boolean }

/**
 * Actual vs theoretical: theoretical usage = sales exploded through the recipes; actual = opening + purchases −
 * closing (− recorded waste, which is explained). Positive diff = more used than the recipes explain.
 */
export function actualVsTheoretical(x: {
  sales: Record<string, number>; // recipeId → portions sold
  opening: Record<string, number>; purchases: Record<string, number>; closing: Record<string, number>; waste?: Record<string, number>;
  items: ReadonlyMap<string, StoreItem>; recipes: Recipes; flagPct: number;
}): AvtRow[] {
  const theo = new Map<string, number>();
  for (const [rid, n] of Object.entries(x.sales)) explode(rid, n, x.items, x.recipes, theo);
  const ids = new Set([...theo.keys(), ...Object.keys(x.opening), ...Object.keys(x.purchases)]);
  return [...ids].map((id) => {
    const actual = (x.opening[id] ?? 0) + (x.purchases[id] ?? 0) - (x.closing[id] ?? 0) - (x.waste?.[id] ?? 0);
    const t = theo.get(id) ?? 0;
    const diff = actual - t;
    const diffPct = t ? (diff / t) * 100 : actual ? 100 : 0;
    const value = roundPt(diff * (x.items.get(id)?.lastCost ?? 0));
    return { itemId: id, theoretical: t, actual, diff, diffPct, value, flagged: Math.abs(diffPct) > x.flagPct };
  }).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

/** menu-mix weighted theoretical food cost % */
export function menuMixFoodCost(rows: readonly { cost: Pt; price: Pt; sold: number }[], vatRate: number): number {
  const c = rows.reduce((a, r) => a + r.cost * r.sold, 0);
  const s = rows.reduce((a, r) => a + (r.price / (1 + vatRate)) * r.sold, 0);
  return s ? (c / s) * 100 : 0;
}

/** scale a recipe to a new batch size (kitchen convenience — same formula, different multiplier) */
export const scale = (r: Recipe, newYield: number): Recipe => ({ ...r, yieldQty: newYield, lines: r.lines.map((l) => ({ ...l, qty: (l.qty * newYield) / r.yieldQty })) });
