/**
 * From the AI reading to the menu: the review rows the screen edits, the rows written to the cc menu
 * (menuCategories / menuItems / modifierGroups / modifiers), and the log that undoes an import.
 *
 *  • every scanned item becomes a row: «جديد» (new), «تحديث» (update the price/description of the item it matched) or «تخطي»
 *  • each scanned category maps to an existing category (same name) or a new one; the reviewer can remap it
 *  • sizes become a required «الحجم» option group (the smallest size is the item price, the others add the difference),
 *    printed extras become option groups with their prices
 *  • the import writes nothing until the reviewer presses «استيراد»; the undo log removes what it added and puts back
 *    the fields it changed
 */
import type { MenuCategory, MenuItem, MenuTag, Modifier, ModifierGroup } from "@/data/types";
import type { Db } from "@/data/hooks";
import { UNITS_PER_MAJOR as U } from "@/lib/money";
import { uuid } from "@/lib/id";
import { norm } from "../bonbell";
import { suggestRange } from "../codes";
import { findDuplicate, repeatsInScan } from "./dedupe";
import type { MenuExtraction, ScanModifier, ScanSize, ScanTag } from "./schema";

export type RowAction = "new" | "update" | "skip";
export interface ReviewRow {
  key: string;
  /** index of the scanned category it came from */
  scanCat: number;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  /** EGP, as typed (major units) */
  price: number | null;
  sizes: ScanSize[];
  modifiers: ScanModifier[];
  tags: ScanTag[];
  notes: string;
  confidence: "high" | "medium" | "low";
  page: number | null;
  action: RowAction;
  /** the menu item it duplicates (update target) */
  dupOf: string | null;
  dupScore: number;
  /** the row it repeats inside this scan */
  repeatOf: string | null;
}
/** scanned category → "existing:<id>" or "new" (a category with `name` is created) */
export interface CatMap { name: { ar: string; en: string }; target: string }
export interface ReviewState { rows: ReviewRow[]; cats: CatMap[] }

/** the reading + the menu now → rows ready to review (duplicates found, categories matched by name) */
export function toReview(x: MenuExtraction, menu: { cats: Pick<MenuCategory, "id" | "name">[]; items: Pick<MenuItem, "id" | "name" | "price">[] }): ReviewState {
  const cats: CatMap[] = x.categories.map((c) => {
    const hit = menu.cats.find((m) => (norm(c.nameAr) && norm(m.name.ar) === norm(c.nameAr)) || (norm(c.nameEn) && norm(m.name.en) === norm(c.nameEn)));
    return { name: { ar: c.nameAr || c.nameEn, en: c.nameEn || c.nameAr }, target: hit ? `existing:${hit.id}` : "new" };
  });
  const flat = x.categories.flatMap((c, ci) => c.items.map((it) => ({ it, ci })));
  const repeats = repeatsInScan(flat.map(({ it }) => ({ ar: it.nameAr, en: it.nameEn })));
  const taken = new Set<string>();
  const keys = flat.map(() => uuid());
  const rows = flat.map(({ it, ci }, i): ReviewRow => {
    const dup = findDuplicate({ ar: it.nameAr, en: it.nameEn }, menu.items, taken);
    if (dup) taken.add(dup.id);
    const rep = repeats.get(i);
    return {
      key: keys[i],
      scanCat: ci,
      nameAr: it.nameAr || it.nameEn,
      nameEn: it.nameEn || it.nameAr,
      descAr: it.descriptionAr,
      descEn: it.descriptionEn,
      price: it.price,
      sizes: it.sizes,
      modifiers: it.modifiers,
      tags: it.tags,
      notes: it.notes,
      confidence: it.confidence,
      page: it.page,
      // a repeat inside the scan is skipped; a duplicate of the menu updates it (the reviewer can switch to «جديد»)
      action: rep !== undefined ? "skip" : dup ? "update" : "new",
      dupOf: dup?.id ?? null,
      dupScore: dup?.score ?? 0,
      repeatOf: rep !== undefined ? keys[rep] : null,
    };
  });
  return { rows, cats };
}

