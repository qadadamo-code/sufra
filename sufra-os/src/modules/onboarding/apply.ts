/**
 * Applying a preset: works out what to write (pure `planApply`), then writes it (`applyPlan`). Nothing the restaurant
 * already has is removed or renamed: categories, stations and option groups are only added when no row of the same
 * name exists, and settings keep every field the profile does not own.
 */
import type { Db } from "@/data/hooks";
import type { KitchenStation, MenuCategory, Modifier, ModifierGroup, Settings } from "@/data/types";
import type { SalesChannelDef } from "@/data/channels";
import type { RestaurantProfile } from "@/data/posMenuTypes";
import { major } from "@/lib/money";

export interface ApplyContext {
  settings: Pick<Settings, "tax" | "tipsEnabled" | "discountApprovalPct" | "salesChannels" | "kitchen" | "invoice"> | null;
  categories: Pick<MenuCategory, "id" | "name">[];
  stations: Pick<KitchenStation, "id" | "name">[];
  groups: Pick<ModifierGroup, "id" | "name">[];
  now: string;
}

export interface ApplyPlan {
  settings: Partial<Settings> & { profile: RestaurantProfile };
  stations: { key: string; name: string; color: string; sort: number }[];
  categories: { key: string; name: string; nameEn: string; color: string; stationKey: string; sort: number }[];
  groups: { key: string; name: string; min: number; max: number; required: boolean; options: { name: string; price: number; isDefault: boolean }[] }[];
  summary: { stations: number; categories: number; groups: number; channels: number };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const has = (rows: { name: { ar: string; en: string } }[], name: string) => rows.some((r) => same(r.name.ar, name) || same(r.name.en, name));

/** the sales channels the order types switch on (kept ids so old orders still find theirs) */
export function channelsFor(p: RestaurantProfile, current: SalesChannelDef[] | undefined, vat: boolean): SalesChannelDef[] {
  const svc = (m: "dine_in" | "takeaway" | "delivery") => p.pos.serviceCharge.rate > 0 && p.pos.serviceCharge.modes.includes(m);
  const want: SalesChannelDef[] = [
    { id: "dine_in", name: "صالة", kind: "dine_in", level: 1, tax: vat, service: svc("dine_in"), visible: p.pos.orderTypes.dineIn },
    { id: "takeaway", name: "تيك أواي", kind: "takeaway", level: 1, tax: vat, service: svc("takeaway"), visible: p.pos.orderTypes.takeaway },
    { id: "delivery", name: "توصيل", kind: "delivery", level: 2, tax: vat, service: svc("delivery"), visible: p.pos.orderTypes.delivery },
    { id: "aggregator", name: "تطبيقات التوصيل", kind: "aggregator", level: 3, tax: vat, service: false, visible: p.pos.orderTypes.aggregator, markupPct: p.menu.aggregatorMarkupPct || undefined },
  ];
  if (!current?.length) return want;
  // a restaurant that already defined its channels keeps them; only visibility of the four kinds follows the profile
  const on = { dine_in: p.pos.orderTypes.dineIn, takeaway: p.pos.orderTypes.takeaway, delivery: p.pos.orderTypes.delivery, aggregator: p.pos.orderTypes.aggregator };
  return current.map((c) => ({ ...c, visible: on[c.kind] ? c.visible : false }));
}

export function planApply(profile: RestaurantProfile, ctx: ApplyContext): ApplyPlan {
  const p: RestaurantProfile = { ...profile, appliedAt: ctx.now };
  const s = ctx.settings;
  const vat = !!s?.tax.vatRegistered;
  const channels = channelsFor(p, s?.salesChannels, vat);
  const settings: ApplyPlan["settings"] = {
    profile: p,
    tipsEnabled: p.pos.tips.on,
    discountApprovalPct: p.pos.approvals.maxDiscountPct,
    salesChannels: channels,
    kitchen: { amberMin: p.kitchen.amberMin, redMin: p.kitchen.redMin, sound: p.kitchen.sound },
    ...(s ? { tax: { ...s.tax, serviceRate: p.pos.serviceCharge.rate, serviceModes: p.pos.serviceCharge.modes } } : {}),
    ...(s ? { invoice: { ...s.invoice, showLogo: p.receipt.showLogo, showQr: p.receipt.showQr, showWaiter: p.receipt.waiter, paperWidth: p.receipt.paper === "58" ? 58 : 80 } } : {}),
  };
  const stations = p.kitchen.stations.filter((x) => !has(ctx.stations, x.name)).map((x, i) => ({ ...x, sort: ctx.stations.length + i }));
  const categories = p.menu.categories.filter((c) => !has(ctx.categories, c.name)).map((c, i) => ({ key: c.key, name: c.name, nameEn: c.nameEn, color: c.color, stationKey: c.station, sort: ctx.categories.length + i }));
  const groups = p.notes.modifierTemplates.filter((g) => !has(ctx.groups, g.name)).map((g) => ({ key: g.key, name: g.name, min: g.required ? Math.max(1, g.min) : g.min, max: g.max, required: g.required, options: g.options.map((o) => ({ name: o.name, price: o.price, isDefault: !!o.isDefault })) }));
  return { settings, stations, categories, groups, summary: { stations: stations.length, categories: categories.length, groups: groups.length, channels: channels.filter((c) => c.visible).length } };
}

/** writes a plan: settings first, then stations, categories (pointing at their station) and option groups with options */
export async function applyPlan(db: Db, plan: ApplyPlan, opts: { settingsId: string | null; branchId: string | null; existingStations: Pick<KitchenStation, "id" | "name">[] }) {
  if (opts.settingsId) await db.update("settings", opts.settingsId, plan.settings as Partial<Settings>);
  const stationIds = new Map<string, string>();
  for (const st of opts.existingStations) for (const x of plan.settings.profile.kitchen.stations) if (same(st.name.ar, x.name)) stationIds.set(x.key, st.id);
  if (opts.branchId)
    for (const st of plan.stations) {
      const row = await db.insert("kitchenStations", { branchId: opts.branchId, name: { ar: st.name, en: st.name }, color: st.color, printerId: null, sort: st.sort } as Omit<KitchenStation, "id" | "restaurantId" | "createdAt" | "updatedAt">);
      stationIds.set(st.key, row.id);
    }
  for (const c of plan.categories)
    await db.insert("menuCategories", { name: { ar: c.name, en: c.nameEn }, sort: c.sort, color: c.color, icon: "utensils", stationId: stationIds.get(c.stationKey) ?? null, active: true } as Omit<MenuCategory, "id" | "restaurantId" | "createdAt" | "updatedAt">);
  for (const [gi, g] of plan.groups.entries()) {
    const row = await db.insert("modifierGroups", { name: { ar: g.name, en: g.name }, min: g.min, max: g.max, sort: gi, required: g.required, multi: g.max > 1 } as Omit<ModifierGroup, "id" | "restaurantId" | "createdAt" | "updatedAt">);
    for (const [oi, o] of g.options.entries())
      await db.insert("modifiers", { groupId: row.id, name: { ar: o.name, en: o.name }, price: major(o.price), isDefault: o.isDefault, available: true, sort: oi } as Omit<Modifier, "id" | "restaurantId" | "createdAt" | "updatedAt">);
  }
  await db.audit("profile.apply", "settings", opts.settingsId, { type: plan.settings.profile.businessType, size: plan.settings.profile.size, ...plan.summary });
}
