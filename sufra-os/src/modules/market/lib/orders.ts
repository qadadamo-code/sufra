/**
 * Market order lifecycle — one state machine for both sides (and the logistics module):
 *
 *   placed ──confirm──▶ confirmed ──prepare──▶ preparing ──dispatch──▶ dispatched ──deliver──▶ delivered
 *     │  └─partial──▶ partially_confirmed ─┘                                                        │
 *     ├─reject──▶ rejected                                                                  receive (GRN + QC)
 *     └─cancel──▶ cancelled (restaurant, before preparing)                                          ▼
 *   closed ◀──close── paid ◀──pay (fully)── invoiced ◀──invoice── received
 *
 * Who may trigger: supplier (confirm/partial/reject/prepare/dispatch/deliver/invoice), restaurant (cancel/receive/pay/
 * close/deliver for pickup), logistics (dispatch/deliver when Sufra logistics carries it), platform (cancel, close).
 * Pure.
 */
import type { MarketOrder, MarketOrderStatus, MarketSide } from "@/data/marketTypes";

export type OrderAction = "confirm" | "partial" | "reject" | "cancel" | "prepare" | "dispatch" | "deliver" | "receive" | "invoice" | "pay" | "close";

const T: Record<OrderAction, { from: MarketOrderStatus[]; to: MarketOrderStatus; sides: MarketSide[] }> = {
  confirm: { from: ["placed"], to: "confirmed", sides: ["supplier"] },
  partial: { from: ["placed"], to: "partially_confirmed", sides: ["supplier"] },
  reject: { from: ["placed"], to: "rejected", sides: ["supplier"] },
  cancel: { from: ["placed", "confirmed", "partially_confirmed"], to: "cancelled", sides: ["restaurant", "platform"] },
  prepare: { from: ["confirmed", "partially_confirmed"], to: "preparing", sides: ["supplier"] },
  dispatch: { from: ["preparing"], to: "dispatched", sides: ["supplier", "logistics"] },
  deliver: { from: ["dispatched"], to: "delivered", sides: ["supplier", "logistics", "restaurant"] },
  receive: { from: ["delivered", "dispatched"], to: "received", sides: ["restaurant"] },
  invoice: { from: ["received"], to: "invoiced", sides: ["supplier", "restaurant"] },
  pay: { from: ["invoiced"], to: "paid", sides: ["restaurant", "platform"] },
  close: { from: ["paid"], to: "closed", sides: ["restaurant", "platform"] },
};
export const ORDER_FLOW: MarketOrderStatus[] = ["placed", "confirmed", "preparing", "dispatched", "delivered", "received", "invoiced", "paid", "closed"];
export const TERMINAL: MarketOrderStatus[] = ["rejected", "cancelled", "closed"];
export const OPEN_FOR_SUPPLIER: MarketOrderStatus[] = ["placed", "confirmed", "partially_confirmed", "preparing", "dispatched"];

export class OrderTransitionError extends Error {}

export function canDo(order: Pick<MarketOrder, "status" | "deliveryMode">, action: OrderAction, side: MarketSide): boolean {
  const t = T[action];
  if (!t.from.includes(order.status) || !t.sides.includes(side)) return false;
  // the restaurant marks "delivered" only for its own pickup; logistics only moves orders it carries
  if (action === "deliver" && side === "restaurant" && order.deliveryMode !== "pickup") return false;
  if (side === "logistics" && order.deliveryMode !== "sufra") return false;
  return true;
}
/** the next status, or throws with the reason */
export function nextStatus(order: Pick<MarketOrder, "status" | "deliveryMode">, action: OrderAction, side: MarketSide): MarketOrderStatus {
  if (!canDo(order, action, side)) throw new OrderTransitionError(`مينفعش «${action}» والطلب ${order.status} (${side})`);
  return T[action].to;
}
export const actionsFor = (order: Pick<MarketOrder, "status" | "deliveryMode">, side: MarketSide) => (Object.keys(T) as OrderAction[]).filter((a) => canDo(order, a, side));

