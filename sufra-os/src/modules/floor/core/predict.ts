/**
 * Turn-time intelligence. Pure; time is epoch *minutes* (like the rest of the floor core).
 *
 *   buildTurnModel(visits) ....... how long parties stay, by party size × daypart, from closed checks
 *   predictStay(model, …) ........ expected stay for a party (history blended with a sensible prior)
 *   predictFreeAt(model, …) ...... when a seated table frees up, nudged by what is happening at it
 *                                  (bill asked, everything served, courses still held)
 *   occupancyForecast(…) ......... busy tables / covers for the next hours, in steps
 *   longSeated(…) ................ tables staying well past their prediction
 */
import { defaultDuration } from "./reservations";

export type Daypart = "morning" | "lunch" | "afternoon" | "dinner" | "late";
export type SizeBucket = "2" | "4" | "6" | "8+";
export const DAYPARTS: Daypart[] = ["morning", "lunch", "afternoon", "dinner", "late"];
export const SIZE_BUCKETS: SizeBucket[] = ["2", "4", "6", "8+"];

/** minutes from local midnight → daypart */
export function daypartOf(minuteOfDay: number): Daypart {
  const m = ((minuteOfDay % 1440) + 1440) % 1440;
  if (m >= 300 && m < 690) return "morning"; // 05:00–11:30
  if (m >= 690 && m < 960) return "lunch"; // 11:30–16:00
  if (m >= 960 && m < 1110) return "afternoon"; // 16:00–18:30
  if (m >= 1110 && m < 1350) return "dinner"; // 18:30–22:30
  return "late";
}
export const sizeOf = (guests: number): SizeBucket => (guests <= 2 ? "2" : guests <= 4 ? "4" : guests <= 6 ? "6" : "8+");

/** minute of the local day for an epoch minute (local clock of this device) */
export const localMinuteOfDay = (epochMin: number) => {
  const d = new Date(epochMin * 60000);
  return d.getHours() * 60 + d.getMinutes();
};

export interface Visit {
  openedAt: number;
  closedAt: number;
  guests: number;
  /** minute of the local day the party sat; defaults to the device clock */
  dayMinute?: number;
}

export interface TurnCell {
  median: number;
  p75: number;
  n: number;
}

export interface TurnModel {
  cells: Map<string, TurnCell>;
  bySize: Map<SizeBucket, TurnCell>;
  overall: TurnCell | null;
  /** visits used (after dropping blips and forgotten checks) */
  count: number;
}

const cellKey = (s: SizeBucket, d: Daypart) => `${s}|${d}`;

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}
function cellOf(xs: number[]): TurnCell | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return { median: quantile(s, 0.5), p75: quantile(s, 0.75), n: s.length };
}

/** visits shorter than this are takeaway-like blips, longer ones forgotten checks */
export const MIN_VISIT = 8;
export const MAX_VISIT = 360;

export function buildTurnModel(visits: Visit[]): TurnModel {
  const ok = visits.filter((v) => v.closedAt - v.openedAt >= MIN_VISIT && v.closedAt - v.openedAt <= MAX_VISIT && v.guests > 0);
  const groups = new Map<string, number[]>();
  const sizes = new Map<SizeBucket, number[]>();
  for (const v of ok) {
    const dur = v.closedAt - v.openedAt;
    const s = sizeOf(v.guests);
    const d = daypartOf(v.dayMinute ?? localMinuteOfDay(v.openedAt));
    groups.set(cellKey(s, d), [...(groups.get(cellKey(s, d)) ?? []), dur]);
    sizes.set(s, [...(sizes.get(s) ?? []), dur]);
  }
  const cells = new Map<string, TurnCell>();
  for (const [k, xs] of groups) cells.set(k, cellOf(xs)!);
  const bySize = new Map<SizeBucket, TurnCell>();
  for (const [k, xs] of sizes) bySize.set(k, cellOf(xs)!);
  return { cells, bySize, overall: cellOf(ok.map((v) => v.closedAt - v.openedAt)), count: ok.length };
}

/** prior weight: how many visits of history it takes to outweigh the default stay */
export const PRIOR_WEIGHT = 3;

/** Expected minutes a party of `guests` that sat at `dayMinute` stays. */
export function predictStay(model: TurnModel | null, guests: number, dayMinute: number): number {
  const prior = defaultDuration(guests);
  if (!model) return prior;
  const s = sizeOf(guests);
  const cell = model.cells.get(cellKey(s, daypartOf(dayMinute))) ?? model.bySize.get(s) ?? null;
  if (!cell) return prior;
  return Math.round((cell.median * cell.n + prior * PRIOR_WEIGHT) / (cell.n + PRIOR_WEIGHT));
}

/** what is happening at the table right now */
export interface TableProgress {
  billRequested?: boolean;
  /** live (non-void) lines */
  total?: number;
  served?: number;
  /** lines still held (later courses not fired yet) */
  held?: number;
  /** lines sent and not ready/served yet */
  cooking?: number;
}

