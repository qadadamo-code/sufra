/**
 * The menu as the voice layer sees it, adapters from the guest menu / staff menu / smart-waiter menu, and fuzzy matching
 * of spoken words to items and options (Egyptian spelling variants, "ال", plural endings, one typo per long word).
 */
import { norm } from "@/lib/arabic";
import { UNITS_PER_MAJOR } from "@/lib/money";
import type { GuestMenu } from "@/data/repo";
import type { MenuCategory, MenuItem, Modifier, ModifierGroup } from "@/data/types";
import type { WaiterMenu } from "@/modules/guest/waiter/protocol";

export interface VoiceItem {
  id: string;
  categoryId: string;
  name: { ar: string; en: string };
  description: { ar: string; en: string };
  /** major units (EGP) */
  price: number;
  available: boolean;
  tags: string[];
  groupIds: string[];
}
export interface VoiceModifier {
  id: string;
  groupId: string;
  name: { ar: string; en: string };
  price: number;
}
export interface VoiceMenu {
  currency: string;
  categories: { id: string; name: { ar: string; en: string } }[];
  items: VoiceItem[];
  groups: { id: string; name: { ar: string; en: string }; min: number; max: number }[];
  modifiers: VoiceModifier[];
  /** spoken shortcut → item id (voice.staff.aliases) */
  aliases?: { say: string; itemId: string }[];
}

const toMajor = (u: number) => Math.round((u / UNITS_PER_MAJOR) * 100) / 100;

export function fromGuestMenu(m: GuestMenu): VoiceMenu {
  return {
    currency: m.restaurant.currency,
    categories: [...m.categories].sort((a, b) => a.sort - b.sort).map((c) => ({ id: c.id, name: c.name })),
    items: m.items.map((i) => ({ id: i.id, categoryId: i.categoryId, name: i.name, description: i.description, price: toMajor(i.price), available: i.available, tags: [...i.tags], groupIds: i.modifierGroupIds })),
    groups: m.modifierGroups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max })),
    modifiers: m.modifiers.map((x) => ({ id: x.id, groupId: x.groupId, name: x.name, price: toMajor(x.price) })),
  };
}

export function fromStaffMenu(items: MenuItem[], cats: MenuCategory[], groups: ModifierGroup[], mods: Modifier[], currency = "EGP"): VoiceMenu {
  return {
    currency,
    categories: [...cats].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map((c) => ({ id: c.id, name: c.name })),
    items: items.filter((i) => i.active !== false).map((i) => ({ id: i.id, categoryId: i.categoryId, name: i.name, description: i.description ?? { ar: "", en: "" }, price: toMajor(i.price), available: i.available, tags: [...(i.tags ?? [])], groupIds: i.modifierGroupIds ?? [] })),
    groups: groups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max })),
    modifiers: mods.filter((m) => m.available !== false).map((m) => ({ id: m.id, groupId: m.groupId, name: m.name, price: toMajor(m.price) })),
  };
}

export function fromWaiterMenu(m: WaiterMenu): VoiceMenu {
  return {
    currency: m.currency,
    categories: m.categories,
    items: m.items.map((i) => ({ id: i.id, categoryId: i.categoryId, name: i.name, description: i.description, price: i.price, available: i.available, tags: i.tags, groupIds: i.groupIds })),
    groups: m.groups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max })),
    modifiers: m.groups.flatMap((g) => g.options.map((o) => ({ id: o.id, groupId: g.id, name: o.name, price: o.price }))),
  };
}

/* ───────── fuzzy matching ───────── */

/** normalised tokens without "ال"/"وال"/"بال" and common plural/feminine endings */
export function stemTokens(s: string): string[] {
  return norm(s)
    .split(" ")
    .filter(Boolean)
    .map((w) => w.replace(/^(?:وال|بال|فال|ال)(?=..)/, ""))
    .map((w) => (w.length >= 5 && /(?:ات|ين)$/.test(w) ? w.slice(0, -2) : w.length >= 4 && w.endsWith("ه") ? w.slice(0, -1) : w))
    .filter((w) => w.length > 0);
}

/** Levenshtein ≤ limit (small strings only) */
export function within(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
      rowMin = Math.min(rowMin, prev[j]);
    }
    if (rowMin > limit) return false;
  }
  return prev[b.length] <= limit;
}

export function tokenLike(said: string, name: string): boolean {
  if (said === name) return true;
  if (said.length >= 3 && name.length >= 3 && (said.startsWith(name) || name.startsWith(said))) return true;
  if (said.length >= 4 && name.length >= 4) return within(said, name, 1);
  return false;
}

export interface ItemMatch {
  item: VoiceItem;
  score: number;
  /** how many name tokens were heard */
  hits: number;
}

function scoreName(saidToks: string[], name: string): { score: number; hits: number } {
  const nameToks = stemTokens(name).filter((t) => t.length >= 2);
  if (!nameToks.length) return { score: 0, hits: 0 };
  let hits = 0;
  for (const nt of nameToks) if (saidToks.some((s) => tokenLike(s, nt))) hits++;
  // the first word of a dish name is the dish ("ملوخية" → «ملوخية بالفراخ»): enough on its own when it is long
  const lead = nameToks[0].length >= 3 && saidToks.some((s) => tokenLike(s, nameToks[0]));
  return { score: lead ? Math.max(0.6, hits / nameToks.length) : hits / nameToks.length, hits };
}

/** Items a phrase mentions, best first. `min` is the share of the name's words that must be heard. */
export function matchItems(text: string, menu: VoiceMenu, min = 0.6): ItemMatch[] {
  const said = stemTokens(text);
  if (!said.length) return [];
  const t = norm(text);
  const out: ItemMatch[] = [];
  const aliasHit = (menu.aliases ?? []).find((a) => a.say && t.includes(norm(a.say)));
  for (const item of menu.items) {
    if (aliasHit?.itemId === item.id) {
      out.push({ item, score: 2, hits: 9 });
      continue;
    }
    const ar = scoreName(said, item.name.ar);
    const en = scoreName(said, item.name.en);
    const best = ar.score >= en.score ? ar : en;
    if (best.score >= min && best.hits > 0) out.push({ item, ...best });
  }
  return out.sort((a, b) => b.score - a.score || b.hits - a.hits || Number(b.item.available) - Number(a.item.available) || b.item.name.ar.length - a.item.name.ar.length);
}

export const bestItem = (text: string, menu: VoiceMenu): VoiceItem | null => matchItems(text, menu)[0]?.item ?? null;

/** options that belong to an item */
export const modifiersOf = (menu: VoiceMenu, item: VoiceItem) => menu.modifiers.filter((m) => item.groupIds.includes(m.groupId));

/** Find a category by spoken name */
export function matchCategory(text: string, menu: VoiceMenu): VoiceMenu["categories"][number] | null {
  const said = stemTokens(text);
  let best: { c: VoiceMenu["categories"][number]; s: number } | null = null;
  for (const c of menu.categories) {
    const s = Math.max(scoreName(said, c.name.ar).score, scoreName(said, c.name.en).score);
    if (s >= 0.6 && (!best || s > best.s)) best = { c, s };
  }
  return best?.c ?? null;
}
