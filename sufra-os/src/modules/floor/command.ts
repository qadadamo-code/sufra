/**
 * Floor command center: everything the live floor knows about a table beyond its state —
 * predicted free time, course progress, spend, section & waiter, guest flags, what needs attention —
 * plus the turn-time model, waiter loads and the 3-hour forecast.
 */
import { useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { BusserTask, FloorSection, FloorTemplate, SectionShift, TableCombo, ZoneKind } from "@/data/floorTypes";
import type { Check, Customer, DiningTable, HallCall, Membership, Order, OrderItem, Reservation, Zone } from "@/data/types";
import { buildTurnModel, localMinuteOfDay, longSeated, occupancyForecast, predictFreeAt, predictStay, type ForecastSlot, type TurnModel } from "./core/predict";
import { assignmentOf, shiftPartOf, waiterLoads, type WaiterLoad } from "./core/sections";
import { toMin, type FloorView, type TableView } from "./model";
import type { useFloorData } from "./useFloor";

export type Attention = "call" | "bill" | "long" | "dirty" | "late" | "atRisk" | "ready" | "allergy";
export type HeatMode = "spend" | "turn" | "covers";

export interface CourseProgress {
  total: number;
  served: number;
  ready: number;
  cooking: number;
  held: number;
  /** lowest course still held (fire it next) */
  nextCourse: number | null;
}

export interface TableIntel {
  /** epoch minutes when the table should be free (null = free already) */
  freeAt: number | null;
  /** minutes until free (0 = free now) */
  freeIn: number;
  /** the stay the model expects for this party (min) */
  stay: number | null;
  progress: CourseProgress;
  spend: number;
  sectionId: string | null;
  sectionColor: string | null;
  /** waiter of the section on today's shift */
  assignedWaiterId: string | null;
  vip: boolean;
  birthday: boolean;
  allergies: string | null;
  /** open guest calls (QR service calls + hall calls) */
  calls: number;
  attention: Attention[];
  /** 0..1 per heat mode */
  heat: Record<HeatMode, number>;
}

export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** default kind from the zone's name when it was never set */
export function zoneKindOf(z: Pick<Zone, "name"> & { kind?: ZoneKind | null }): ZoneKind {
  if (z.kind) return z.kind;
  const n = `${z.name.ar} ${z.name.en}`.toLowerCase();
  if (/تراس|terrace|patio|outdoor|برّه|بره/.test(n)) return "terrace";
  if (/روف|سطح|roof/.test(n)) return "rooftop";
  if (/جنين|حديق|garden/.test(n)) return "garden";
  if (/vip|كبار/.test(n)) return "vip";
  if (/خاص|private|room|أوضة|غرفة/.test(n)) return "private";
  if (/بار|bar/.test(n)) return "bar";
  return "indoor";
}
export const OUTDOOR: ZoneKind[] = ["terrace", "rooftop", "garden"];

export const SECTION_COLORS = ["#0d7a6f", "#b4531f", "#7647c6", "#2f6f9f", "#a8700c", "#c2412d", "#1d8a4f", "#9a3b6b"];

/** rows the command center adds to the floor data */
export function useCommandRows(branchId: string | null) {
  const bq = branchId ? { branchId } : {};
  const day = localDay();
  const since28 = useMemo(() => new Date(Date.now() - 28 * 86_400_000).toISOString(), []);
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }, []);
  const sections = useLive("floorSections", { where: bq, orderBy: [{ field: "sort" }] }).data as FloorSection[];
  const shiftsAll = useLive("sectionShifts", { where: bq }).data as SectionShift[];
  const combos = useLive("tableCombos", { where: bq }).data as TableCombo[];
  const templates = useLive("floorTemplates", { where: bq }).data as FloorTemplate[];
  const busser = useLive("busserTasks", { where: { ...bq, status: ["open", "doing"] } }).data as BusserTask[];
  const history = useLive("checks", { where: { ...bq, status: "paid" }, gte: { closedAt: since28 } }).data as Check[];
  const hallCalls = useLive("hallCalls", { where: bq, gte: { createdAt: today } }).data as HallCall[];
  const customers = useLive("customers").data as Customer[];
  const shifts = useMemo(() => shiftsAll.filter((s) => s.day === day), [shiftsAll, day]);
  return useMemo(() => ({ sections, shifts, shiftsAll, combos, templates, busser, history, hallCalls, customers, day }), [sections, shifts, shiftsAll, combos, templates, busser, history, hallCalls, customers, day]);
}

export type CommandRows = ReturnType<typeof useCommandRows>;

