/** Africa/Cairo calendar helpers (DST-aware through Intl). Every day/hour loyalty rule is evaluated in Cairo time. */
export const TZ = "Africa/Cairo";
export const DAY_MS = 86_400_000;

export interface CairoParts {
  y: number;
  m: number; // 1-12
  d: number;
  hour: number;
  minute: number;
  /** 0 = Sunday */
  weekday: number;
  date: string; // YYYY-MM-DD
}

const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function cairoParts(at: Date | string | number): CairoParts {
  const d = typeof at === "object" ? at : new Date(at);
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  const y = Number(p.year);
  const m = Number(p.month);
  const day = Number(p.day);
  return { y, m, d: day, hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: WD[p.weekday] ?? 0, date: `${p.year}-${p.month}-${p.day}` };
}

export const hm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Is minute-of-day `t` in [from, to)? Windows past midnight (22:00–02:00) wrap. */
export function inWindow(t: number, from: string, to: string): boolean {
  const a = hm(from);
  const b = hm(to);
  if (a === b) return true;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

export const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY_MS).toISOString();
export const addHours = (iso: string, n: number) => new Date(Date.parse(iso) + n * 3_600_000).toISOString();
export const addMonths = (iso: string, n: number) => {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
};
export const daysBetween = (a: string, b: string) => Math.floor((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** Stable 32-bit hash (FNV-1a) for deterministic splits / draws. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // murmur3 finaliser: spreads short / sequential keys over the high bits too
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
/** 0 ≤ x < 1 from a string. */
export const unit = (s: string) => hash32(s) / 4_294_967_296;
