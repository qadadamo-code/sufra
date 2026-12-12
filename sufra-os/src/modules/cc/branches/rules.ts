/**
 * 2. قواعد وشروط كل فرع: the rule catalogue, org → brand → branch inheritance with "locked by HQ", effective dates,
 * and the checks the POS / delivery / reservations call to apply a branch's rules. Pure.
 */
import type { Localized } from "@/data/types";
import type { ResolvedRule, RuleKey, RuleLayer, RuleScope, RuleValue } from "@/data/branchTypes";
import { major, type Units } from "@/lib/money";

export type RuleType = "bp" | "money" | "int" | "km" | "bool" | "list" | "enum" | "minutes";
export type RuleGroup = "pricing" | "menu" | "discount" | "void" | "cash" | "checklist" | "delivery" | "reservation" | "tip";
export interface RuleDef {
  key: RuleKey;
  group: RuleGroup;
  type: RuleType;
  label: Localized;
  help: Localized;
  default: RuleValue;
  min?: number;
  max?: number;
  options?: string[];
}

const d = (key: RuleKey, group: RuleGroup, type: RuleType, ar: string, en: string, def: RuleValue, extra: Partial<RuleDef> = {}, helpAr = "", helpEn = ""): RuleDef => ({
  key, group, type, label: { ar, en }, help: { ar: helpAr, en: helpEn }, default: def, ...extra,
});

export const RULES: RuleDef[] = [
  d("price.adjustBp", "pricing", "bp", "تعديل الأسعار عن المنيو الرئيسي", "Price adjustment vs central menu", 0, { min: -5000, max: 5000 }, "موجب = أغلى، سالب = أرخص (مثلاً فرع الساحل +١٠٪)", "Positive = dearer, negative = cheaper"),
  d("price.roundTo", "pricing", "int", "تقريب السعر لأقرب (جنيه)", "Round prices to (pounds)", 0, { min: 0, max: 50 }, "٠ = من غير تقريب، ٥ = لأقرب ٥ جنيه", "0 = none"),
  d("menu.hiddenCategories", "menu", "list", "فئات مش متاحة في الفرع", "Categories not sold here", []),
  d("menu.hiddenItems", "menu", "list", "أصناف مش متاحة في الفرع", "Items not sold here", []),
  d("discount.maxBp", "discount", "bp", "أقصى خصم مسموح", "Max discount allowed", 1500, { min: 0, max: 10000 }),
  d("discount.reasons", "discount", "list", "أسباب الخصم المسموحة", "Allowed discount reasons", ["عميل دائم", "تعويض", "موظفين", "مناسبة"]),
  d("void.maxWithoutApproval", "void", "money", "أقصى إلغاء من غير موافقة", "Max void without approval", major(150), { min: 0 }),
  d("void.maxCountPerShift", "void", "int", "أقصى عدد إلغاءات في الوردية", "Max voids per shift", 5, { min: 0, max: 100 }),
  d("cash.drawerMax", "cash", "money", "أقصى نقدية في الدرج", "Max cash in drawer", major(20000), { min: 0 }),
  d("cash.safeDropAt", "cash", "money", "ترحيل للخزينة عند", "Safe drop at", major(15000), { min: 0 }),
  d("checklist.opening", "checklist", "list", "قوائم الفتح المطلوبة", "Required opening checklists", ["opening"]),
  d("checklist.closing", "checklist", "list", "قوائم القفل المطلوبة", "Required closing checklists", ["closing"]),
  d("delivery.radiusKm", "delivery", "km", "نطاق التوصيل (كم)", "Delivery radius (km)", 6, { min: 0, max: 50 }),
  d("delivery.minOrder", "delivery", "money", "الحد الأدنى للطلب", "Minimum order", major(150), { min: 0 }),
  d("delivery.fee", "delivery", "money", "رسوم التوصيل", "Delivery fee", major(25), { min: 0 }),
  d("reservation.maxParty", "reservation", "int", "أقصى عدد في الحجز", "Max party size", 12, { min: 1, max: 200 }),
  d("reservation.leadMin", "reservation", "minutes", "الحجز قبلها بـ (دقيقة)", "Book at least (min) ahead", 60, { min: 0, max: 10080 }),
  d("reservation.depositAboveParty", "reservation", "int", "عربون للحجز فوق", "Deposit for parties above", 8, { min: 0, max: 200 }),
  d("reservation.depositPerGuest", "reservation", "money", "العربون للفرد", "Deposit per guest", major(100), { min: 0 }),
  d("reservation.holdMin", "reservation", "minutes", "مدة حجز الترابيزة بعد الميعاد", "Hold table after start (min)", 15, { min: 0, max: 120 }),
  d("tip.allowed", "tip", "bool", "قبول البقشيش", "Accept tips", true),
  d("tip.mode", "tip", "enum", "توزيع البقشيش", "Tip distribution", "pooled", { options: ["pooled", "individual", "house"] }),
  d("tip.suggestedBp", "tip", "bp", "نسبة البقشيش المقترحة", "Suggested tip", 1000, { min: 0, max: 3000 }),
  d("tip.houseShareBp", "tip", "bp", "نصيب المحل من البقشيش", "House share of tips", 0, { min: 0, max: 5000 }),
];
export const RULE_BY_KEY = new Map(RULES.map((r) => [r.key, r]));
export const RULE_GROUPS: { id: RuleGroup; label: Localized }[] = [
  { id: "pricing", label: { ar: "الأسعار", en: "Pricing" } },
  { id: "menu", label: { ar: "إتاحة المنيو", en: "Menu availability" } },
  { id: "discount", label: { ar: "الخصومات", en: "Discounts" } },
  { id: "void", label: { ar: "الإلغاءات", en: "Voids" } },
  { id: "cash", label: { ar: "حدود النقدية", en: "Cash limits" } },
  { id: "checklist", label: { ar: "قوائم الفتح والقفل", en: "Opening / closing" } },
  { id: "delivery", label: { ar: "التوصيل", en: "Delivery" } },
  { id: "reservation", label: { ar: "الحجوزات", en: "Reservations" } },
  { id: "tip", label: { ar: "البقشيش", en: "Tipping" } },
];