/** the open orders' lines, live (course progress on the floor) */
export function useOpenItems(orders: Order[]) {
  const ids = useMemo(() => orders.map((o) => o.id), [orders]);
  return useLive("orderItems", { where: { orderId: ids.length ? ids : ["__none"] } }, { enabled: ids.length > 0 }).data as OrderItem[];
}

export function progressOf(items: OrderItem[]): CourseProgress {
  const live = items.filter((i) => i.status !== "void");
  const held = live.filter((i) => i.status === "new");
  return {
    total: live.length,
    served: live.filter((i) => i.status === "served").length,
    ready: live.filter((i) => i.status === "ready").length,
    cooking: live.filter((i) => i.status === "sent" || i.status === "preparing").length,
    held: held.length,
    nextCourse: held.length ? Math.min(...held.map((i) => i.course)) : null,
  };
}

export interface CommandInput {
  view: FloorView;
  tables: DiningTable[];
  zones: Zone[];
  checks: Check[];
  orders: Order[];
  items: OrderItem[];
  reservations: Reservation[];
  waiting: Reservation[];
  members: Membership[];
  rows: CommandRows;
  now: number;
}

export interface Command {
  intel: Map<string, TableIntel>;
  model: TurnModel;
  assignment: Map<string, string>;
  loads: WaiterLoad[];
  waiters: Membership[];
  forecast: ForecastSlot[];
  attentionCount: number;
}

