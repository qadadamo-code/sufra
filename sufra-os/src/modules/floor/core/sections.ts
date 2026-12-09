/**
 * Waiter sections. Pure.
 *
 *   linearPartition(weights, k) ... split an ordered list into k runs with the most even sums
 *   floorOrder(tables) ............ a walking order over the floor (zone, then serpentine rows), so runs are neighbours
 *   autoBalance(tables, waiters) .. sections of neighbouring tables with balanced seats / covers per waiter
 *   assignmentOf(…) ............... table → waiter for today's shift
 *   waiterLoads(…) ................ tables, covers, open checks and spend per waiter
 *   moveTables(…) ................. move tables to another section (a section owns a table at most once)
 *   hull(points) .................. convex hull (outline of a section on the map)
 */

export interface SectionTable {
  id: string;
  zoneId: string;
  x: number;
  y: number;
  capacity: number;
}

export interface SectionLike {
  id: string;
  tableIds: string[];
}

/** row height (cm) used to walk the floor in serpentine rows */
export const ROW_BAND = 260;

/** zone by zone, rows top → bottom, alternating left→right / right→left (neighbours stay together) */
export function floorOrder<T extends SectionTable>(tables: T[], zoneOrder: string[] = []): T[] {
  const zi = (z: string) => {
    const i = zoneOrder.indexOf(z);
    return i < 0 ? zoneOrder.length : i;
  };
  const zones = [...new Set(tables.map((t) => t.zoneId))].sort((a, b) => zi(a) - zi(b) || a.localeCompare(b));
  const out: T[] = [];
  for (const z of zones) {
    const ts = tables.filter((t) => t.zoneId === z);
    const top = Math.min(...ts.map((t) => t.y));
    const rows = new Map<number, T[]>();
    for (const t of ts) {
      const r = Math.floor((t.y - top) / ROW_BAND);
      rows.set(r, [...(rows.get(r) ?? []), t]);
    }
    [...rows.keys()]
      .sort((a, b) => a - b)
      .forEach((r, i) => {
        const row = rows.get(r)!.sort((a, b) => a.x - b.x || a.y - b.y);
        out.push(...(i % 2 ? row.reverse() : row));
      });
  }
  return out;
}

/**
 * Split `weights` (in order) into `k` contiguous runs minimising the heaviest run (classic linear partition).
 * Returns the index runs; never more runs than items, empty runs only when there are fewer items than k.
 */
export function linearPartition(weights: number[], k: number): number[][] {
  const n = weights.length;
  if (k <= 0) return [];
  if (!n) return Array.from({ length: k }, () => []);
  const parts = Math.min(k, n);
  const prefix = [0];
  for (const w of weights) prefix.push(prefix[prefix.length - 1] + w);
  const sum = (i: number, j: number) => prefix[j] - prefix[i]; // items i..j-1
  // best[p][j] = minimal max-run for the first j items in p runs
  const best: number[][] = Array.from({ length: parts + 1 }, () => Array(n + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: parts + 1 }, () => Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let p = 1; p <= parts; p++)
    for (let j = p; j <= n; j++)
      for (let i = p - 1; i < j; i++) {
        const v = Math.max(best[p - 1][i], sum(i, j));
        if (v < best[p][j]) {
          best[p][j] = v;
          cut[p][j] = i;
        }
      }
  const runs: number[][] = [];
  let j = n;
  for (let p = parts; p >= 1; p--) {
    const i = cut[p][j];
    runs.unshift(Array.from({ length: j - i }, (_, x) => i + x));
    j = i;
  }
  while (runs.length < k) runs.push([]);
  return runs;
}

export interface BalanceOptions {
  /** weight per table instead of its seats (e.g. covers seated right now) */
  weight?: (t: SectionTable) => number;
  zoneOrder?: string[];
}

/**
 * Neighbouring tables shared out so each waiter gets about the same number of seats.
 * Returns waiterId → tableIds in floor order.
 */