export const units = (egp: number) => Math.round(egp * U);

/** sizes → one required single-choice group: the smallest size is the base price, each option adds its difference */
export function sizeGroup(sizes: ScanSize[]): { group: Pick<ModifierGroup, "name" | "min" | "max" | "required" | "multi">; options: Pick<Modifier, "name" | "price" | "isDefault">[]; base: number } | null {
  if (sizes.length < 2) return null;
  const sorted = [...sizes].sort((a, b) => a.price - b.price);
  const base = sorted[0].price;
  return {
    base,
    group: { name: { ar: "الحجم", en: "Size" }, min: 1, max: 1, required: true, multi: false },
    options: sorted.map((s, i) => ({ name: { ar: s.nameAr || s.nameEn, en: s.nameEn || s.nameAr }, price: units(Math.max(0, s.price - base)), isDefault: i === 0 })),
  };
}

/** printed extras → option groups the way the cashier reads them (min/max from required and multi) */
export function extraGroups(mods: ScanModifier[]) {
  return mods.map((g) => ({
    group: { name: { ar: g.groupAr || g.groupEn, en: g.groupEn || g.groupAr }, min: g.required ? 1 : 0, max: g.multi ? Math.max(1, g.options.length) : 1, required: g.required, multi: g.multi },
    options: g.options.map((o) => ({ name: { ar: o.nameAr || o.nameEn, en: o.nameEn || o.nameAr }, price: units(o.price), isDefault: false })),
  }));
}

/** the item price in Units: the typed price, else the smallest size */
export function priceOf(r: Pick<ReviewRow, "price" | "sizes">): number {
  const s = sizeGroup(r.sizes);
  if (s) return units(s.base);
  return units(r.price ?? r.sizes[0]?.price ?? 0);
}

/** what the reviewer still has to fix before importing (empty = ready) */
export function problems(st: ReviewState): string[] {
  const out: string[] = [];
  const live = st.rows.filter((r) => r.action !== "skip");
  if (!live.length) out.push("مفيش أصناف مختارة للاستيراد");
  const noPrice = live.filter((r) => priceOf(r) <= 0).length;
  if (noPrice) out.push(`${noPrice} صنف من غير سعر`);
  const noName = live.filter((r) => !r.nameAr.trim()).length;
  if (noName) out.push(`${noName} صنف من غير اسم عربي`);
  return out;
}

export interface UndoLog {
  at: string;
  inserted: { c: "menuCategories" | "menuItems" | "modifierGroups" | "modifiers"; id: string }[];
  updated: { id: string; prev: Partial<MenuItem> }[];
  counts: { categories: number; added: number; updated: number; groups: number };
}

/**
 * Writes the reviewed rows into the menu of `branchId` (null = the main menu). Rows are written one by one so a failure
 * part way leaves an undo log of what was written (the error carries it as `log`).
 */