/** where the order is on the happy path (0..1) for the progress bar */
export function progress(status: MarketOrderStatus): number {
  const s = status === "partially_confirmed" ? "confirmed" : status;
  const i = ORDER_FLOW.indexOf(s);
  return i < 0 ? 0 : i / (ORDER_FLOW.length - 1);
}

export const STATUS_LABEL: Record<MarketOrderStatus, { ar: string; en: string; tone: "neutral" | "info" | "warn" | "ok" | "danger" | "primary" | "brass" }> = {
  placed: { ar: "اتبعت للمورد", en: "Sent", tone: "info" },
  confirmed: { ar: "المورد أكد", en: "Confirmed", tone: "primary" },
  partially_confirmed: { ar: "تأكيد جزئي", en: "Partly confirmed", tone: "warn" },
  rejected: { ar: "المورد رفض", en: "Rejected", tone: "danger" },
  cancelled: { ar: "اتلغى", en: "Cancelled", tone: "neutral" },
  preparing: { ar: "بيتجهز", en: "Preparing", tone: "brass" },
  dispatched: { ar: "في الطريق", en: "On the way", tone: "info" },
  delivered: { ar: "وصل", en: "Delivered", tone: "primary" },
  received: { ar: "اتستلم (إذن استلام)", en: "Received (GRN)", tone: "ok" },
  invoiced: { ar: "اتفوتر", en: "Invoiced", tone: "brass" },
  paid: { ar: "اتدفع", en: "Paid", tone: "ok" },
  closed: { ar: "مقفول", en: "Closed", tone: "neutral" },
};

/** fill rate of an order: accepted ÷ ordered (by value) — used in supplier performance */
export function fillRate(o: Pick<MarketOrder, "lines">): number {
  const ordered = o.lines.reduce((a, l) => a + l.qty * l.price, 0);
  const got = o.lines.reduce((a, l) => a + (l.acceptedQty ?? l.deliveredQty ?? 0) * l.price, 0);
  return ordered ? Math.min(1, got / ordered) : 0;
}
/** delivered inside the agreed window (+ grace minutes)? */
export function onTime(o: Pick<MarketOrder, "window" | "events">, graceMin = 30): boolean | null {
  const d = o.events.find((e) => e.action === "deliver" || e.action === "receive");
  if (!d) return null;
  return Date.parse(d.at) <= Date.parse(o.window.to) + graceMin * 60_000;
}

/** supplier performance over its orders */
export function performance(orders: Pick<MarketOrder, "lines" | "window" | "events" | "status" | "rating">[]) {
  const done = orders.filter((o) => ["received", "invoiced", "paid", "closed"].includes(o.status));
  const times = done.map((o) => onTime(o)).filter((x): x is boolean => x !== null);
  const rated = done.filter((o) => o.rating);
  const avg = (k: "price" | "speed" | "quality" | "packaging" | "communication") => (rated.length ? rated.reduce((a, o) => a + o.rating![k], 0) / rated.length : 0);
  const decided = orders.filter((o) => o.status !== "placed");
  return {
    orders: orders.length,
    delivered: done.length,
    onTimePct: times.length ? Math.round((times.filter(Boolean).length / times.length) * 100) : 0,
    fillRatePct: done.length ? Math.round((done.reduce((a, o) => a + fillRate(o), 0) / done.length) * 100) : 0,
    acceptPct: decided.length ? Math.round((decided.filter((o) => o.status !== "rejected").length / decided.length) * 100) : 0,
    rating: rated.length ? Math.round(((avg("price") + avg("speed") + avg("quality") + avg("packaging") + avg("communication")) / 5) * 10) / 10 : 0,
    ratings: { price: avg("price"), speed: avg("speed"), quality: avg("quality"), packaging: avg("packaging"), communication: avg("communication"), count: rated.length },
  };
}
