/**
 * 6. إدارة الصالة: the nine table states and who may move a table between them, turn-time tracking and alerts,
 * merge / split / move, the walk-in waitlist with honest quotes, seating suggestions (party size, preferences, waiter
 * load), balanced sections, floor-plan editor helpers and the hall KPIs. Pure.
 */
import type { Localized, TableStatus } from "@/data/types";
import type { BranchesSettings, HallState, HallTable, TableTag, WaitlistEntry } from "@/data/branchTypes";
import type { Tone } from "@/ui/Badge";
import type { Units } from "@/lib/money";

export const HALL_STATES: { id: HallState; label: Localized; tone: Tone }[] = [
  { id: "free", label: { ar: "فاضية", en: "Free" }, tone: "ok" },
  { id: "reserved", label: { ar: "محجوزة", en: "Reserved" }, tone: "info" },
  { id: "seated", label: { ar: "قعدوا", en: "Seated" }, tone: "primary" },
  { id: "ordered", label: { ar: "طلبوا", en: "Ordered" }, tone: "brass" },
  { id: "eating", label: { ar: "بياكلوا", en: "Eating" }, tone: "brass" },
  { id: "bill", label: { ar: "طلبوا الحساب", en: "Bill requested" }, tone: "warn" },
  { id: "paid", label: { ar: "دفعوا", en: "Paid" }, tone: "ok" },
  { id: "dirty", label: { ar: "محتاجة تنضيف", en: "Dirty" }, tone: "danger" },
  { id: "blocked", label: { ar: "مقفولة", en: "Blocked" }, tone: "neutral" },
];
export const stateInfo = (s: HallState) => HALL_STATES.find((x) => x.id === s)!;
export const OCCUPIED: HallState[] = ["seated", "ordered", "eating", "bill", "paid"];

type R = "host" | "waiter" | "cashier" | "busser" | "manager";
const ALL_FLOOR: R[] = ["host", "waiter", "manager"];
/** state machine: from → allowed next states and the floor roles that may do it */
const MOVES: Record<HallState, Partial<Record<HallState, R[]>>> = {
  free: { seated: ALL_FLOOR, reserved: ["host", "manager"], blocked: ["manager"], dirty: ["waiter", "busser", "manager"] },
  reserved: { seated: ALL_FLOOR, free: ["host", "manager"], blocked: ["manager"] },
  seated: { ordered: ["waiter", "manager"], free: ALL_FLOOR, bill: ["waiter", "manager"] },
  ordered: { eating: ["waiter", "manager"], bill: ["waiter", "cashier", "manager"] },
  eating: { bill: ["waiter", "cashier", "manager"], ordered: ["waiter", "manager"] },
  bill: { paid: ["cashier", "waiter", "manager"], eating: ["waiter", "manager"] },
  paid: { dirty: ["waiter", "busser", "cashier", "manager"], free: ["busser", "manager"] },
  dirty: { free: ["busser", "waiter", "host", "manager"] },
  blocked: { free: ["manager"] },
};
/** the floor role of an app role */
export function floorRole(role: string | null | undefined): R | null {
  if (role === "owner" || role === "admin" || role === "manager") return "manager";
  if (role === "waiter") return "waiter";
  if (role === "cashier") return "cashier";
  if (role === "host") return "host";
  if (role === "busser") return "busser";
  return null;
}
export const nextStates = (from: HallState) => Object.keys(MOVES[from]) as HallState[];
export function canMove(from: HallState, to: HallState, role: string | null | undefined): boolean {
  const r = floorRole(role);
  return !!r && !!MOVES[from][to]?.includes(r);
}
/** the stored DiningTable.status for a hall state (eating → ordered, paid → bill: the sub-states live in a mark) */
export const toTableStatus = (s: HallState): TableStatus => (s === "eating" ? "ordered" : s === "paid" ? "bill" : s);

/**
 * A table's hall state from the live rows: a manual mark newer than the table status wins (eating / paid are only
 * known from marks or the check); a paid check with guests still seated reads "paid"; every line served reads "eating".
 */
export function deriveState(
  t: { status: TableStatus; statusSince: string | null },
  check: { status: string; paid: Units; total: Units } | null,
  allServed: boolean,
  mark: { state: HallState; at: string } | null,
): HallState {
  if (mark && (!t.statusSince || mark.at >= t.statusSince) && toTableStatus(mark.state) === t.status) return mark.state;
  if (check && check.total > 0 && check.paid >= check.total && OCCUPIED.includes(t.status as HallState)) return "paid";
  if (t.status === "ordered" && allServed) return "eating";
  if (t.status === "bill" && check && check.total > 0 && check.paid >= check.total) return "paid";
  return t.status as HallState;
}

