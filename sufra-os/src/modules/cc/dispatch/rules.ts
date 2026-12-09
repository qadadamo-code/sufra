/**
 * شاشة مشرف المندوبين وشاشة المندوب (Saqr 2026-12-02): القواعد من اعدادات التشغيل > التوصيل، والمسافة من الفرع
 * والزبون، ومين متأخر. كله pure علشان يتختبر.
 */
import type { DriverRules, Order, OrderItem } from "@/data/types";
import { coordsOf, straightKm } from "@/modules/cc/finance/delivery";

export const DEFAULT_DRIVER_RULES: DriverRules = { pickupM: 20, dropM: 20, latePickupMin: 5, lateRoadMin: 30, staleGpsMin: 3, unassignedMin: 10 };
export const driverRulesOf = (r: Partial<DriverRules> | undefined): DriverRules => ({ ...DEFAULT_DRIVER_RULES, ...(r ?? {}) });

export type LatLng = { lat: number; lng: number };
/** المسافة بالمتر (خط مستقيم) */
export const metersBetween = (a: LatLng, b: LatLng) => Math.round(straightKm(a, b) * 1000);

/** لوكيشن الفرع من لينك موقعه */
export const branchPoint = (b: { mapUrl?: string } | null | undefined): LatLng | null => coordsOf(b?.mapUrl ?? null);
/** لوكيشن الزبون اللي اتسجل على الطلب */
export const customerPoint = (o: Pick<Order, "delivery">): LatLng | null => (o.delivery?.lat != null && o.delivery?.lng != null ? { lat: o.delivery.lat, lng: o.delivery.lng } : null);

/**
 * هل المندوب يقدر يدوس «استلمت» / «سلمت» من مكانه؟ لو مفيش لوكيشن للمكان أو الشرط مقفول (0) بيعدي،
 * ولو مفيش موقع للمندوب لسه بيترفض لحد ما الموقع يشتغل.
 */
export function canAt(kind: "pickup" | "drop", rules: DriverRules, me: (LatLng & { accuracy?: number | null }) | null, place: LatLng | null): { ok: true; m: number | null } | { ok: false; reason: string; m: number | null } {
  const limit = kind === "pickup" ? rules.pickupM : rules.dropM;
  if (!limit || !place) return { ok: true, m: me && place ? metersBetween(me, place) : null };
  if (!me) return { ok: false, reason: "شغّل الموقع (GPS) الأول", m: null };
  const m = metersBetween(me, place);
  // دقة الموبايل: لو الموقع نفسه مش دقيق بنسمح بفرق الدقة لحد 30 متر
  const slack = Math.min(30, Math.max(0, me.accuracy ?? 0));
  if (m <= limit + slack) return { ok: true, m };
  return { ok: false, reason: kind === "pickup" ? `لازم تكون في الفرع (على بعد ${limit} متر). إنت على بعد ${m} متر.` : `لازم تكون عند الزبون (على بعد ${limit} متر). إنت على بعد ${m} متر.`, m };
}

export type Stage = "new" | "kitchen" | "pass" | "road" | "delivered";
/** where a delivery order is now */
export function stageOf(o: Pick<Order, "deliveryStatus">, items: Pick<OrderItem, "status">[]): Stage {
  if (o.deliveryStatus === "delivered") return "delivered";
  if (o.deliveryStatus === "picked_up") return "road";
  const live = items.filter((i) => i.status !== "void");
  // لسه ما دخلش المطبخ: ما بيظهرش للمشرف ولا للمندوب (Saqr 2026-12-02)
  if (!live.length || live.every((i) => i.status === "new")) return "new";
  return live.length && live.every((i) => i.status === "ready" || i.status === "served") ? "pass" : "kitchen";
}
/** when the order became ready at the pass (the last line made ready) */
export const readyAtOf = (items: Pick<OrderItem, "status" | "readyAt">[]) => items.filter((i) => i.status !== "void").map((i) => i.readyAt).filter((x): x is string => !!x).sort().pop() ?? null;

export type Late = "unassigned" | "pickup" | "road" | null;
/** what's late on an open delivery order, by the rules */
export function lateOf(o: Pick<Order, "openedAt" | "driverId" | "dispatch">, stage: Stage, readyAt: string | null, rules: DriverRules, now: number): { late: Late; mins: number } {
  const since = (iso: string | null | undefined) => (iso ? Math.floor((now - Date.parse(iso)) / 60_000) : 0);
  if (stage === "road") {
    const m = since(o.dispatch?.pickedUpAt ?? null);
    return { late: rules.lateRoadMin && m >= rules.lateRoadMin ? "road" : null, mins: m };
  }
  if (stage === "delivered" || stage === "new") return { late: null, mins: 0 };
  if (!o.driverId) {
    const m = since(o.openedAt);
    return { late: rules.unassignedMin && m >= rules.unassignedMin ? "unassigned" : null, mins: m };
  }
  if (stage === "pass") {
    const m = since(readyAt);
    return { late: readyAt && rules.latePickupMin && m >= rules.latePickupMin ? "pickup" : null, mins: m };
  }
  return { late: null, mins: since(o.openedAt) };
}
export const LATE_LABEL: Record<Exclude<Late, null>, string> = { unassigned: "من غير مندوب", pickup: "متأخر في الاستلام", road: "متأخر في التسليم" };

/** تقرير المندوب: طلبات اتسلمت، متوسط وقت الطريق، والمتأخر */
export function driverReport(orders: Pick<Order, "driverId" | "deliveryStatus" | "dispatch">[], driverId: string, rules: DriverRules) {
  const mine = orders.filter((o) => o.driverId === driverId);
  const done = mine.filter((o) => o.deliveryStatus === "delivered" && o.dispatch?.pickedUpAt && o.dispatch?.deliveredAt);
  const road = done.map((o) => (Date.parse(o.dispatch!.deliveredAt!) - Date.parse(o.dispatch!.pickedUpAt!)) / 60_000);
  const avg = road.length ? Math.round(road.reduce((a, b) => a + b, 0) / road.length) : null;
  const late = road.filter((m) => rules.lateRoadMin && m >= rules.lateRoadMin).length;
  return { orders: mine.length, delivered: mine.filter((o) => o.deliveryStatus === "delivered").length, avgRoad: avg, late };
}