/** is a value valid for its rule? returns the reason when not */
export function checkValue(key: RuleKey, v: RuleValue): Localized | null {
  const def = RULE_BY_KEY.get(key);
  if (!def) return { ar: "قاعدة غير معروفة", en: "Unknown rule" };
  if (def.type === "bool") return typeof v === "boolean" ? null : { ar: "نعم أو لا", en: "Yes or no" };
  if (def.type === "list") return Array.isArray(v) ? null : { ar: "قائمة", en: "A list" };
  if (def.type === "enum") return typeof v === "string" && def.options?.includes(v) ? null : { ar: "اختيار غير متاح", en: "Not an option" };
  if (typeof v !== "number" || !Number.isFinite(v)) return { ar: "رقم", en: "A number" };
  if (def.min !== undefined && v < def.min) return { ar: `أقل قيمة ${def.min}`, en: `Minimum ${def.min}` };
  if (def.max !== undefined && v > def.max) return { ar: `أعلى قيمة ${def.max}`, en: `Maximum ${def.max}` };
  return null;
}

const ORDER: RuleScope[] = ["org", "brand", "branch"];
const active = (l: RuleLayer, today: string) => !l.effectiveFrom || l.effectiveFrom <= today;

/**
 * The rules a branch works with today: the catalogue default, then the org layer, the brand layer, the branch layer.
 * A key locked by a higher layer cannot be changed below it (the lower override is reported as ignored).
 * Layers that start in the future are skipped; of two layers of the same scope, the later effective one wins.
 */