/* ───────────── timers & alerts ───────────── */

export const minutesIn = (t: Pick<HallTable, "since">, now: number) => Math.max(0, Math.floor((now - t.since) / 60000));
export const turnMinutes = (t: Pick<HallTable, "seatedAt">, now: number) => (t.seatedAt ? Math.max(0, Math.floor((now - t.seatedAt) / 60000)) : 0);

export interface StateAlert {
  tableId: string;
  label: string;
  state: HallState;
  minutes: number;
  limit: number;
  kind: "state" | "turn";
  severity: "warn" | "danger";
}
/** tables stuck in a state longer than its limit, and parties past the turn target (danger at 1.5× the limit) */
export function stateAlerts(tables: HallTable[], s: BranchesSettings, now: number): StateAlert[] {
  const out: StateAlert[] = [];
  for (const t of tables) {
    const limit = s.hall.stateAlertMin[t.state];
    const m = minutesIn(t, now);
    if (limit > 0 && m >= limit) out.push({ tableId: t.id, label: t.label, state: t.state, minutes: m, limit, kind: "state", severity: m >= limit * 1.5 ? "danger" : "warn" });
    const turn = turnMinutes(t, now);
    if (OCCUPIED.includes(t.state) && turn >= s.hall.turnTargetMin) out.push({ tableId: t.id, label: t.label, state: t.state, minutes: turn, limit: s.hall.turnTargetMin, kind: "turn", severity: turn >= s.hall.turnTargetMin * 1.5 ? "danger" : "warn" });
  }
  return out.sort((a, b) => b.minutes / b.limit - a.minutes / a.limit);
}

/* ───────────── merge / split / move ───────────── */

export type Verdict = { ok: true } | { ok: false; reason: Localized };
const no = (ar: string, en: string): Verdict => ({ ok: false, reason: { ar, en } });

/** join tables for one party: at most one of them occupied, the rest free; same zone unless allowed */
export function canMerge(tables: HallTable[], s: BranchesSettings): Verdict {
  if (tables.length < 2) return no("اختار ترابيزتين على الأقل", "Pick at least two tables");
  if (tables.some((t) => t.state === "blocked" || t.state === "dirty")) return no("فيه ترابيزة مقفولة أو محتاجة تنضيف", "A table is blocked or dirty");
  if (tables.filter((t) => OCCUPIED.includes(t.state)).length > 1) return no("مينفعش تدمج ترابيزتين عليهم ناس، انقل الحساب الأول", "Two occupied tables: move a check first");
  if (!s.hall.allowMergeAcrossZones && new Set(tables.map((t) => t.zoneId)).size > 1) return no("الترابيزات في صالات مختلفة", "Tables are in different halls");
  return { ok: true };
}
export const mergedSeats = (tables: Pick<HallTable, "seats">[]) => tables.reduce((s, t) => s + t.seats, 0);

/** split a party over its joined tables: the primary keeps the check, the others turn dirty if they were used, else free */
export function splitPlan(tables: HallTable[], primaryId: string, usedIds: string[]): { tableId: string; state: HallState }[] {
  return tables.filter((t) => t.id !== primaryId).map((t) => ({ tableId: t.id, state: usedIds.includes(t.id) ? "dirty" : "free" }));
}

/** move a party to another table: it must be free (or reserved for them) and seat the party */
export function canMoveParty(from: HallTable, to: HallTable): Verdict {
  if (!OCCUPIED.includes(from.state)) return no("الترابيزة دي مفيهاش ناس", "No party at this table");
  if (to.id === from.id) return no("نفس الترابيزة", "Same table");
  if (to.state !== "free" && to.state !== "reserved") return no("الترابيزة التانية مش فاضية", "Target table is not free");
  if (to.seats < from.party) return no(`الترابيزة ${to.label} تقعد ${to.seats} بس`, `Table ${to.label} seats ${to.seats} only`);
  return { ok: true };
}

/* ───────────── waiter load & sections ───────────── */

