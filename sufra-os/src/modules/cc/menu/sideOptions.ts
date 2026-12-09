/**
 * الخيارات الجانبية (Mohammed 2026-11-23): the one place an option's name (Arabic and English), price and availability are
 * set. A group on an item only picks options from this list and sets how many times each may be picked; it cannot change
 * the price. An option may stand for a menu item (a burger chosen inside a box) so that item's sales count it.
 */
import type { MenuItem, Modifier } from "@/data/types";
import type { MfgLists } from "@/data/productionTypes";
import { uuid } from "@/lib/id";
import { UNITS_PER_MAJOR as U } from "@/lib/money";
import { norm } from "./bonbell";

export type SideOpt = NonNullable<MfgLists["sideOptions"]>[number];

/** الإضافات لكل فرع (Saqr 2026-11-28): the branch's own side options; the main branch (or no branch) keeps the main list */
export const sideOptionsOf = (lists: Pick<MfgLists, "sideOptions" | "sideOptionsByBranch"> | null | undefined, branchId: string | null, main: string | null): SideOpt[] =>
  (branchId && branchId !== main ? lists?.sideOptionsByBranch?.[branchId] : undefined) ?? lists?.sideOptions ?? [];
/** the lists with the branch's side options replaced */
export const withSideOptionsFor = (lists: MfgLists, branchId: string | null, main: string | null, next: SideOpt[]): MfgLists =>
  branchId && branchId !== main ? { ...lists, sideOptionsByBranch: { ...(lists.sideOptionsByBranch ?? {}), [branchId]: next } } : { ...lists, sideOptions: next };
/** every branch's side options by id (the main list first): أصناف البيع costs each option once */
export const allSideOptions = (lists: Pick<MfgLists, "sideOptions" | "sideOptionsByBranch"> | null | undefined): SideOpt[] => {
  const seen = new Map<string, SideOpt>();
  for (const o of [...(lists?.sideOptions ?? []), ...Object.values(lists?.sideOptionsByBranch ?? {}).flat()]) if (!seen.has(o.id)) seen.set(o.id, o);
  return [...seen.values()];
};

export type OptPart = { itemId: string; qty: number };
/** مكونات الخيار (Saqr 2026-12-03): the menu items inside an option and how many of each; an option set before that is its one item */
export const partsOf = (o: Pick<SideOpt, "parts" | "menuItemId">): OptPart[] =>
  o.parts?.length ? o.parts.filter((p) => p.itemId && p.qty > 0) : o.menuItemId ? [{ itemId: o.menuItemId, qty: 1 }] : [];
/** modifier id → the parts of its side option, for options whose parts were set (stock deduction and sales counts) */
export function modPartsMap(lists: Pick<MfgLists, "sideOptions" | "sideOptionsByBranch"> | null | undefined, mods: Pick<Modifier, "id" | "sideOptionId">[]): Map<string, OptPart[]> {
  const byId = new Map(allSideOptions(lists).filter((o) => o.parts?.length).map((o) => [o.id, partsOf(o)]));
  const out = new Map<string, OptPart[]>();
  for (const m of mods) { const p = m.sideOptionId ? byId.get(m.sideOptionId) : undefined; if (p?.length) out.set(m.id, p); }
  return out;
}

/** the modifier columns that come from the side option */
export const modFieldsOf = (o: SideOpt) => ({
  name: { ar: o.nameAr?.trim() || o.name, en: o.name },
  price: Math.round(o.price * U),
  available: o.available !== false,
  sideOptionId: o.id,
  menuItemId: o.menuItemId ?? null,
});

/**
 * سعر الإضافة حسب قناة البيع (Saqr 2026-12-04): the modifiers with the price of the channel's level (2 or 3) from their side
 * option in this branch's list; a level with no price keeps price 1.
 */
export function modsAtLevel<M extends Pick<Modifier, "price" | "sideOptionId">>(lists: Pick<MfgLists, "sideOptions" | "sideOptionsByBranch"> | null | undefined, branchId: string | null, mods: M[], level: number): M[] {
  if (level !== 2 && level !== 3) return mods;
  const k = level === 2 ? "price2" : "price3";
  const byId = new Map(sideOptionsOf(lists, branchId, null).map((o) => [o.id, o]));
  return mods.map((m) => {
    const p = m.sideOptionId ? byId.get(m.sideOptionId)?.[k] : undefined;
    return p && p > 0 ? { ...m, price: Math.round(p * U) } : m;
  });
}

/** does a modifier already match its side option? */
export const inStep = (m: Modifier, o: SideOpt) => {
  const f = modFieldsOf(o);
  return m.name.ar === f.name.ar && m.name.en === f.name.en && m.price === f.price && m.available === f.available && (m.menuItemId ?? null) === f.menuItemId;
};

export interface LinkPlan {
  /** the list after linking (options added for modifiers that had none, menu items matched by name) */
  library: SideOpt[];
  libraryChanged: boolean;
  /** modifiers to tie to their side option (only the link: name and price stay as they are until the option is edited) */
  links: { id: string; sideOptionId: string; menuItemId: string | null }[];
}

/**
 * Ties every option on the menu to the side options list, by English name: an option with no match is added to the list
 * with its own price. A side option never decided on (menuItemId undefined) whose name is a menu item's name stands for it.
 */
export function linkPlan(library: SideOpt[], mods: Modifier[], items: Pick<MenuItem, "id" | "name">[]): LinkPlan {
  const lib = library.map((o) => ({ ...o }));
  let changed = false;
  const byName = new Map(lib.map((o) => [norm(o.name), o]));
  const itemByName = new Map<string, string>();
  for (const i of items) for (const n of [i.name.en, i.name.ar]) if (norm(n) && !itemByName.has(norm(n))) itemByName.set(norm(n), i.id);
  const links: LinkPlan["links"] = [];
  for (const m of mods) {
    if (m.sideOptionId && lib.some((o) => o.id === m.sideOptionId)) continue;
    const key = norm(m.name.en || m.name.ar);
    if (!key) continue;
    let o = byName.get(key);
    if (!o) {
      o = { id: uuid(), name: m.name.en || m.name.ar, ...(m.name.ar && m.name.ar !== m.name.en ? { nameAr: m.name.ar } : {}), price: m.price / U, available: true };
      lib.push(o);
      byName.set(key, o);
      changed = true;
    }
    links.push({ id: m.id, sideOptionId: o.id, menuItemId: null });
  }
  for (const o of lib) {
    if (o.menuItemId !== undefined) continue;
    o.menuItemId = itemByName.get(norm(o.name)) ?? itemByName.get(norm(o.nameAr)) ?? null;
    changed = true;
  }
  const libById = new Map(lib.map((o) => [o.id, o]));
  for (const l of links) l.menuItemId = libById.get(l.sideOptionId)?.menuItemId ?? null;
  // options already tied whose side option now stands for a menu item
  for (const m of mods) {
    const o = m.sideOptionId ? libById.get(m.sideOptionId) : undefined;
    if (o && (o.menuItemId ?? null) !== (m.menuItemId ?? null) && !links.some((l) => l.id === m.id)) links.push({ id: m.id, sideOptionId: o.id, menuItemId: o.menuItemId ?? null });
  }
  return { library: lib, libraryChanged: changed, links };
}
