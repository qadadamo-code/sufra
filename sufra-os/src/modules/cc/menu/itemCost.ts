/**
 * تكلفة الصنف في المنيو (Saqr 2026-12-06):
 *   تكلفة الصنف = تكلفة مكوناته (من أصناف البيع) + لكل مجموعة خيارات إجبارية: متوسط تكلفة خياراتها × عدد اللي لازم يتختار.
 *   تكلفة الخيار = مكونات الخيار الإضافي (أصناف البيع > الإضافات)، أو أصناف المنيو اللي جواه بكمياتها.
 *   الخيارات المخفية عن الصنف ما بتدخلش في المتوسط. المجموعات الاختيارية بتتحسب لوحدها لما الزبون يختار.
 */
import { useMemo } from "react";
import { UNITS_PER_MAJOR } from "@/lib/money";
import { useLive } from "@/data/hooks";
import type { MenuItem, Modifier, ModifierGroup } from "@/data/types";
import { listsOf } from "../lib";
import { useCc } from "../useCc";
import { groupsOf } from "./bonbell";
import { allSideOptions, partsOf } from "./sideOptions";

type Line = { itemId: string; qty: number; use?: "dine" | "pickup" };
const linesCost = (lines: Line[], unitCost: (id: string) => number) => lines.reduce((a, l) => (l.use && l.use !== "dine" ? a : a + l.qty * unitCost(l.itemId)), 0);

export interface ItemCost {
  /** مكونات الصنف نفسه (null = مالوش مكونات) */
  base: number | null;
  /** مجموعات إجبارية: متوسط تكلفة الخيار × العدد */
  groups: { id: string; name: string; avg: number; count: number; min: number; max: number }[];
  /** مجموعات اختيارية: من / إلى تكلفة الخيار الواحد */
  optional: { id: string; name: string; min: number; max: number }[];
  total: number | null;
}

/** the cost of each menu item with its required options (dine-in packaging) */
export function useItemCost(groups: ModifierGroup[], mods: Modifier[]) {
  const cc = useCc();
  const recipes = useLive("recipes").data;
  const lists = listsOf(useLive("mfgSettings").data[0]);
  return useMemo(() => {
    const unitCost = cc.prod.unitCost;
    const itemRecipe = new Map(recipes.filter((r) => r.ownerType === "menu_item" && !r.scopeItemId).map((r) => [r.ownerId, r]));
    const sideRecipe = new Map(recipes.filter((r) => r.ownerType === "modifier" && !r.scopeItemId).map((r) => [r.ownerId, r]));
    const sides = new Map(allSideOptions(lists).map((o) => [o.id, o]));
    const off = lists.itemOffMods ?? {};
    const recipeCost = (itemId: string): number | null => {
      const r = itemRecipe.get(itemId);
      return r?.lines.length ? linesCost(r.lines as Line[], unitCost) / Math.max(1, r.yieldQty || 1) : null;
    };
    const modCost = (m: Modifier): number => {
      const sr = m.sideOptionId ? sideRecipe.get(m.sideOptionId) : undefined;
      if (sr?.lines.length) return linesCost(sr.lines as Line[], unitCost) / Math.max(1, sr.yieldQty || 1);
      const so = m.sideOptionId ? sides.get(m.sideOptionId) : undefined;
      const parts = so ? partsOf(so) : m.menuItemId ? [{ itemId: m.menuItemId, qty: 1 }] : [];
      return parts.reduce((a, p) => a + (recipeCost(p.itemId) ?? 0) * p.qty, 0);
    };
    const cache = new Map<string, ItemCost>();
    return (item: MenuItem): ItemCost => {
      const hit = cache.get(item.id);
      if (hit) return hit;
      const base = recipeCost(item.id);
      const hidden = new Set(off[item.id] ?? []);
      const req: ItemCost["groups"] = [];
      const opt: ItemCost["optional"] = [];
      for (const g of groupsOf(item, groups)) {
        const costs = mods.filter((m) => m.groupId === g.id && m.available !== false && !hidden.has(m.id)).map(modCost);
        if (!costs.length) continue;
        const min = Math.min(...costs), max = Math.max(...costs);
        const need = g.required || g.min > 0 ? Math.max(1, g.min || 1) : 0;
        if (need) req.push({ id: g.id, name: g.name.ar || g.name.en, avg: costs.reduce((a, c) => a + c, 0) / costs.length, count: need, min, max });
        else if (max > 0) opt.push({ id: g.id, name: g.name.ar || g.name.en, min, max });
      }
      const extra = req.reduce((a, g) => a + g.avg * g.count, 0);
      const total = base == null && !extra ? null : Math.round((base ?? 0) + extra);
      const out = { base: base == null ? null : Math.round(base), groups: req, optional: opt, total };
      cache.set(item.id, out);
      return out;
    };
  }, [cc.prod.unitCost, recipes, lists, groups, mods]);
}

/** التكلفة لأقرب رقم واحد بعد العلامة (Saqr 2026-12-06) */
export const costText = (u: number) => (u / UNITS_PER_MAJOR).toLocaleString("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const costNum = (u: number) => Math.round((u / UNITS_PER_MAJOR) * 10) / 10;