export interface WaiterLoad {
  waiterId: string;
  tables: number;
  covers: number;
  /** tables in a needy state (bill, seated without order) */
  needy: number;
}
export function waiterLoads(tables: HallTable[], waiterIds: string[]): WaiterLoad[] {
  return waiterIds.map((w) => {
    const mine = tables.filter((t) => t.waiterId === w && OCCUPIED.includes(t.state));
    return { waiterId: w, tables: mine.length, covers: mine.reduce((s, t) => s + t.party, 0), needy: mine.filter((t) => t.state === "bill" || t.state === "seated").length };
  });
}

/**
 * Balanced sections: tables sorted along the room (zone, then right-to-left rows), cut into contiguous runs with about
 * the same number of seats for each waiter.
 */
export function balanceSections(tables: Pick<HallTable, "id" | "zoneId" | "seats" | "x" | "y">[], waiterIds: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(waiterIds.map((w) => [w, []]));
  if (!waiterIds.length) return out;
  const sorted = [...tables].sort((a, b) => a.zoneId.localeCompare(b.zoneId) || Math.round(a.y / 150) - Math.round(b.y / 150) || b.x - a.x);
  const total = sorted.reduce((s, t) => s + t.seats, 0);
  const per = total / waiterIds.length;
  let w = 0;
  let acc = 0;
  for (const t of sorted) {
    if (acc >= per * (w + 1) - t.seats / 2 && w < waiterIds.length - 1) w++;
    out[waiterIds[w]].push(t.id);
    acc += t.seats;
  }
  return out;
}

/* ───────────── seating suggestions (auto-seat) ───────────── */

export interface SeatOption {
  tableIds: string[];
  labels: string[];
  seats: number;
  waiterId: string | null;
  score: number;
  reasons: Localized[];
}
const near = (a: HallTable, b: HallTable) => a.zoneId === b.zoneId && Math.abs(a.x - b.x) <= (a.w + b.w) / 2 + 40 && Math.abs(a.y - b.y) <= (a.h + b.h) / 2 + 40;

/**
 * Best tables for a party, highest score first. Score (0–100):
 *   fit 45   — no wasted seats is best; a 2-top for 6 is impossible; a 6-top for 2 loses points
 *   prefs 25 — share of the guest's wishes (window, quiet, kids …) the table has
 *   load 20  — the section waiter with fewer covers right now (or the waiter asked for)
 *   ready 10 — free now beats reserved-later
 * Big parties also get pairs of free neighbouring tables.
 */
export function seatSuggestions(party: number, prefs: TableTag[], tables: HallTable[], s: BranchesSettings, opts: { waiterId?: string | null; limit?: number } = {}): SeatOption[] {
  const free = tables.filter((t) => t.state === "free");
  const all = new Map(waiterLoads(tables, [...new Set(tables.map((t) => t.waiterId).filter((x): x is string => !!x))]).map((l) => [l.waiterId, l]));
  const cap = Math.max(1, s.hall.maxCoversPerWaiter);
  const options: HallTable[][] = free.map((t) => [t]);
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (near(free[i], free[j]) && free[i].seats + free[j].seats >= party && Math.max(free[i].seats, free[j].seats) < party) options.push([free[i], free[j]]);
  const out: SeatOption[] = [];
  for (const ts of options) {
    const seats = ts.reduce((a, t) => a + t.seats, 0);
    const minSeats = Math.min(...ts.map((t) => t.minSeats));
    if (seats < party || (ts.length === 1 && party < minSeats)) continue;
    const reasons: Localized[] = [];
    const waste = seats - party;
    const fit = Math.max(0, 45 - waste * 9 - (ts.length - 1) * 8);
    if (waste === 0) reasons.push({ ar: "مقاسها مظبوط", en: "Perfect fit" });
    const tags = new Set(ts.flatMap((t) => t.tags));
    const hit = prefs.filter((p) => tags.has(p)).length;
    const pref = prefs.length ? Math.round((25 * hit) / prefs.length) : 15;
    if (hit) reasons.push({ ar: `فيها ${hit} من طلبات الضيف`, en: `Matches ${hit} wishes` });
    const waiterId = opts.waiterId ?? ts[0].waiterId;
    const covers = waiterId ? (all.get(waiterId)?.covers ?? 0) : cap / 2;
    let load = Math.max(0, Math.round(20 * (1 - covers / cap)));
    if (waiterId && covers + party > cap) load = 0;
    // «القعاد في قسم نفس الويتر»: the requested waiter's own tables win, and a joined pair stays inside one section;
    // switched off, the requested waiter simply follows the guest to whatever table fits best
    let section = 0;
    const oneSection = ts.every((t) => t.waiterId === ts[0].waiterId);
    if (s.hall.seatPreferSection && ts.length > 1) {
      if (oneSection) reasons.push({ ar: "الترابيزتين في قسم واحد", en: "Both tables in one section" });
      else section -= 12;
    }
    if (opts.waiterId && s.hall.seatPreferSection && ts.every((t) => t.waiterId === opts.waiterId)) {
      load = 20;
      section += 25;
      reasons.push({ ar: "في قسم الويتر المطلوب", en: "In the requested waiter's section" });
    } else if (load >= 15) reasons.push({ ar: "الويتر عنده شغل أقل", en: "Waiter has a lighter load" });
    out.push({ tableIds: ts.map((t) => t.id), labels: ts.map((t) => t.label), seats, waiterId, score: fit + pref + load + section + 10, reasons });
  }
  return out.sort((a, b) => b.score - a.score || a.seats - b.seats).slice(0, opts.limit ?? 5);
}

