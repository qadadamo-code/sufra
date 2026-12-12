/**
 * Reading the restaurant profile (settings.profile) and the small rules the cashier, menu and kitchen take from it.
 * Pure: every screen calls these with the rows it already has.
 */
import type { CategoryPreset, RestaurantProfile } from "@/data/posMenuTypes";
import { DEFAULT_PROFILE } from "./presets";

type Partialish = { [K in keyof RestaurantProfile]?: RestaurantProfile[K] extends object ? Partial<RestaurantProfile[K]> : RestaurantProfile[K] };

/** the saved profile with every missing part filled from the defaults (older restaurants have none) */
export function profileOf(s: { profile?: unknown } | null | undefined): RestaurantProfile {
  const p = (s?.profile ?? null) as Partialish | null;
  if (!p || typeof p !== "object") return DEFAULT_PROFILE;
  const d = DEFAULT_PROFILE;
  return {
    ...d,
    ...(p as Partial<RestaurantProfile>),
    pos: { ...d.pos, ...(p.pos ?? {}), approvals: { ...d.pos.approvals, ...(p.pos?.approvals ?? {}) }, dayClose: { ...d.pos.dayClose, ...(p.pos?.dayClose ?? {}) }, tips: { ...d.pos.tips, ...(p.pos?.tips ?? {}) }, staffMeals: { ...d.pos.staffMeals, ...(p.pos?.staffMeals ?? {}) }, multiCurrency: { ...d.pos.multiCurrency, ...(p.pos?.multiCurrency ?? {}) }, roundingByMethod: { ...d.pos.roundingByMethod, ...(p.pos?.roundingByMethod ?? {}) } },
    menu: { ...d.menu, ...(p.menu ?? {}) },
    notes: { ...d.notes, ...(p.notes ?? {}) },
    kitchen: { ...d.kitchen, ...(p.kitchen ?? {}) },
    receipt: { ...d.receipt, ...(p.receipt ?? {}) },
    roles: (p.roles as RestaurantProfile["roles"]) ?? d.roles,
  };
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ");

/** the category template a menu category matches: by its name (Arabic or English), whole or in part */
export function categoryPresetFor(profile: RestaurantProfile, name: { ar?: string; en?: string } | string | null | undefined): CategoryPreset | null {
  if (!name) return null;
  const names = (typeof name === "string" ? [name] : [name.ar ?? "", name.en ?? ""]).map(norm).filter(Boolean);
  if (!names.length) return null;
  const cats = profile.menu.categories;
  return (
    cats.find((c) => names.some((n) => n === norm(c.name) || n === norm(c.nameEn))) ??
    cats.find((c) => names.some((n) => n.includes(norm(c.name)) || norm(c.name).includes(n) || (c.nameEn && n.includes(norm(c.nameEn))))) ??
    null
  );
}

/**
 * the quick-note chips of an item: its category's notes first, then the restaurant's general notes, then what the
 * cashiers typed most (when learning is on); no duplicates, at most `maxChips`.
 */
export function notesFor(profile: RestaurantProfile, categoryName: { ar?: string; en?: string } | string | null | undefined, learned: string[] = []): string[] {
  const cat = categoryPresetFor(profile, categoryName);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (x: string) => {
    const k = norm(x);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(x.trim());
  };
  for (const n of cat?.notes ?? []) add(n);
  for (const n of profile.notes.general) add(n);
  if (profile.notes.learnFromHistory) for (const n of learned) add(n);
  return out.slice(0, Math.max(1, profile.notes.maxChips));
}

/** is this note an allergy warning (shown red on the kitchen screen and ticket) */
export const isAllergyNote = (profile: RestaurantProfile, note: string) => {
  const n = norm(note);
  return !!n && profile.notes.allergyKeywords.some((k) => n.includes(norm(k)));
};

/** a note for the kitchen only (not printed on the guest's receipt) starts with the profile's prefix */
export const isKitchenOnly = (profile: RestaurantProfile, note: string) => !!profile.notes.kitchenOnlyPrefix && note.trim().startsWith(profile.notes.kitchenOnlyPrefix);
/** the note as the guest's receipt shows it: kitchen-only notes are dropped, and none at all unless the profile prints notes there */
export const receiptNote = (profile: RestaurantProfile, note: string) => (!profile.notes.notesOnReceipt || isKitchenOnly(profile, note) ? "" : note.trim());
/** the note as the kitchen shows it: the kitchen-only mark taken off */
export const kitchenNote = (profile: RestaurantProfile, note: string) => (isKitchenOnly(profile, note) ? note.trim().slice(profile.notes.kitchenOnlyPrefix.length).trim() : note.trim());

export type ReasonKind = "discount" | "void" | "refund" | "comp";
/** the reason chips of an action, as {ar, en} for the reason pickers */
export function reasonsOf(profile: RestaurantProfile, kind: ReasonKind): { ar: string; en: string }[] {
  const list = kind === "discount" ? profile.pos.discountReasons : kind === "void" ? profile.pos.voidReasons : kind === "refund" ? profile.pos.refundReasons : profile.pos.compReasons;
  return list.filter((x) => x.trim()).map((x) => ({ ar: x, en: x }));
}

/** does a discount of `pct` need a manager */
export const discountNeedsApproval = (profile: RestaurantProfile, pct: number) => pct > profile.pos.approvals.maxDiscountPct + 1e-9;

/** the service charge rate of an order (0 when the order type has none or the table has fewer guests than the minimum) */
export function serviceRateFor(profile: RestaurantProfile, mode: "dine_in" | "takeaway" | "delivery", guests: number): number {
  const s = profile.pos.serviceCharge;
  if (!s.rate || !s.modes.includes(mode)) return 0;
  if (mode === "dine_in" && s.minGuests > 0 && guests < s.minGuests) return 0;
  return s.rate;
}

/** an amount in EGP shown in another accepted currency (rounded to 2 places), null when that currency is not accepted */
export function inCurrency(profile: RestaurantProfile, egp: number, code: string): number | null {
  if (!profile.pos.multiCurrency.on) return null;
  const c = profile.pos.multiCurrency.currencies.find((x) => x.code === code);
  if (!c || !(c.rate > 0)) return null;
  return Math.round((egp / c.rate) * 100) / 100;
}

/** the total rounded the way the profile says (0 = untouched) */
export function roundTotal(profile: RestaurantProfile, egp: number): number {
  const step = profile.pos.rounding;
  if (!step) return egp;
  return Math.round(Math.round(egp / step) * step * 100) / 100;
}

/** the day-close steps still to do: required ones not ticked block the close */
export function dayCloseBlockers(profile: RestaurantProfile, done: Set<string>): string[] {
  return profile.pos.dayClose.steps.filter((s) => s.required && !done.has(s.id)).map((s) => s.label);
}
