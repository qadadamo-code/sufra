/**
 * 5. برج المراقبة — live figures from the real rows: the POS checks and payments, the orders and their kitchen lines,
 * the floor tables, the open cash shifts and their movements, the roster and the time clock, and the waitlist.
 * Pure. A branch with no POS activity at all keeps its last snapshot (`live` doc) so the tower is never blank.
 */
import type { CashMovement, Check, DiningTable, Order, OrderItem, Payment, Shift } from "@/data/types";
import type { AttendancePunch, RotaShift } from "@/data/hrTypes";
import type { BranchLive } from "@/data/branchTypes";
import type { Units } from "@/lib/money";
import { hm, localParts } from "./geo";

export interface LiveRows {
  checks: Pick<Check, "branchId" | "status" | "guests" | "total" | "discountTotal" | "openedAt" | "closedAt">[];
  orders: Pick<Order, "id" | "branchId" | "status" | "openedAt">[];
  items: Pick<OrderItem, "orderId" | "status" | "qty" | "unitPrice" | "firedAt" | "readyAt" | "updatedAt">[];
  tables: Pick<DiningTable, "branchId" | "status">[];
  payments: Pick<Payment, "branchId" | "method" | "amount" | "status" | "createdAt">[];
  shifts: Pick<Shift, "id" | "branchId" | "status" | "openingFloat" | "openedAt">[];
  cashMoves: Pick<CashMovement, "shiftId" | "kind" | "amount">[];
  rota: Pick<RotaShift, "branchId" | "membershipId" | "date" | "start" | "end">[];
  punches: Pick<AttendancePunch, "branchId" | "membershipId" | "at" | "kind" | "voided">[];
  /** parties waiting per branch (waitlist) */
  waiting: Record<string, number>;
}
export interface LiveOpts {
  now: number;
  tz: string;
  /** a fired line not ready after this many minutes is late (settings.hq.kitchenLateMin) */
  kitchenLateMin: number;
}

const OCCUPIED = new Set<DiningTable["status"]>(["seated", "ordered", "bill"]);
const minutesBetween = (a: string, b: number) => (b - Date.parse(a)) / 60_000;

/** is a shift (start–end, may cross midnight) on at this minute of its day? */
export function shiftCovers(start: string, end: string, minute: number): boolean {
  const s = hm(start);
  const e = hm(end) <= s ? hm(end) + 1440 : hm(end);
  return (minute >= s && minute < e) || (minute + 1440 >= s && minute + 1440 < e);
}

/** one branch's live board from the real rows */
export function deriveLive(branchId: string, rows: LiveRows, o: LiveOpts): BranchLive {
  const { day, minutes } = localParts(o.now, o.tz);
  const today = (iso: string | null | undefined) => !!iso && localParts(Date.parse(iso), o.tz).day === day;
  const checks = rows.checks.filter((c) => c.branchId === branchId && c.status !== "void");
  const paidToday = checks.filter((c) => c.status === "paid" && today(c.closedAt));
  const sales = paidToday.reduce((s, c) => s + c.total, 0);
  const discounts = paidToday.reduce((s, c) => s + (c.discountTotal ?? 0), 0);
  const covers = checks.filter((c) => today(c.openedAt) || (c.status === "paid" && today(c.closedAt))).reduce((s, c) => s + (c.guests || 0), 0);

  const orders = rows.orders.filter((x) => x.branchId === branchId);
  const orderIds = new Set(orders.map((x) => x.id));
  const ordersToday = orders.filter((x) => x.status !== "void" && today(x.openedAt)).length;
  const items = rows.items.filter((i) => orderIds.has(i.orderId));
  const late = items.filter((i) => (i.status === "sent" || i.status === "preparing") && i.firedAt && minutesBetween(i.firedAt, o.now) > o.kitchenLateMin).length;
  const done = items.filter((i) => i.firedAt && i.readyAt && today(i.readyAt));
  const avgTicketMin = done.length ? Math.round(done.reduce((s, i) => s + (Date.parse(i.readyAt!) - Date.parse(i.firedAt!)) / 60_000, 0) / done.length) : 0;
  const voids = items.filter((i) => i.status === "void" && today(i.updatedAt)).reduce((s, i) => s + i.qty * i.unitPrice, 0);

  const tables = rows.tables.filter((t) => t.branchId === branchId && t.status !== "blocked");
  const openTables = tables.filter((t) => OCCUPIED.has(t.status)).length;

  // cash in the drawers now: the open tills' floats + cash taken since the first of them opened + paid-in − paid-out
  // (a payment is not tied to a till, so with two tills open it is counted once, from the earliest opening)
  const open = rows.shifts.filter((s) => s.branchId === branchId && s.status === "open");
  let cash: Units = 0;
  if (open.length) {
    const from = Math.min(...open.map((s) => Date.parse(s.openedAt)));
    const ids = new Set(open.map((s) => s.id));
    cash += open.reduce((s, sh) => s + sh.openingFloat, 0);
    cash += rows.payments.filter((p) => p.branchId === branchId && p.method === "cash" && p.status === "captured" && Date.parse(p.createdAt) >= from).reduce((s, p) => s + p.amount, 0);
    cash += rows.cashMoves.filter((m) => ids.has(m.shiftId)).reduce((s, m) => s + (m.kind === "in" ? m.amount : m.kind === "out" ? -m.amount : 0), 0);
  }

  // people: planned now on the roster vs clocked in now (last punch today is in / on a break)
  const staffPlanned = new Set(rows.rota.filter((r) => r.branchId === branchId && r.membershipId && ((r.date === day && shiftCovers(r.start, r.end, minutes)) || (r.date < day && hm(r.end) <= hm(r.start) && minutes < hm(r.end)))).map((r) => r.membershipId)).size;
  const last = new Map<string, Pick<AttendancePunch, "at" | "kind">>();
  for (const p of rows.punches) {
    if (p.voided || p.branchId !== branchId || !p.membershipId || !today(p.at)) continue;
    const cur = last.get(p.membershipId);
    if (!cur || cur.at < p.at) last.set(p.membershipId, p);
  }
  const staffOnShift = [...last.values()].filter((p) => p.kind !== "out").length;

  return {
    branchId, at: new Date(o.now).toISOString(), sales, covers, orders: ordersToday, openTables, tables: tables.length, kitchenLate: late, avgTicketMin,
    staffOnShift, staffPlanned, cash, voids, discounts, waiting: rows.waiting[branchId] ?? 0,
  };
}

/** does this branch have any real activity to show (otherwise its snapshot is kept)? */
export function hasActivity(branchId: string, rows: LiveRows): boolean {
  return rows.checks.some((c) => c.branchId === branchId) || rows.orders.some((x) => x.branchId === branchId) || rows.shifts.some((s) => s.branchId === branchId && s.status === "open") || rows.punches.some((p) => p.branchId === branchId);
}

export type LiveSource = "pos" | "snapshot" | "none";
/** the tower's live list: real figures where the branch has activity, else the last snapshot, else zeros */
export function liveBoard(branchIds: string[], rows: LiveRows, snapshots: BranchLive[], o: LiveOpts): (BranchLive & { source: LiveSource })[] {
  return branchIds.map((id) => {
    if (hasActivity(id, rows)) return { ...deriveLive(id, rows, o), source: "pos" as const };
    const snap = snapshots.filter((s) => s.branchId === id).sort((a, b) => b.at.localeCompare(a.at))[0];
    if (snap) return { ...snap, source: "snapshot" as const };
    return { ...deriveLive(id, rows, o), source: "none" as const };
  });
}