/* ───────────── waitlist ───────────── */

/**
 * Honest quote for a walk-in: the tables that could seat the party, when each frees up (turn target minus the time
 * already sat, dirty tables ≈ the cleaning limit), and the party's place among those waiting for the same size.
 */
export function quoteWait(party: number, tables: HallTable[], waiting: Pick<WaitlistEntry, "party" | "status">[], s: BranchesSettings, now: number): number {
  const fits = tables.filter((t) => t.seats >= party && t.state !== "blocked");
  if (fits.some((t) => t.state === "free")) {
    const ahead = waiting.filter((w) => w.status === "waiting" && w.party <= party).length;
    if (!ahead) return 0;
  }
  const freeIn = fits
    .map((t) => {
      if (t.state === "free") return 0;
      if (t.state === "dirty") return Math.max(1, s.hall.stateAlertMin.dirty - minutesIn(t, now));
      if (t.state === "reserved") return 90;
      const left = s.hall.turnTargetMin - turnMinutes(t, now);
      const bump = t.state === "bill" || t.state === "paid" ? 5 : t.state === "eating" ? 20 : 35;
      return Math.max(bump, left) + s.hall.stateAlertMin.dirty;
    })
    .sort((a, b) => a - b);
  if (!freeIn.length) return 120;
  const place = waiting.filter((w) => w.status === "waiting" && Math.abs(w.party - party) <= 2).length;
  const at = freeIn[Math.min(place, freeIn.length - 1)] + Math.max(0, place - freeIn.length + 1) * s.hall.turnTargetMin;
  return Math.ceil((at + s.hall.quoteBufferMin) / 5) * 5;
}

const WAIT_FLOW: Record<WaitlistEntry["status"], WaitlistEntry["status"][]> = { waiting: ["notified", "seated", "left"], notified: ["seated", "left", "no_show", "waiting"], seated: [], left: [], no_show: [] };
export const canWaitMove = (from: WaitlistEntry["status"], to: WaitlistEntry["status"]) => WAIT_FLOW[from].includes(to);
/** a notified party that has not come within the hold time */
export const isNoShow = (e: Pick<WaitlistEntry, "status" | "notifiedAt">, s: BranchesSettings, now: number) => e.status === "notified" && !!e.notifiedAt && now - Date.parse(e.notifiedAt) > s.hall.waitlistHoldMin * 60_000;

/** the message slot for SMS / WhatsApp (the messaging team sends it; without a provider key the link opens the phone app) */
export function readyMessage(e: Pick<WaitlistEntry, "name">, place: string, holdMin: number): Localized {
  return {
    ar: `أهلاً ${e.name}، ترابيزتك جاهزة في ${place}. من فضلك تعالى للاستقبال خلال ${holdMin} دقايق.`,
    en: `Hi ${e.name}, your table at ${place} is ready. Please come to the host stand within ${holdMin} minutes.`,
  };
}
export function notifyLink(channel: "sms" | "whatsapp", phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "");
  const intl = digits.startsWith("0") ? `20${digits.slice(1)}` : digits;
  return channel === "whatsapp" ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : `sms:${digits}?body=${encodeURIComponent(text)}`;
}

/* ───────────── KPIs ───────────── */