/** minutes a party usually needs after asking for the bill */
export const AFTER_BILL = 10;
/** at least this much is left once the food is out */
export const AFTER_SERVED = 15;
/** each course still held keeps the table this long at least */
export const PER_HELD_COURSE = 20;

/**
 * When the table is expected to be free (epoch minutes; always > now).
 * The history-based stay is the backbone; live progress bends it:
 * bill asked → a few minutes; food all out → no later than the stay, at least 15′; held courses → longer.
 */
export function predictFreeAt(model: TurnModel | null, seated: { openedAt: number; guests: number; dayMinute?: number }, now: number, progress: TableProgress = {}): number {
  const stay = predictStay(model, seated.guests, seated.dayMinute ?? localMinuteOfDay(seated.openedAt));
  let at = seated.openedAt + stay;
  if (progress.billRequested) return now + Math.min(AFTER_BILL, Math.max(5, at - now));
  const heldCourses = progress.held ? Math.max(1, Math.ceil(progress.held / 3)) : 0;
  if (heldCourses) at = Math.max(at, now + heldCourses * PER_HELD_COURSE);
  else if (progress.total && progress.served === progress.total && !progress.cooking) at = Math.max(now + AFTER_SERVED * 0.6, Math.min(at, now + AFTER_SERVED * 2));
  else if (progress.cooking) at = Math.max(at, now + AFTER_SERVED + 10);
  // overstayed the prediction: they are on their way out (but never "now")
  return Math.max(at, now + 5);
}

export const minutesUntil = (at: number, now: number) => Math.max(0, Math.round(at - now));

/* ───────────── forecast ───────────── */

export interface ForecastInput {
  tables: { id: string; capacity: number }[];
  /** parties already seated, with when they are expected to leave */
  seated: { tableIds: string[]; guests: number; freeAt: number }[];
  /** bookings still to come */
  bookings: { start: number; duration: number; party: number; tableIds: string[] }[];
  /** walk-ins waiting now (party sizes) — they take the first tables that free */
  waiting?: number[];
}

export interface ForecastSlot {
  at: number;
  busyTables: number;
  covers: number;
  /** guests due in this step (bookings starting) */
  arrivals: number;
  /** % of tables busy */
  pct: number;
}

/** Busy tables and covers every `step` minutes for the next `horizon` minutes. */
export function occupancyForecast(f: ForecastInput, now: number, horizon = 180, step = 15): ForecastSlot[] {
  const total = f.tables.length;
  const out: ForecastSlot[] = [];
  // the waitlist sits as soon as seated tables free up, in order, for a default stay
  const queue = [...(f.waiting ?? [])];
  const frees = f.seated.map((s) => s.freeAt).sort((a, b) => a - b);
  const walkins: { start: number; end: number; party: number }[] = [];
  for (const fa of frees) {
    const p = queue.shift();
    if (p == null) break;
    walkins.push({ start: fa, end: fa + defaultDuration(p), party: p });
  }
  for (let t = now; t <= now + horizon; t += step) {
    const busy = new Set<string>();
    let covers = 0;
    for (const s of f.seated)
      if (s.freeAt > t) {
        s.tableIds.forEach((id) => busy.add(id));
        covers += s.guests;
      }
    let arrivals = 0;
    for (const b of f.bookings) {
      if (b.start <= t && b.start + b.duration > t) {
        b.tableIds.forEach((id) => busy.add(id));
        covers += b.party;
      }
      if (b.start > t - step && b.start <= t) arrivals += b.party;
    }
    let extraTables = 0;
    for (const w of walkins)
      if (w.start <= t && w.end > t) {
        covers += w.party;
        extraTables++;
      }
    const busyTables = Math.min(total, busy.size + extraTables);
    out.push({ at: t, busyTables, covers, arrivals, pct: total ? Math.round((busyTables / total) * 100) : 0 });
  }
  return out;
}

/* ───────────── long stays ───────────── */

export interface LongStay {
  tableId: string;
  /** minutes past the predicted stay */
  over: number;
}

/** Tables seated more than `grace` minutes past their predicted stay (or past the zone's max stay). */
export function longSeated(seated: { tableId: string; openedAt: number; guests: number; maxStay?: number | null; dayMinute?: number }[], model: TurnModel | null, now: number, grace = 15): LongStay[] {
  const out: LongStay[] = [];
  for (const s of seated) {
    const stay = predictStay(model, s.guests, s.dayMinute ?? localMinuteOfDay(s.openedAt));
    const limit = s.maxStay ? Math.min(stay + grace, s.maxStay) : stay + grace;
    const sat = now - s.openedAt;
    if (sat > limit) out.push({ tableId: s.tableId, over: Math.round(sat - Math.min(stay, s.maxStay ?? stay)) });
  }
  return out.sort((a, b) => b.over - a.over);
}
