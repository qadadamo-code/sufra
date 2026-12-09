/**
 * أسئلة طريقة التصنيع على المنتج + طبيعة فئات الخام (Saqr 2026-11-28).
 * أنواع البرجر وتعريف اللحوم اتشالوا من ثوابت النظام: كل منتج بيجاوب أسئلة طريقته (المادة الخام الواحدة، برجر لحم
 * بقطعياته ودهن كل قطعية ومنين الدهن، برجر دجاج ومنين الفرم). المنتج اللي اتحفظ قبل كده بيكمل على الثوابت القديمة
 * (اللي فضلت محفوظة من غير شاشة)، فمفيش حاجة بتبوظ.
 */
import type { MfgCategoryDef, MfgCut, MfgLists, MfgMethodSetup, MfgProduct, MfgSettings, RawCatKind, StockItem } from "@/data/types";

export const RAW_KIND_LABEL: Record<RawCatKind | "", string> = { "": "عادية", meat: "لحوم", chicken: "دجاج", packaging: "تغليف" };

type ListsLike = Pick<MfgLists, "rawCategories" | "rawCategoryKinds" | "meatCategory" | "packagingCategory"> | null | undefined;

/** every raw category with its kind: the saved map, else what the old constants and the names said */
export function rawKinds(lists: ListsLike): Record<string, RawCatKind> {
  const cats = lists?.rawCategories ?? [];
  if (lists?.rawCategoryKinds) return Object.fromEntries(Object.entries(lists.rawCategoryKinds).filter(([c]) => cats.includes(c)));
  const out: Record<string, RawCatKind> = {};
  const meat = lists?.meatCategory ?? cats.find((c) => c.includes("لحوم"));
  const pack = lists?.packagingCategory ?? cats.find((c) => c.includes("تغليف"));
  for (const c of cats) {
    if (c === pack) out[c] = "packaging";
    else if (c === meat) out[c] = "meat";
    else if (/دجاج|دواجن|فراخ/.test(c)) out[c] = "chicken";
  }
  return out;
}
export const rawKindOf = (cat: string, lists: ListsLike): RawCatKind | null => rawKinds(lists)[cat] ?? null;
/** the raw categories of these kinds */
export const rawCatsOf = (lists: ListsLike, ...kinds: RawCatKind[]) => new Set(Object.entries(rawKinds(lists)).filter(([, k]) => kinds.includes(k)).map(([c]) => c));
/** the category name of a raw material */
export const rawCatOf = (i: Pick<StockItem, "spec" | "note">) => i.spec?.category ?? i.note ?? "";

type SettingsLike = Pick<MfgSettings, "meatTypes" | "chickenItemId" | "rawFatItemId" | "mincedChickenItemId"> | null | undefined;

export interface ResolvedSetup {
  rawItemId: string | null;
  burger: "beef" | "chicken";
  cuts: (MfgCut & { name?: string })[];
  fatItemId: string | null;
  minceItemId: string | null;
}

/** the product's answers, each one falling back to the old constants when the product has none yet */
export function setupOf(p: Pick<MfgProduct, "setup" | "category"> | undefined, settings: SettingsLike, categories: Pick<MfgCategoryDef, "id" | "burger">[]): ResolvedSetup {
  const s: MfgMethodSetup = p?.setup ?? {};
  return {
    rawItemId: s.rawItemId !== undefined ? s.rawItemId : (settings?.chickenItemId ?? null),
    burger: s.burger ?? categories.find((c) => c.id === p?.category)?.burger ?? "beef",
    cuts: s.cuts ?? (settings?.meatTypes ?? []).map((m) => ({ id: m.id, stockItemId: m.stockItemId, fatGramsPerKg: m.fatGramsPerKg, name: m.name.ar })),
    fatItemId: s.fatItemId !== undefined ? s.fatItemId : (settings?.rawFatItemId ?? null),
    minceItemId: s.minceItemId !== undefined ? s.minceItemId : (settings?.mincedChickenItemId ?? null),
  };
}

/** every stock item a product's method setup points at (to keep it from being deleted, and out of recipes) */
export function setupItemIds(products: Pick<MfgProduct, "setup" | "category" | "method">[], settings: SettingsLike, categories: Pick<MfgCategoryDef, "id" | "burger">[]): { main: Set<string>; fat: Set<string> } {
  const main = new Set<string>();
  const fat = new Set<string>();
  for (const p of products) {
    const r = setupOf(p, settings, categories);
    if (p.method === "chicken" && r.rawItemId) main.add(r.rawItemId);
    if (p.method === "burger") {
      if (r.burger === "beef") {
        for (const c of r.cuts) if (c.stockItemId) main.add(c.stockItemId);
        if (r.fatItemId) fat.add(r.fatItemId);
      } else if (r.minceItemId) main.add(r.minceItemId);
    }
  }
  return { main, fat };
}
