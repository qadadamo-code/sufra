/**
 * الخيارات الإجبارية (Saqr 2026-12-10): a menu item whose required option groups are not filled by its default options
 * opens the options sheet before it goes on the bill; a line still missing them shows yellow, and the bill can't be sent
 * to the kitchen or paid until every line has its required options.
 */
import type { MenuItem, Modifier, ModifierGroup, OrderItem } from "@/data/types";

/** how many options the group needs (min, or 1 for a group marked required) */
export const groupNeed = (g: ModifierGroup) => Math.max(g.min ?? 0, g.required ? 1 : 0);

/** the item's required groups that `chosen` does not fill. Groups with no option on sale here (`mods`) are skipped. */
export function missingGroups(item: Pick<MenuItem, "modifierGroupIds">, chosen: { groupId: string }[], groups: ModifierGroup[], mods: Pick<Modifier, "groupId">[]): ModifierGroup[] {
  const out: ModifierGroup[] = [];
  for (const id of item.modifierGroupIds ?? []) {
    const g = groups.find((x) => x.id === id);
    if (!g) continue;
    const need = groupNeed(g);
    if (!need || !mods.some((m) => m.groupId === g.id)) continue;
    if (chosen.filter((c) => c.groupId === g.id).length < need) out.push(g);
  }
  return out;
}

/** bill lines (not void) whose item still lacks required options */
export function incompleteLines(lines: OrderItem[], items: MenuItem[], groups: ModifierGroup[], mods: Pick<Modifier, "groupId">[]): Set<string> {
  const out = new Set<string>();
  for (const l of lines) {
    if (l.status === "void") continue;
    const it = items.find((x) => x.id === l.itemId);
    if (it && missingGroups(it, l.modifiers, groups, mods).length) out.add(l.id);
  }
  return out;
}
