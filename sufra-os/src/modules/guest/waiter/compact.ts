/** GuestMenu (the page's live menu) → the compact WaiterMenu sent to /api/ai-waiter and used by the local waiter. */
import type { GuestMenu } from "@/data/repo";
import { UNITS_PER_MAJOR } from "@/lib/money";
import type { WaiterMenu } from "./protocol";

const major = (u: number) => Math.round((u / UNITS_PER_MAJOR) * 100) / 100;

export function compactMenu(menu: GuestMenu): WaiterMenu {
  const p = menu.pricing;
  return {
    restaurant: menu.restaurant.name,
    currency: menu.restaurant.currency || "EGP",
    priceNote: p.priceMode === "inclusive" ? "prices include service and VAT" : `prices exclude ${p.serviceRate / 100}% service and ${p.vatRegistered ? p.vatRate / 100 : 0}% VAT`,
    categories: menu.categories.map((c) => ({ id: c.id, name: c.name })),
    items: menu.items.map((i) => ({ id: i.id, categoryId: i.categoryId, name: i.name, description: i.description, price: major(i.price), tags: i.tags, available: i.available, groupIds: i.modifierGroupIds })),
    groups: menu.modifierGroups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max, options: menu.modifiers.filter((m) => m.groupId === g.id).map((m) => ({ id: m.id, name: m.name, price: major(m.price) })) })),
  };
}