export async function applyImport(db: Db, st: ReviewState, menu: { cats: MenuCategory[]; items: MenuItem[] }, branchId: string | null): Promise<UndoLog> {
  const log: UndoLog = { at: new Date().toISOString(), inserted: [], updated: [], counts: { categories: 0, added: 0, updated: 0, groups: 0 } };
  try {
    const live = st.rows.filter((r) => r.action !== "skip");
    // categories first: only those that receive at least one new item
    const catId = new Map<number, string>();
    const allCats = [...menu.cats];
    let sort = Math.max(0, ...menu.cats.map((c) => c.sort)) + 1;
    for (const [i, m] of st.cats.entries()) {
      if (m.target.startsWith("existing:")) catId.set(i, m.target.slice(9));
      else if (live.some((r) => r.scanCat === i && r.action === "new")) {
        const range = suggestRange(allCats);
        const row = await db.insert("menuCategories", { name: m.name, sort: sort++, color: "#0d5a53", icon: "utensils", stationId: null, active: true, imageUrl: null, externalRef: null, code: range.from, codeCount: range.count, branchId });
        allCats.push(row);
        log.inserted.push({ c: "menuCategories", id: row.id });
        log.counts.categories++;
        catId.set(i, row.id);
      }
    }
    const nextSort = new Map<string, number>();
    const sortIn = (cat: string) => {
      const n = nextSort.get(cat) ?? Math.max(0, ...menu.items.filter((x) => x.categoryId === cat).map((x) => x.sort)) + 1;
      nextSort.set(cat, n + 1);
      return n;
    };
    for (const r of live) {
      const description = { ar: [r.descAr.trim(), r.notes.trim()].filter(Boolean).join(" — "), en: r.descEn.trim() };
      if (r.action === "update" && r.dupOf) {
        const cur = menu.items.find((x) => x.id === r.dupOf);
        if (!cur) continue;
        const patch: Partial<MenuItem> = { price: priceOf(r) };
        if (description.ar && !cur.description.ar) patch.description = { ar: description.ar, en: cur.description.en || description.en };
        else if (description.en && !cur.description.en) patch.description = { ar: cur.description.ar, en: description.en };
        if (!cur.name.en && r.nameEn) patch.name = { ar: cur.name.ar, en: r.nameEn };
        const prev: Partial<MenuItem> = {};
        for (const k of Object.keys(patch) as (keyof MenuItem)[]) (prev as Record<string, unknown>)[k] = cur[k];
        await db.update("menuItems", cur.id, patch);
        log.updated.push({ id: cur.id, prev });
        log.counts.updated++;
        continue;
      }
      const categoryId = catId.get(r.scanCat);
      if (!categoryId) continue;
      // option groups: sizes, then the printed extras
      const groupIds: string[] = [];
      const sized = sizeGroup(r.sizes);
      const groups = [...(sized ? [{ group: sized.group, options: sized.options }] : []), ...extraGroups(r.modifiers)];
      for (const [gi, g] of groups.entries()) {
        const row = await db.insert("modifierGroups", { ...g.group, sort: gi, externalRef: null, branchId });
        log.inserted.push({ c: "modifierGroups", id: row.id });
        log.counts.groups++;
        groupIds.push(row.id);
        for (const [oi, o] of g.options.entries()) {
          const m = await db.insert("modifiers", { ...o, groupId: row.id, available: true, sort: oi + 1, minQty: 0, maxQty: 1, discount: 0, sideOptionId: null, menuItemId: null });
          log.inserted.push({ c: "modifiers", id: m.id });
        }
      }
      const item = await db.insert("menuItems", {
        categoryId,
        name: { ar: r.nameAr.trim(), en: r.nameEn.trim() || r.nameAr.trim() },
        description,
        price: priceOf(r),
        cost: null, sku: null, stationId: null, modifierGroupIds: groupIds,
        tags: r.tags as MenuTag[],
        prepMinutes: 15, available: true, vatExempt: false, imageUrl: null, sort: sortIn(categoryId), active: true,
        channelPrices: {}, branchPrices: {}, schedule: [], allergens: [], calories: null, comboOf: [],
        hiddenOn: [], offChannels: [], offBranches: [], discount: 0, recommended: false, externalRef: null, branchId,
      });
      log.inserted.push({ c: "menuItems", id: item.id });
      log.counts.added++;
    }
    await db.audit("menu.ai_import", "menuItems", null, { ...log.counts }).catch(() => undefined);
    return log;
  } catch (e) {
    (e as Error & { log?: UndoLog }).log = log;
    throw e;
  }
}

/** takes an import back: items, then their groups and options, then the new categories; changed items get their old values */
export async function undoImport(db: Db, log: UndoLog): Promise<void> {
  const order = ["menuItems", "modifiers", "modifierGroups", "menuCategories"] as const;
  for (const c of order) for (const x of log.inserted.filter((i) => i.c === c).reverse()) await db.remove(c, x.id).catch(() => undefined);
  for (const u of [...log.updated].reverse()) await db.update("menuItems", u.id, u.prev);
  await db.audit("menu.ai_import_undo", "menuItems", null, { ...log.counts }).catch(() => undefined);
}

