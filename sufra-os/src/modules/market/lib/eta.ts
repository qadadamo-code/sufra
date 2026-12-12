/**
 * Lead time, cut-off and delivery days → the delivery slots a supplier can offer a branch, and the earliest ETA.
 * Everything in Cairo time (Africa/Cairo, DST aware). Pure: `now` is passed in.
 */
import type { DeliverySlot, GeoPoint, MarketSupplier } from "@/data/marketTypes";
import { roadKm } from "./geo";

const TZ = "Africa/Cairo";

export interface CairoParts {
  day: string; // YYYY-MM-DD
  minutes: number; // since local midnight
  dow: number; // 0 = Sunday
}
export function cairoParts(d: Date): CairoParts {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), dow };
}
export const hm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
/** ISO instant of a Cairo wall-clock time */
export function cairoIso(day: string, time: string): string {
  const guess = new Date(`${day}T${time}:00Z`);
  // shift by the zone offset at that instant (twice, to settle on DST edges)
  let t = guess.getTime();
  for (let i = 0; i < 2; i++) {
    const p = cairoParts(new Date(t));
    const wall = Date.parse(`${p.day}T00:00:00Z`) + p.minutes * 60_000;
    t += guess.getTime() - wall;
  }
  return new Date(t).toISOString();
}
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dowOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** drive time from the supplier's depot: 25 km/h average in Cairo traffic + 20 min loading */
export const driveMinutes = (from: GeoPoint, to: GeoPoint) => Math.round((roadKm(from, to) / 25) * 60) + 20;

export interface OfferSlot {
  kind: "asap" | "today" | "tomorrow" | "scheduled";
  day: string;
  from: string; // ISO
  to: string; // ISO
  label: string; // "16:00–18:00"
}

type EtaSupplier = Pick<MarketSupplier, "deliveryDays" | "cutoff" | "leadDays" | "slots" | "depot">;

/** first day the supplier can deliver: lead days after today, one more after the cut-off, on a delivery day */
export function firstDeliveryDay(s: EtaSupplier, now: Date): string | null {
  const p = cairoParts(now);
  const late = p.minutes >= hm(s.cutoff);
  let day = addDays(p.day, s.leadDays + (late ? 1 : 0));
  for (let i = 0; i < 14; i++, day = addDays(day, 1)) if (s.deliveryDays.includes(dowOf(day))) return day;
  return null;
}

/** the slots offered over the next `days` days (ASAP first when same-day delivery is possible) */
export function deliverySlots(s: EtaSupplier, point: GeoPoint, now: Date, days = 4): OfferSlot[] {
  const p = cairoParts(now);
  const first = firstDeliveryDay(s, now);
  if (!first) return [];
  const drive = driveMinutes(s.depot, point);
  const out: OfferSlot[] = [];
  const slots: DeliverySlot[] = s.slots.length ? s.slots : [{ from: "09:00", to: "13:00" }];
  if (first === p.day) {
    const at = p.minutes + 45 + drive; // prepare + drive
    const close = Math.max(...slots.map((x) => hm(x.to)));
    if (at <= close) {
      const from = new Date(now.getTime() + (45 + drive) * 60_000);
      const to = new Date(from.getTime() + 60 * 60_000);
      out.push({ kind: "asap", day: p.day, from: from.toISOString(), to: to.toISOString(), label: `${fmtMin(at)}–${fmtMin(at + 60)}` });
    }
  }
  for (let i = 0, day = first; i < days + 7 && out.filter((x) => x.kind !== "asap").length < days * slots.length; i++, day = addDays(day, 1)) {
    if (!s.deliveryDays.includes(dowOf(day))) continue;
    for (const sl of slots) {
      if (day === p.day && hm(sl.from) < p.minutes + 45 + drive) continue;
      const kind = day === p.day ? "today" : day === addDays(p.day, 1) ? "tomorrow" : "scheduled";
      out.push({ kind, day, from: cairoIso(day, sl.from), to: cairoIso(day, sl.to), label: `${sl.from}–${sl.to}` });
    }
  }
  return out;
}
const fmtMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** earliest moment goods can arrive (start of the first slot), or null */
export function earliestEta(s: EtaSupplier, point: GeoPoint, now: Date): string | null {
  return deliverySlots(s, point, now, 1)[0]?.from ?? null;
}
/** hours from now to the earliest arrival (for ranking "fastest") */
export function etaHours(s: EtaSupplier, point: GeoPoint, now: Date): number | null {
  const e = earliestEta(s, point, now);
  return e ? Math.max(0, Math.round(((Date.parse(e) - now.getTime()) / 3_600_000) * 10) / 10) : null;
}
/** delivers today (the "delivers today" filter) */
export const deliversToday = (s: EtaSupplier, point: GeoPoint, now: Date) => deliverySlots(s, point, now, 1).some((x) => x.day === cairoParts(now).day);