export interface Turn {
  tableId: string;
  waiterId: string | null;
  seats: number;
  party: number;
  seatedAt: number;
  leftAt: number;
  total: Units;
}
export interface HallKpis {
  turns: number;
  covers: number;
  avgTurnMin: number;
  medianTurnMin: number;
  coversPerWaiter: Record<string, number>;
  revenue: Units;
  /** revenue per available seat-hour */
  revPash: Units;
  /** seat occupancy over the open hours (bp) */
  seatUseBp: number;
  avgCheckPerCover: Units;
}
export function hallKpis(turns: Turn[], totalSeats: number, openHours: number): HallKpis {
  const mins = turns.map((t) => Math.max(0, (t.leftAt - t.seatedAt) / 60000)).sort((a, b) => a - b);
  const covers = turns.reduce((s, t) => s + t.party, 0);
  const revenue = turns.reduce((s, t) => s + t.total, 0);
  const cpw: Record<string, number> = {};
  for (const t of turns) if (t.waiterId) cpw[t.waiterId] = (cpw[t.waiterId] ?? 0) + t.party;
  const seatHours = totalSeats * openHours;
  const usedSeatHours = turns.reduce((s, t) => s + (t.party * Math.max(0, t.leftAt - t.seatedAt)) / 3600_000, 0);
  return {
    turns: turns.length,
    covers,
    avgTurnMin: mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : 0,
    medianTurnMin: mins.length ? Math.round(mins.length % 2 ? mins[(mins.length - 1) / 2] : (mins[mins.length / 2 - 1] + mins[mins.length / 2]) / 2) : 0,
    coversPerWaiter: cpw,
    revenue,
    revPash: seatHours ? Math.round(revenue / seatHours) : 0,
    seatUseBp: seatHours ? Math.min(10_000, Math.round((usedSeatHours * 10_000) / seatHours)) : 0,
    avgCheckPerCover: covers ? Math.round(revenue / covers) : 0,
  };
}

/* ───────────── floor-plan editor helpers ───────────── */

type Box = { id: string; x: number; y: number; w: number; h: number };
export const snap = (v: number, grid: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
/** align selected tables on an edge or centre line (x/y are centres, cm) */
export function align<T extends Box>(ts: T[], edge: "left" | "right" | "top" | "bottom" | "centerX" | "centerY"): T[] {
  if (ts.length < 2) return ts;
  const v = {
    left: Math.min(...ts.map((t) => t.x - t.w / 2)),
    right: Math.max(...ts.map((t) => t.x + t.w / 2)),
    top: Math.min(...ts.map((t) => t.y - t.h / 2)),
    bottom: Math.max(...ts.map((t) => t.y + t.h / 2)),
    centerX: ts.reduce((s, t) => s + t.x, 0) / ts.length,
    centerY: ts.reduce((s, t) => s + t.y, 0) / ts.length,
  }[edge];
  return ts.map((t) => {
    if (edge === "left") return { ...t, x: v + t.w / 2 };
    if (edge === "right") return { ...t, x: v - t.w / 2 };
    if (edge === "top") return { ...t, y: v + t.h / 2 };
    if (edge === "bottom") return { ...t, y: v - t.h / 2 };
    if (edge === "centerX") return { ...t, x: Math.round(v) };
    return { ...t, y: Math.round(v) };
  });
}
/** spread tables evenly between the first and the last along an axis */
export function distribute<T extends Box>(ts: T[], axis: "x" | "y"): T[] {
  if (ts.length < 3) return ts;
  const sorted = [...ts].sort((a, b) => a[axis] - b[axis]);
  const a = sorted[0][axis];
  const b = sorted[sorted.length - 1][axis];
  const step = (b - a) / (sorted.length - 1);
  const pos = new Map(sorted.map((t, i) => [t.id, Math.round(a + step * i)]));
  return ts.map((t) => ({ ...t, [axis]: pos.get(t.id)! }));
}
/** number tables in reading order for Arabic (rows top to bottom, right to left): new labels by id */
export function autoNumber(ts: Box[], start = 1, rowCm = 120): Record<string, string> {
  const sorted = [...ts].sort((a, b) => Math.round(a.y / rowCm) - Math.round(b.y / rowCm) || b.x - a.x);
  return Object.fromEntries(sorted.map((t, i) => [t.id, String(start + i)]));
}
/** pairs of tables that overlap or sit closer than `gap` cm (chairs need room) */
export function crowded(ts: Box[], gap = 60): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < ts.length; i++)
    for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i];
      const b = ts[j];
      const dx = Math.abs(a.x - b.x) - (a.w + b.w) / 2;
      const dy = Math.abs(a.y - b.y) - (a.h + b.h) / 2;
      if (dx < gap && dy < gap) out.push([a.id, b.id]);
    }
  return out;
}
