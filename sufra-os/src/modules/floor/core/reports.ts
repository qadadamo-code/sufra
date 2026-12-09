/**
 * Floor reports. Pure; time is epoch minutes, `dayMinute` (local) computed by the caller when needed.
 *
 *   coversByHour ........ guests seated per hour of the day, split by zone
 *   turnBySize .......... average / median turn per party size
 *   utilization ......... % of the open window each table was occupied, and revenue per seat-hour
 *   waiterFloorStats .... per waiter: tables, covers, sales, average check, average turn, call response
 */
import { sizeOf, SIZE_BUCKETS, type SizeBucket } from "./predict";

export interface ClosedVisit {
  tableIds: string[];
  zoneId: string | null;
  waiterId: string | null;
  openedAt: number;
  closedAt: number;
  guests: number;
  total: number;
  /** local minute of the day the party sat */
  dayMinute: number;
}

export function coversByHour(visits: ClosedVisit[]): { hour: number; covers: number; byZone: Map<string, number> }[] {
  const out = Array.from({ length: 24 }, (_, hour) => ({ hour, covers: 0, byZone: new Map<string, number>() }));
  for (const v of visits) {
    const h = Math.floor((((v.dayMinute % 1440) + 1440) % 1440) / 60);
    out[h].covers += v.guests;
    const z = v.zoneId ?? "-";
    out[h].byZone.set(z, (out[h].byZone.get(z) ?? 0) + v.guests);
  }
  return out;
}

const valid = (v: ClosedVisit) => v.closedAt - v.openedAt >= 5 && v.closedAt - v.openedAt <= 360;

export function turnBySize(visits: ClosedVisit[]): { bucket: SizeBucket; avg: number; median: number; count: number }[] {
  return SIZE_BUCKETS.map((bucket) => {
    const xs = visits
      .filter(valid)
      .filter((v) => sizeOf(v.guests) === bucket)
      .map((v) => v.closedAt - v.openedAt)
      .sort((a, b) => a - b);
    return { bucket, avg: xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0, median: xs.length ? xs[Math.floor((xs.length - 1) / 2)] : 0, count: xs.length };
  });
}

/** union length of [start,end) intervals clipped to the window */
function busyMinutes(intervals: [number, number][], from: number, to: number) {
  const xs = intervals.map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const x of xs) {
    if (!cur || x[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [...x];
    } else cur[1] = Math.max(cur[1], x[1]);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

export interface TableUse {
  tableId: string;
  pct: number;
  turns: number;
  revenue: number;
  /** revenue per seat per open hour */
  perSeatHour: number;
}

/** occupancy of each table over [from, to); `openMinutes` = hours the floor was actually open in that window (default: all of it) */
export function utilization(visits: ClosedVisit[], tables: { id: string; capacity: number }[], from: number, to: number, openMinutes?: number): TableUse[] {
  const span = Math.max(1, openMinutes ?? to - from);
  return tables.map((t) => {
    const mine = visits.filter((v) => v.tableIds.includes(t.id));
    const busy = busyMinutes(mine.map((v) => [v.openedAt, v.closedAt]), from, to);
    const revenue = mine.reduce((s, v) => s + Math.round(v.total / Math.max(1, v.tableIds.length)), 0);
    return { tableId: t.id, pct: Math.round((busy / span) * 100), turns: mine.length, revenue, perSeatHour: Math.round(revenue / Math.max(1, t.capacity) / (span / 60)) };
  });
}

export interface WaiterStats {
  waiterId: string;
  tables: number;
  covers: number;
  sales: number;
  avgCheck: number;
  avgTurn: number;
  /** average minutes to acknowledge a guest call (null = no calls) */
  response: number | null;
}

export function waiterFloorStats(visits: ClosedVisit[], calls: { waiterId: string | null; createdAt: number; ackAt: number | null }[] = []): WaiterStats[] {
  const ids = [...new Set(visits.map((v) => v.waiterId).filter((x): x is string => !!x))];
  return ids
    .map((w) => {
      const mine = visits.filter((v) => v.waiterId === w);
      const turns = mine.filter(valid).map((v) => v.closedAt - v.openedAt);
      const sales = mine.reduce((s, v) => s + v.total, 0);
      const resp = calls.filter((c) => c.waiterId === w && c.ackAt != null).map((c) => c.ackAt! - c.createdAt);
      return {
        waiterId: w,
        tables: mine.length,
        covers: mine.reduce((s, v) => s + v.guests, 0),
        sales,
        avgCheck: mine.length ? Math.round(sales / mine.length) : 0,
        avgTurn: turns.length ? Math.round(turns.reduce((s, x) => s + x, 0) / turns.length) : 0,
        response: resp.length ? Math.round((resp.reduce((s, x) => s + x, 0) / resp.length) * 10) / 10 : null,
      };
    })
    .sort((a, b) => b.sales - a.sales);
}
