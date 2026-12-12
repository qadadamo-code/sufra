/**
 * Live tracking helpers: the ETA from the driver's last position, the geofence check at hand-over, the delivery code,
 * and the messages that go to the restaurant and the supplier at each stage.
 * Pure. Tested in logistics.test.ts.
 */
import type { LatLng } from "@/data/types";
import type { ShipmentData, ShipmentStatus, VehicleType } from "@/data/logisticsTypes";
import { VEHICLES } from "@/data/logisticsTypes";
import { haversineKm, travelMinutes } from "@/modules/delivery/geo";

/** The expected delivery time now: from the last GPS fix (or the pickup) to the drop-off, via the pickup if not yet loaded. */
export function etaNow(s: ShipmentData, status: ShipmentStatus, vehicle: VehicleType | null, now: number, loadMin = 15): string | null {
  if (["delivered", "closed", "cancelled", "returned"].includes(status)) return null;
  const speed = VEHICLES[vehicle ?? "van"].speedKmh;
  const last = s.trail.at(-1);
  const here: LatLng = last ? { lat: last.lat, lng: last.lng } : s.pickup;
  const loaded = ["picked_up", "in_transit", "at_dropoff"].includes(status);
  if (!loaded) {
    const ready = Math.max(now + (travelMinutes(here, s.pickup, speed, { handover: false }) + loadMin) * 60_000, Date.parse(s.pickupWindow.from));
    return new Date(ready + travelMinutes(s.pickup, s.dropoff, speed) * 60_000).toISOString();
  }
  return new Date(now + travelMinutes(here, s.dropoff, speed) * 60_000).toISOString();
}

/** Metres from a point to the drop-off, and whether it is inside the geofence. */
export function geofence(at: LatLng | null, target: LatLng, radiusM: number): { distanceM: number | null; inside: boolean } {
  if (!at) return { distanceM: null, inside: false };
  const m = Math.round(haversineKm(at, target) * 1000);
  return { distanceM: m, inside: m <= radiusM };
}

/** A 4-digit delivery code from a seed (stable for a shipment id). */
export function otpFor(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return String((h >>> 0) % 10_000).padStart(4, "0");
}

export type NotifyStage = "booked" | "assigned" | "picked_up" | "eta_changed" | "at_dropoff" | "delivered" | "failed" | "penalty";
/** The text for each stage, for the restaurant (receiver) and the supplier (sender). */
export function stageMessage(stage: NotifyStage, who: "restaurant" | "supplier", x: { code: string; supplier: string; restaurant: string; eta?: string | null; otp?: string; driver?: string; reason?: string; amount?: string }, lang: "ar" | "en"): string {
  const eta = x.eta ? new Date(x.eta).toLocaleTimeString(lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" }) : "";
  const ar: Record<NotifyStage, string> = {
    booked: who === "restaurant" ? `شحنة ${x.code} من ${x.supplier} اتحجزت. هنبلغك أول ما تتحرك.` : `شحنة ${x.code} لـ${x.restaurant} اتحجزت.`,
    assigned: `السواق ${x.driver ?? ""} ماسك شحنة ${x.code}.`,
    picked_up: who === "restaurant" ? `شحنة ${x.code} خرجت من ${x.supplier}. الوصول المتوقع ${eta}. كود التسليم: ${x.otp}` : `شحنة ${x.code} اتشحنت من عندك.`,
    eta_changed: `ميعاد وصول شحنة ${x.code} اتغير: ${eta}.`,
    at_dropoff: `السواق وصل بشحنة ${x.code}. جهّز كود التسليم ${x.otp ?? ""}.`,
    delivered: who === "supplier" ? `شحنة ${x.code} اتسلمت لـ${x.restaurant}.` : `استلمت شحنة ${x.code}. لو فيه أي مشكلة اعمل شكوى من الشاشة خلال ٢٤ ساعة.`,
    failed: `شحنة ${x.code} ما اتسلمتش: ${x.reason ?? ""}.`,
    penalty: `اتسجلت تسوية على شحنة ${x.code}: ${x.amount ?? ""}.`,
  };
  const en: Record<NotifyStage, string> = {
    booked: who === "restaurant" ? `Shipment ${x.code} from ${x.supplier} is booked. We'll tell you when it leaves.` : `Shipment ${x.code} to ${x.restaurant} is booked.`,
    assigned: `Driver ${x.driver ?? ""} has shipment ${x.code}.`,
    picked_up: who === "restaurant" ? `Shipment ${x.code} left ${x.supplier}. ETA ${eta}. Delivery code: ${x.otp}` : `Shipment ${x.code} was picked up.`,
    eta_changed: `Shipment ${x.code} now arrives at ${eta}.`,
    at_dropoff: `The driver is here with ${x.code}. Have the delivery code ${x.otp ?? ""} ready.`,
    delivered: who === "supplier" ? `Shipment ${x.code} was delivered to ${x.restaurant}.` : `You received ${x.code}. Report any problem from the screen within 24 hours.`,
    failed: `Shipment ${x.code} was not delivered: ${x.reason ?? ""}.`,
    penalty: `A settlement was recorded on ${x.code}: ${x.amount ?? ""}.`,
  };
  return (lang === "ar" ? ar : en)[stage];
}

/** Which stages each side hears about. */
export const NOTIFY_FOR: Record<"restaurant" | "supplier", NotifyStage[]> = {
  restaurant: ["booked", "picked_up", "eta_changed", "at_dropoff", "failed", "penalty"],
  supplier: ["booked", "assigned", "delivered", "failed", "penalty"],
};
/** An ETA change is worth a message only when it moves by more than this. */
export const ETA_NOTIFY_MIN = 15;