export function deriveCommand(d: CommandInput): Command {
  const nowMin = d.now / 60000;
  const model = buildTurnModel(d.rows.history.filter((c) => c.closedAt && c.tableIds.length).map((c) => ({ openedAt: toMin(c.openedAt), closedAt: toMin(c.closedAt!), guests: c.guests })));
  const part = shiftPartOf(localMinuteOfDay(nowMin));
  const assignment = assignmentOf(d.rows.sections, d.rows.shifts, part);
  for (const t of d.tables) if (!assignment.has(t.id) && t.waiterId) assignment.set(t.id, t.waiterId);
  const sectionOfTable = new Map<string, FloorSection>();
  for (const s of d.rows.sections) for (const t of s.tableIds) if (!sectionOfTable.has(t)) sectionOfTable.set(t, s);
  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const i of d.items) itemsByOrder.set(i.orderId, [...(itemsByOrder.get(i.orderId) ?? []), i]);
  const itemsByCheck = new Map<string, OrderItem[]>();
  for (const o of d.orders) if (o.checkId) itemsByCheck.set(o.checkId, [...(itemsByCheck.get(o.checkId) ?? []), ...(itemsByOrder.get(o.id) ?? [])]);
  const customerById = new Map(d.rows.customers.map((c) => [c.id, c]));
  const resById = new Map(d.reservations.map((r) => [r.id, r]));
  const zoneById = new Map(d.zones.map((z) => [z.id, z]));
  const hallOpen = d.rows.hallCalls.filter((c) => c.tableId && (c.status === "open" || c.status === "ack"));
  const longs = new Set(
    longSeated(
      [...d.view.tables.values()].filter((tv) => tv.check && tv.check.tableIds[0] === tv.table.id).map((tv) => ({ tableId: tv.table.id, openedAt: toMin(tv.check!.openedAt), guests: tv.guests || 1, maxStay: zoneById.get(tv.table.zoneId)?.rules?.maxStayMin ?? null })),
      model,
      nowMin,
    ).map((x) => x.tableId),
  );

  const intel = new Map<string, TableIntel>();
  let maxSpend = 1;
  for (const tv of d.view.tables.values()) if (tv.check) maxSpend = Math.max(maxSpend, tv.check.total);
  for (const tv of d.view.tables.values()) {
    const t = tv.table;
    const c = tv.check;
    const its = c ? itemsByCheck.get(c.id) ?? [] : [];
    const progress = progressOf(its);
    const stay = c ? predictStay(model, Math.max(1, c.guests), localMinuteOfDay(toMin(c.openedAt))) : null;
    const freeAt = c ? predictFreeAt(model, { openedAt: toMin(c.openedAt), guests: Math.max(1, c.guests) }, nowMin, { billRequested: c.status === "bill_requested", ...progress }) : null;
    const booking = (c?.reservationId ? resById.get(c.reservationId) : null) ?? (tv.state === "reserved" ? tv.next : null);
    const customer = c?.customerId ? customerById.get(c.customerId) : booking?.customerId ? customerById.get(booking.customerId) : null;
    const vip = !!(booking?.tags.includes("vip") || customer?.tags?.some((x) => /vip/i.test(x)));
    const allergies = booking?.allergies || (customer?.notes && /حساسي|allerg/i.test(customer.notes) ? customer.notes : null) || null;
    const calls = tv.calls.filter((x) => x.status === "open").length + hallOpen.filter((x) => x.tableId === t.id && x.status === "open").length;
    const attention: Attention[] = [];
    if (calls) attention.push("call");
    if (progress.ready) attention.push("ready");
    if (tv.state === "bill") attention.push("bill");
    if (c && (longs.has(t.id) || tv.state === "long")) attention.push("long");
    if (tv.state === "dirty") attention.push("dirty");
    if (tv.late) attention.push("late");
    if (tv.atRisk) attention.push("atRisk");
    if (allergies && c) attention.push("allergy");
    const sec = sectionOfTable.get(t.id) ?? null;
    intel.set(t.id, {
      freeAt,
      freeIn: freeAt ? Math.max(0, Math.round(freeAt - nowMin)) : 0,
      stay,
      progress,
      spend: c?.total ?? 0,
      sectionId: sec?.id ?? null,
      sectionColor: sec?.color ?? null,
      assignedWaiterId: assignment.get(t.id) ?? null,
      vip,
      birthday: !!booking?.tags.includes("birthday"),
      allergies,
      calls,
      attention,
      heat: {
        spend: c ? Math.min(1, c.total / maxSpend) : 0,
        turn: c && stay && tv.elapsed != null ? Math.min(1, tv.elapsed / (stay * 1.3)) : 0,
        covers: c ? Math.min(1, (c.guests || 0) / Math.max(1, tv.capacity)) : 0,
      },
    });
  }

  const waiters = d.members.filter((m) => m.active && (m.role === "waiter" || m.role === "manager"));
  const live = [...d.view.tables.values()]
    .filter((tv) => tv.check && tv.check.tableIds[0] === tv.table.id)
    .map((tv) => ({ tableId: tv.table.id, guests: tv.check!.guests, spend: tv.check!.total, open: true, waiterId: tv.waiter?.id ?? null }));
  const loads = waiterLoads(
    waiters.filter((w) => w.role === "waiter" || [...assignment.values()].includes(w.id)).map((w) => w.id),
    assignment,
    live,
  );

  const tablesForecast = [...d.view.tables.values()].filter((tv) => tv.state !== "blocked").map((tv) => ({ id: tv.table.id, capacity: tv.capacity }));
  const seen = new Set<string>();
  const seated = [...d.view.tables.values()]
    .filter((tv) => tv.check && !seen.has(tv.check.id) && seen.add(tv.check.id))
    .map((tv) => ({ tableIds: tv.check!.tableIds, guests: tv.check!.guests, freeAt: intel.get(tv.table.id)?.freeAt ?? nowMin + 30 }));
  const bookings = d.reservations
    .filter((r) => (r.status === "pending" || r.status === "confirmed") && toMin(r.startsAt) + r.durationMin > nowMin)
    .map((r) => ({ start: toMin(r.startsAt), duration: r.durationMin, party: r.party, tableIds: r.tableIds }));
  const forecast = occupancyForecast({ tables: tablesForecast, seated, bookings, waiting: d.waiting.map((w) => w.party) }, Math.floor(nowMin / 15) * 15, 180, 15);
  const attentionCount = [...intel.values()].filter((x) => x.attention.some((a) => a !== "allergy")).length;
  return { intel, model, assignment, loads, waiters, forecast, attentionCount };
}

/** the floor data + command center in one hook (live floor, host stand, waiter screen) */
export function useCommand(data: ReturnType<typeof useFloorData>) {
  const rows = useCommandRows(data.branch?.id ?? null);
  const items = useOpenItems(data.orders);
  const waiting = useLive("reservations", { where: { ...(data.branch ? { branchId: data.branch.id } : {}), status: "waiting" }, orderBy: [{ field: "createdAt" }] }).data as Reservation[];
  const command = useMemo(
    () => deriveCommand({ view: data.view, tables: data.tables, zones: data.zones, checks: data.checks, orders: data.orders, items, reservations: data.reservations, waiting, members: data.members, rows, now: data.now }),
    [data.view, data.tables, data.zones, data.checks, data.orders, items, data.reservations, waiting, data.members, rows, data.now],
  );
  return { ...command, rows, items, waiting };
}

/** does the table match a filter chip? */
export function matchesFilter(f: "all" | "mine" | "attention", tv: TableView, intel: TableIntel | undefined, me: string | null) {
  if (f === "all") return true;
  if (f === "mine") return !!me && (intel?.assignedWaiterId === me || tv.waiter?.id === me);
  return !!intel?.attention.some((a) => a !== "allergy");
}
