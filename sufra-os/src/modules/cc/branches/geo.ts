/** distance and Cairo-time helpers for the branches module. Pure. */
import type { GeoPoint } from "@/data/branchTypes";

const R_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** great-circle distance in km */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** road distance estimate: straight line × the city's road factor (1.3 for Cairo) */
export const roadKm = (a: GeoPoint, b: GeoPoint, factor = 1.3) => Math.round(haversineKm(a, b) * factor * 10) / 10;

/** "HH:MM" → minutes after midnight */
export const hm = (s: string): number => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const fmtHm = (min: number) => `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String((((min % 1440) + 1440) % 1440) % 60).padStart(2, "0")}`;

export interface LocalParts {
  /** YYYY-MM-DD */
  day: string;
  /** 0 = Sunday */
  weekday: number;
  /** minutes after local midnight */
  minutes: number;
}
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** the local day, weekday and clock of an instant in a time zone (default Africa/Cairo) */
export function localParts(at: Date | number, tz = "Africa/Cairo"): LocalParts {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(typeof at === "number" ? new Date(at) : at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, weekday: WD[p.weekday] ?? 0, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** YYYY-MM-DD ± n days (calendar arithmetic, time-zone free) */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