export function autoBalance(tables: SectionTable[], waiterIds: string[], opts: BalanceOptions = {}): Map<string, string[]> {
  const out = new Map<string, string[]>(waiterIds.map((w) => [w, []]));
  if (!waiterIds.length || !tables.length) return out;
  const ordered = floorOrder(tables, opts.zoneOrder);
  const weight = opts.weight ?? ((t: SectionTable) => Math.max(1, t.capacity));
  const runs = linearPartition(ordered.map(weight), waiterIds.length);
  runs.forEach((run, i) => out.set(waiterIds[i], run.map((x) => ordered[x].id)));
  return out;
}

/** spread between the busiest and the lightest waiter, in the same unit as the weights */
export function spread(values: number[]) {
  return values.length ? Math.max(...values) - Math.min(...values) : 0;
}

/** table → waiter for a day's shift: shift "all" covers both halves, a specific half wins over "all". */
export function assignmentOf(sections: SectionLike[], shifts: { sectionId: string; waiterId: string; shift: "am" | "pm" | "all" }[], part: "am" | "pm"): Map<string, string> {
  const pick = new Map<string, string>();
  for (const s of shifts.filter((x) => x.shift === "all")) pick.set(s.sectionId, s.waiterId);
  for (const s of shifts.filter((x) => x.shift === part)) pick.set(s.sectionId, s.waiterId);
  const out = new Map<string, string>();
  for (const sec of sections) {
    const w = pick.get(sec.id);
    if (w) for (const t of sec.tableIds) if (!out.has(t)) out.set(t, w);
  }
  return out;
}

/** shift half of a local clock time: before 4 pm is "am" */
export const shiftPartOf = (minuteOfDay: number): "am" | "pm" => (minuteOfDay < 16 * 60 ? "am" : "pm");

export interface LiveTable {
  tableId: string;
  guests: number;
  spend: number;
  open: boolean;
  /** waiter on the check (wins over the section) */
  waiterId?: string | null;
}

export interface WaiterLoad {
  waiterId: string;
  tables: number;
  activeTables: number;
  covers: number;
  spend: number;
}

/** what each waiter is carrying right now (section tables + checks they own elsewhere) */
export function waiterLoads(waiterIds: string[], assignment: Map<string, string>, live: LiveTable[]): WaiterLoad[] {
  const rows = new Map<string, WaiterLoad>(waiterIds.map((w) => [w, { waiterId: w, tables: 0, activeTables: 0, covers: 0, spend: 0 }]));
  for (const [, w] of assignment) {
    const r = rows.get(w);
    if (r) r.tables++;
  }
  for (const l of live) {
    if (!l.open) continue;
    const w = l.waiterId ?? assignment.get(l.tableId);
    if (!w) continue;
    if (!rows.has(w)) rows.set(w, { waiterId: w, tables: 0, activeTables: 0, covers: 0, spend: 0 });
    const r = rows.get(w)!;
    r.activeTables++;
    r.covers += l.guests;
    r.spend += l.spend;
  }
  return [...rows.values()];
}

/** the lightest waiter by covers, then active tables (who should get the next party) */
export function lightestWaiter(loads: WaiterLoad[]): string | null {
  const s = [...loads].sort((a, b) => a.covers - b.covers || a.activeTables - b.activeTables || a.waiterId.localeCompare(b.waiterId));
  return s[0]?.waiterId ?? null;
}

/** move `tableIds` into section `toId`, taking them out of any other section */
export function moveTables<S extends SectionLike>(sections: S[], tableIds: string[], toId: string): S[] {
  return sections.map((s) => {
    const rest = s.tableIds.filter((t) => !tableIds.includes(t));
    return s.id === toId ? { ...s, tableIds: [...rest, ...tableIds] } : rest.length === s.tableIds.length ? s : { ...s, tableIds: rest };
  });
}

export const sectionOf = <S extends SectionLike>(sections: S[], tableId: string) => sections.find((s) => s.tableIds.includes(tableId)) ?? null;

/** convex hull (monotone chain), counter-clockwise */
export function hull(points: { x: number; y: number }[]): { x: number; y: number }[] {
  const ps = [...points].sort((a, b) => a.x - b.x || a.y - b.y).filter((p, i, a) => i === 0 || p.x !== a[i - 1].x || p.y !== a[i - 1].y);
  if (ps.length < 3) return ps;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof ps = [];
  for (const p of ps) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: typeof ps = [];
  for (const p of [...ps].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
