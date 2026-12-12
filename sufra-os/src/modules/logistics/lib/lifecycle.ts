/**
 * The shipment state machine. Illegal moves throw. Some moves need evidence:
 *   in_transit  needs the pickup check (items confirmed; a temperature for chilled loads)
 *   delivered   needs a POD with the OTP, a signature or a photo — and a temperature for chilled loads
 *   failed      needs a reason
 * Pure. Tested in logistics.test.ts.
 */
import type { Localized } from "@/data/types";
import type { DeliveryMode, ShipmentData, ShipmentStatus } from "@/data/logisticsTypes";
import type { Tone } from "@/ui";

export class LgxError extends Error {}

export const TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  draft: ["booked", "cancelled"],
  booked: ["assigned", "cancelled", "failed"],
  assigned: ["at_pickup", "booked", "cancelled", "failed"],
  at_pickup: ["picked_up", "failed"],
  picked_up: ["in_transit", "failed"],
  in_transit: ["at_dropoff", "failed"],
  at_dropoff: ["delivered", "failed"],
  delivered: ["closed"],
  failed: ["returning", "booked", "closed"],
  returning: ["returned"],
  returned: ["closed"],
  closed: [],
  cancelled: [],
};

/** A restaurant pickup skips the driver legs: booked → at_pickup (restaurant arrived) → delivered. */
const PICKUP_ONLY: Partial<Record<ShipmentStatus, ShipmentStatus[]>> = {
  booked: ["at_pickup", "cancelled", "failed"],
  at_pickup: ["delivered", "failed"],
};

export function nextStates(status: ShipmentStatus, mode: DeliveryMode = "carrier"): ShipmentStatus[] {
  if (mode === "restaurant_pickup" && PICKUP_ONLY[status]) return PICKUP_ONLY[status]!;
  return TRANSITIONS[status] ?? [];
}
export const canMove = (from: ShipmentStatus, to: ShipmentStatus, mode: DeliveryMode = "carrier") => nextStates(from, mode).includes(to);

export const isChilled = (s: Pick<ShipmentData, "items">) => s.items.some((i) => i.chilled || i.frozen);
export const ACTIVE: ShipmentStatus[] = ["booked", "assigned", "at_pickup", "picked_up", "in_transit", "at_dropoff"];
export const ON_ROAD: ShipmentStatus[] = ["picked_up", "in_transit", "at_dropoff"];
export const FINISHED: ShipmentStatus[] = ["delivered", "closed", "returned", "cancelled"];

/** Why the move cannot happen now (null = it can). */
export function moveProblem(from: ShipmentStatus, to: ShipmentStatus, s: ShipmentData): string | null {
  if (!canMove(from, to, s.mode)) return `illegal:${from}->${to}`;
  if (to === "assigned" && !s.driver) return "needs_driver";
  if (to === "booked" && s.mode === "carrier" && !s.quote) return "needs_quote";
  if (to === "in_transit" && !s.pickupCheck) return "needs_pickup_check";
  if (to === "in_transit" && isChilled(s) && (s.pickupCheck?.tempC === null || s.pickupCheck?.tempC === undefined)) return "needs_pickup_temp";
  if (to === "delivered") {
    const p = s.pod;
    if (!p) return "needs_pod";
    if (!p.otpOk && !p.signature && !p.photo) return "needs_proof";
    if (isChilled(s) && (p.tempC === null || p.tempC === undefined)) return "needs_temp";
  }
  if (to === "failed" && !s.failReason) return "needs_reason";
  return null;
}

/** Applies a move: returns the new data (with the event on the timeline) or throws. */
export function applyMove(s: ShipmentData, from: ShipmentStatus, to: ShipmentStatus, by: string, at: string, extra: { note?: string; lat?: number; lng?: number } = {}): ShipmentData {
  const p = moveProblem(from, to, s);
  if (p) throw new LgxError(p);
  const next: ShipmentData = { ...s, events: [...s.events, { at, status: to, by, ...extra }] };
  if (to === "picked_up" && !next.pickedUpAt) next.pickedUpAt = at;
  if (to === "delivered" && !next.deliveredAt) next.deliveredAt = at;
  return next;
}

export const STATUS_LABEL: Record<ShipmentStatus, Localized> = {
  draft: { ar: "مسودة", en: "Draft" },
  booked: { ar: "محجوزة", en: "Booked" },
  assigned: { ar: "اتحدد السواق", en: "Driver assigned" },
  at_pickup: { ar: "عند المورد", en: "At pickup" },
  picked_up: { ar: "اتشحنت", en: "Picked up" },
  in_transit: { ar: "في الطريق", en: "In transit" },
  at_dropoff: { ar: "عند المطعم", en: "At drop-off" },
  delivered: { ar: "اتسلمت", en: "Delivered" },
  closed: { ar: "مقفولة", en: "Closed" },
  failed: { ar: "فشلت", en: "Failed" },
  returning: { ar: "راجعة للمورد", en: "Returning" },
  returned: { ar: "رجعت", en: "Returned" },
  cancelled: { ar: "اتلغت", en: "Cancelled" },
};
export const STATUS_TONE: Record<ShipmentStatus, Tone> = {
  draft: "neutral", booked: "info", assigned: "info", at_pickup: "brass", picked_up: "primary", in_transit: "primary", at_dropoff: "brass",
  delivered: "ok", closed: "neutral", failed: "danger", returning: "warn", returned: "warn", cancelled: "neutral",
};
export const PROBLEM_LABEL: Record<string, Localized> = {
  needs_driver: { ar: "حدد السواق والعربية الأول", en: "Assign a driver first" },
  needs_quote: { ar: "اختار عرض سعر الأول", en: "Choose a quote first" },
  needs_pickup_check: { ar: "أكد الأصناف عند المورد الأول", en: "Confirm the items at pickup first" },
  needs_pickup_temp: { ar: "سجّل حرارة الشحنة المبردة عند الاستلام", en: "Record the chilled load's temperature at pickup" },
  needs_pod: { ar: "إثبات التسليم ناقص", en: "Proof of delivery missing" },
  needs_proof: { ar: "لازم كود التسليم أو توقيع أو صورة", en: "Needs the delivery code, a signature or a photo" },
  needs_temp: { ar: "سجّل الحرارة عند التسليم (شحنة مبردة)", en: "Record the temperature at delivery (chilled)" },
  needs_reason: { ar: "اختار سبب الفشل", en: "Choose why it failed" },
};
export const problemText = (code: string, lang: "ar" | "en") => PROBLEM_LABEL[code]?.[lang] ?? (code.startsWith("illegal:") ? (lang === "ar" ? "الخطوة دي مش مسموحة دلوقتي" : "That step is not allowed now") : code);