export function resolveRules(layers: RuleLayer[], ids: { orgId: string; brandId: string | null; branchId: string }, today: string): Map<RuleKey, ResolvedRule> {
  const mine = layers
    .filter((l) => (l.scope === "org" && l.scopeId === ids.orgId) || (l.scope === "brand" && l.scopeId === ids.brandId) || (l.scope === "branch" && l.scopeId === ids.branchId))
    .filter((l) => active(l, today))
    .sort((a, b) => ORDER.indexOf(a.scope) - ORDER.indexOf(b.scope) || (a.effectiveFrom ?? "").localeCompare(b.effectiveFrom ?? ""));
  const out = new Map<RuleKey, ResolvedRule>();
  for (const def of RULES) out.set(def.key, { key: def.key, value: def.default, source: "default", locked: false, lockedBy: null, ignoredOverride: false });
  for (const l of mine)
    for (const def of RULES) {
      const cur = out.get(def.key)!;
      const v = l.values[def.key];
      if (v !== undefined) {
        if (cur.locked && cur.lockedBy !== l.scope) cur.ignoredOverride = true;
        else if (!checkValue(def.key, v)) out.set(def.key, { ...cur, value: v, source: l.scope });
      }
      if (l.locked.includes(def.key) && !cur.locked) {
        const now = out.get(def.key)!;
        out.set(def.key, { ...now, locked: true, lockedBy: l.scope });
      }
    }
  return out;
}
export const ruleValue = <T extends RuleValue>(rules: Map<RuleKey, ResolvedRule>, key: RuleKey) => (rules.get(key)?.value ?? RULE_BY_KEY.get(key)!.default) as T;

/** may this scope change this key? (a lock from a higher layer forbids it) */
export function canOverride(rules: Map<RuleKey, ResolvedRule>, key: RuleKey, scope: RuleScope): boolean {
  const r = rules.get(key);
  if (!r?.locked || !r.lockedBy) return true;
  return ORDER.indexOf(scope) <= ORDER.indexOf(r.lockedBy);
}

/** set (or clear with `undefined`) a value on a layer; refuses a locked key or an invalid value */
export function setOverride(layer: RuleLayer, key: RuleKey, value: RuleValue | undefined, resolvedAbove: Map<RuleKey, ResolvedRule>): { ok: true; layer: RuleLayer } | { ok: false; reason: Localized } {
  if (!canOverride(resolvedAbove, key, layer.scope)) return { ok: false, reason: { ar: "القاعدة دي مقفولة من الإدارة", en: "Locked by HQ" } };
  const values = { ...layer.values };
  if (value === undefined) delete values[key];
  else {
    const bad = checkValue(key, value);
    if (bad) return { ok: false, reason: bad };
    values[key] = value;
  }
  return { ok: true, layer: { ...layer, values } };
}

/** where every branch differs from the org (the compliance / comparison view) */
export function diffRules(resolved: { branchId: string; rules: Map<RuleKey, ResolvedRule> }[]): { key: RuleKey; values: Record<string, RuleValue>; differs: boolean }[] {
  return RULES.map((def) => {
    const values = Object.fromEntries(resolved.map((r) => [r.branchId, r.rules.get(def.key)?.value ?? def.default]));
    const uniq = new Set(Object.values(values).map((v) => JSON.stringify(v)));
    return { key: def.key, values, differs: uniq.size > 1 };
  });
}

/* ───────────── the checks other screens call ───────────── */

