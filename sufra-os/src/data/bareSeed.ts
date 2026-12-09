/**
 * The demo tenant with its structure only, for the unit tests: one restaurant ("مطعم سُفرة – الزمالك"), its staff,
 * floor, stations, printers, chart of accounts, storage locations, settings and menu — and no demo transactions,
 * no stock items, no books and no manufactured products. The Cost Control tests bring their own rows
 * (src/lib/costing/testKitchen.ts). Not imported by the app.
 */
import type { Collections } from "./types";
import { COLLECTIONS } from "./types";
import { buildSeed, DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, type Seed, type SeedData } from "./seed";
import { DEFAULT_LISTS } from "@/modules/cc/lib";
import { DEFAULT_CATEGORIES } from "@/lib/costing/defaults";

export { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID };

/** structure kept from the demo seed (transactions, CRM, HR files, stock and books start empty) */
const KEEP = [
  "restaurants", "branches", "memberships", "staffCompensation", "zones", "tables", "floorDecor", "kitchenStations", "printers",
  "menuCategories", "menuItems", "modifierGroups", "modifiers", "settings", "glAccounts", "costCentres", "accountingSettings", "cashAccounts",
  "deliveryZones", "loyaltyPrograms", "storageLocations", "shiftTemplates", "opsSettings", "mfgSettings", "checklistTemplates",
] as const satisfies readonly (keyof Collections)[];

export function buildBareSeed(now: Date = new Date()): Seed {
  const demo = buildSeed(now);
  const R = DEMO_RESTAURANT_ID;
  const data = Object.fromEntries(COLLECTIONS.map((c) => [c, []])) as unknown as SeedData;
  const mine = <T extends { restaurantId?: string; id: string }>(rows: T[]) => rows.filter((r) => (r.restaurantId ?? R) === R || r.id === R);
  for (const c of KEEP) (data[c] as unknown[]) = mine(demo.data[c] as unknown as { restaurantId?: string; id: string }[]);
  data.restaurants = demo.data.restaurants.filter((r) => r.id === R);
  data.tables = data.tables.map((t) => ({ ...t, status: "free" as const, statusSince: null }));
  data.menuItems = data.menuItems.filter((m) => !m.comboOf?.length);
  data.accountingSettings = data.accountingSettings.map((a) => ({ ...a, closedThrough: null, closeHistory: [], payrollEstimate: 0 }));
  // the constants as a new restaurant starts with them: no user types yet, the default lists
  data.mfgSettings = data.mfgSettings.map((s) => ({ ...s, productCategories: DEFAULT_CATEGORIES, lists: { ...DEFAULT_LISTS, rawCategories: s.lists?.rawCategories ?? DEFAULT_LISTS.rawCategories } }));
  // a new restaurant gets its shift checklists the day it starts
  const at = now.toISOString();
  data.checklistTemplates = data.checklistTemplates.map((t) => ({ ...t, createdAt: at, updatedAt: at }));
  const keepIds = new Set(data.memberships.map((m) => m.id));
  const pins = Object.fromEntries(Object.entries(demo.pins).filter(([k]) => keepIds.has(k)));
  const pinHashes = Object.fromEntries(Object.entries(demo.pinHashes).filter(([k]) => keepIds.has(k)));
  return { data, users: demo.users, pins, pinHashes };
}