/** the sample reading the screen offers without a server (demo, screenshots, first look) */
export const SAMPLE_MENU: MenuExtraction = {
  restaurantName: "مطعم سُفرة",
  currency: "EGP",
  warnings: ["سعر «طاجن بامية» مش واضح في الصورة — راجعه"],
  categories: [
    {
      nameAr: "الفطار", nameEn: "Breakfast",
      items: [
        { nameAr: "فول بالزيت الحار", nameEn: "Foul with hot oil", descriptionAr: "طبق فول مدمس بالزيت الحار والكمون", descriptionEn: "Fava beans, chili oil, cumin", price: 35, sizes: [], modifiers: [{ groupAr: "إضافات", groupEn: "Extras", required: false, multi: true, options: [{ nameAr: "بيض مسلوق", nameEn: "Boiled egg", price: 10 }, { nameAr: "طحينة", nameEn: "Tahini", price: 8 }] }], notes: "يقدم مع عيش بلدي", tags: ["veg"], confidence: "high", page: 1 },
        { nameAr: "طعمية محشية", nameEn: "Stuffed falafel", descriptionAr: "", descriptionEn: "", price: 25, sizes: [], modifiers: [], notes: "", tags: ["veg", "popular"], confidence: "high", page: 1 },
        { nameAr: "شكشوكة", nameEn: "Shakshuka", descriptionAr: "بيض بالطماطم والفلفل", descriptionEn: "Eggs, tomato, peppers", price: 55, sizes: [], modifiers: [], notes: "", tags: [], confidence: "medium", page: 1 },
      ],
    },
    {
      nameAr: "الأطباق الرئيسية", nameEn: "Mains",
      items: [
        { nameAr: "كشري", nameEn: "Koshary", descriptionAr: "رز وعدس ومكرونة بالصلصة والدقة والبصل المحمر", descriptionEn: "", price: 45, sizes: [{ nameAr: "صغير", nameEn: "Small", price: 45 }, { nameAr: "وسط", nameEn: "Medium", price: 60 }, { nameAr: "كبير", nameEn: "Large", price: 75 }], modifiers: [], notes: "", tags: ["veg", "popular"], confidence: "high", page: 2 },
        { nameAr: "شاورمة فراخ", nameEn: "Chicken shawarma", descriptionAr: "", descriptionEn: "", price: 95, sizes: [], modifiers: [{ groupAr: "الصوص", groupEn: "Sauce", required: true, multi: false, options: [{ nameAr: "ثومية", nameEn: "Garlic", price: 0 }, { nameAr: "طحينة", nameEn: "Tahini", price: 0 }] }], notes: "", tags: [], confidence: "high", page: 2 },
        { nameAr: "طاجن بامية باللحمة", nameEn: "Okra & beef tagine", descriptionAr: "", descriptionEn: "", price: null, sizes: [], modifiers: [], notes: "", tags: ["chef"], confidence: "low", page: 2 },
        { nameAr: "كشري", nameEn: "Koshary", descriptionAr: "", descriptionEn: "", price: 45, sizes: [], modifiers: [], notes: "", tags: [], confidence: "medium", page: 3 },
      ],
    },
    {
      nameAr: "المشروبات", nameEn: "Drinks",
      items: [
        { nameAr: "عصير قصب", nameEn: "Sugarcane juice", descriptionAr: "", descriptionEn: "", price: 20, sizes: [], modifiers: [], notes: "", tags: [], confidence: "high", page: 3 },
        { nameAr: "شاي بالنعناع", nameEn: "Mint tea", descriptionAr: "", descriptionEn: "", price: 15, sizes: [], modifiers: [], notes: "", tags: [], confidence: "high", page: 3 },
      ],
    },
  ],
};