/** branch price of a central menu price: adjusted by bp and rounded to `roundTo` pounds (half up) */
export function branchPrice(central: Units, rules: Map<RuleKey, ResolvedRule>): Units {
  const adj = ruleValue<number>(rules, "price.adjustBp");
  const roundTo = ruleValue<number>(rules, "price.roundTo");
  const p = Math.round((central * (10_000 + adj)) / 10_000);
  if (!roundTo) return p;
  const step = major(roundTo);
  return Math.round(p / step) * step;
}
export function isSoldHere(rules: Map<RuleKey, ResolvedRule>, item: { id: string; categoryId: string }) {
  return !ruleValue<string[]>(rules, "menu.hiddenItems").includes(item.id) && !ruleValue<string[]>(rules, "menu.hiddenCategories").includes(item.categoryId);
}
export type Verdict = { ok: true } | { ok: false; needs: "approval" | "denied"; reason: Localized };
export function discountVerdict(rules: Map<RuleKey, ResolvedRule>, pctBp: number, reason: string): Verdict {
  const max = ruleValue<number>(rules, "discount.maxBp");
  const reasons = ruleValue<string[]>(rules, "discount.reasons");
  if (reasons.length && !reasons.includes(reason)) return { ok: false, needs: "denied", reason: { ar: "سبب الخصم مش مسموح في الفرع ده", en: "Reason not allowed at this branch" } };
  if (pctBp > max) return { ok: false, needs: "approval", reason: { ar: `أكتر من ${max / 100}٪ يحتاج موافقة`, en: `Above ${max / 100}% needs approval` } };
  return { ok: true };
}
export function voidVerdict(rules: Map<RuleKey, ResolvedRule>, amount: Units, voidsThisShift: number): Verdict {
  if (voidsThisShift >= ruleValue<number>(rules, "void.maxCountPerShift")) return { ok: false, needs: "approval", reason: { ar: "عدد الإلغاءات في الوردية خلص", en: "Shift void count reached" } };
  if (amount > ruleValue<number>(rules, "void.maxWithoutApproval")) return { ok: false, needs: "approval", reason: { ar: "قيمة الإلغاء أكبر من المسموح", en: "Void above the limit" } };
  return { ok: true };
}
/** drawer state against the branch cash limits */
export function cashState(rules: Map<RuleKey, ResolvedRule>, inDrawer: Units): "ok" | "drop" | "over" {
  if (inDrawer > ruleValue<number>(rules, "cash.drawerMax")) return "over";
  if (inDrawer >= ruleValue<number>(rules, "cash.safeDropAt")) return "drop";
  return "ok";
}
export function deliveryVerdict(rules: Map<RuleKey, ResolvedRule>, km: number, subtotal: Units): Verdict & { fee?: Units } {
  if (km > ruleValue<number>(rules, "delivery.radiusKm")) return { ok: false, needs: "denied", reason: { ar: "العنوان خارج نطاق توصيل الفرع", en: "Outside the delivery radius" } };
  const min = ruleValue<number>(rules, "delivery.minOrder");
  if (subtotal < min) return { ok: false, needs: "denied", reason: { ar: "أقل من الحد الأدنى للطلب", en: "Below the minimum order" } };
  return { ok: true, fee: ruleValue<number>(rules, "delivery.fee") };
}
export function reservationVerdict(rules: Map<RuleKey, ResolvedRule>, party: number, minutesAhead: number): Verdict & { deposit: Units } {
  const deposit = party > ruleValue<number>(rules, "reservation.depositAboveParty") ? party * ruleValue<number>(rules, "reservation.depositPerGuest") : 0;
  if (party > ruleValue<number>(rules, "reservation.maxParty")) return { ok: false, needs: "approval", reason: { ar: "العدد أكبر من المسموح، يحتاج موافقة المدير", en: "Party above the max needs a manager" }, deposit };
  if (minutesAhead < ruleValue<number>(rules, "reservation.leadMin")) return { ok: false, needs: "denied", reason: { ar: "الحجز متأخر عن المهلة", en: "Too short notice" }, deposit };
  return { ok: true, deposit };
}
/** split a tip by the branch policy: pooled = equal shares, individual = all to the waiter, house share taken first */
export function tipSplit(rules: Map<RuleKey, ResolvedRule>, tip: Units, waiterId: string, onShift: string[]): Record<string, Units> {
  if (!ruleValue<boolean>(rules, "tip.allowed") || tip <= 0) return {};
  const mode = ruleValue<string>(rules, "tip.mode");
  const house = mode === "house" ? tip : Math.round((tip * ruleValue<number>(rules, "tip.houseShareBp")) / 10_000);
  const rest = tip - house;
  const out: Record<string, Units> = {};
  if (house) out.house = house;
  if (mode === "individual") out[waiterId] = rest;
  else if (mode === "pooled" && rest) {
    const people = onShift.length ? onShift : [waiterId];
    const share = Math.floor(rest / people.length);
    people.forEach((p, i) => (out[p] = share + (i === 0 ? rest - share * people.length : 0)));
  }
  return out;
}
