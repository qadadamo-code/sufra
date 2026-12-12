/** "اطلب تاني" — remember what this phone ordered at a restaurant and suggest it next time (pure + localStorage). */
import type { CartLine } from "./cart";

export interface FavEntry {
  itemId: string;
  modifierIds: string[];
  count: number;
  last: number;
}

export const favKey = (slug: string) => `sufra-guest.favs.${slug}`;

/** fold a placed order into the history (dedup per item + options, newest first, capped) */
export function recordOrder(prev: FavEntry[], lines: Pick<CartLine, "itemId" | "modifierIds" | "qty">[], now: number, cap = 30): FavEntry[] {
  const out = prev.map((e) => ({ ...e }));
  for (const l of lines) {
    const mods = [...l.modifierIds].sort();
    const hit = out.find((e) => e.itemId === l.itemId && e.modifierIds.join() === mods.join());
    if (hit) {
      hit.count += 1;
      hit.last = now;
    } else out.push({ itemId: l.itemId, modifierIds: mods, count: 1, last: now });
  }
  return out.sort((a, b) => b.last - a.last).slice(0, cap);
}

/** what to show: still on the menu and available, most ordered first, then most recent */
export function favourites(entries: FavEntry[], available: (itemId: string) => boolean, max = 6): FavEntry[] {
  return entries.filter((e) => available(e.itemId)).sort((a, b) => b.count - a.count || b.last - a.last).slice(0, max);
}
