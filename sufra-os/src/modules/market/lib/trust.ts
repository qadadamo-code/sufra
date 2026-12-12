/**
 * Partners & Trust inside the market — pure rules on top of a supplier's standing (src/modules/partners/api.ts):
 *   - suspended / banned (canTransact false): out of the catalogue, RFQ matching and bidding (treated as "suspended")
 *   - tier: a badge, and a small bonus / malus in "best overall" ranking
 *   - probation: per-order value cap and open-orders cap (Partners' policy caps; else platform settings trust.probation*)
 *   - restaurant pay-later: limited by the restaurant's Partners credit limit (available)
 * The wiring to the partners store lives in ../partnersBridge.ts; these functions take plain values so they test alone.
 */
import type { Localized } from "@/data/types";
import type { MarketSupplier } from "@/data/marketTypes";
import type { Units } from "@/lib/money";

export interface SupplierTrust {
  canTransact: boolean;
  tier: string | null;
  tierLabel: Localized | null;
  reason: Localized | null;
  partnerId: string | null;
  /** Partners' probation caps (policy); when set they win over the market's own trust.probation* settings */
  limits?: { maxOrderValue: Units | null; maxOpenOrders: number | null } | null;
}
export const OPEN_TRUST: SupplierTrust = { canTransact: true, tier: null, tierLabel: null, reason: null, partnerId: null };

export interface RestaurantCredit {
  limit: Units;
  available: Units;
  termsDays: number;
  frozen: boolean;
  /** the restaurant is onboarded in Partners (level set); unmanaged restaurants keep the supplier's own credit terms */
  managed: boolean;
}

/** added to the 0..1 "overall" score */
export const TIER_BONUS: Record<string, number> = { gold: 0.06, approved: 0.02, probation: -0.04 };
export const tierBonus = (tier: string | null | undefined) => (tier ? TIER_BONUS[tier] ?? 0 : 0);
export const tierTone = (tier: string | null | undefined): "brass" | "ok" | "warn" | "neutral" => (tier === "gold" ? "brass" : tier === "approved" ? "ok" : tier === "probation" ? "warn" : "neutral");

/** suppliers the Partners team blocked read as "suspended" everywhere in the market (catalogue, RFQs, ranking) */
export function applyTrust(suppliers: MarketSupplier[], trustOf: (id: string) => SupplierTrust): MarketSupplier[] {
  return suppliers.map((s) => (s.status === "verified" && !trustOf(s.id).canTransact ? { ...s, status: "suspended" as const } : s));
}

/** why this supplier cannot take this order now, or null */
export function trustProblem(t: SupplierTrust, total: Units, openOrders: number, cap: { maxOrder: Units; maxOpen: number }): string | null {
  if (!t.canTransact) return `المورد موقوف من الشركاء${t.reason ? `: ${t.reason.ar}` : ""}`;
  if (t.limits) {
    if (t.limits.maxOrderValue !== null && total > t.limits.maxOrderValue) return "المورد تحت التجربة: الطلب أكبر من الحد المسموح";
    if (t.limits.maxOpenOrders !== null && openOrders >= t.limits.maxOpenOrders) return "المورد تحت التجربة: وصل لأقصى عدد طلبات مفتوحة";
  } else if (t.tier === "probation") {
    if (cap.maxOrder > 0 && total > cap.maxOrder) return "المورد تحت التجربة: الطلب أكبر من الحد المسموح";
    if (cap.maxOpen > 0 && openOrders >= cap.maxOpen) return "المورد تحت التجربة: وصل لأقصى عدد طلبات مفتوحة";
  }
  return null;
}

/** pay-later check against the restaurant's Partners credit (unmanaged restaurants: no extra cap) */
export function creditProblem(c: RestaurantCredit | null, total: Units): string | null {
  if (!c) return null;
  if (c.frozen) return "الآجل متوقف لحساب المطعم في الشركاء";
  if (!c.managed) return null;
  if (total > c.available) return "الطلب أكبر من حد الآجل المتاح للمطعم";
  return null;
}
