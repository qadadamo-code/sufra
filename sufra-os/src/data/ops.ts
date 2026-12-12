/**
 * Shared domain operations on top of the Repo. Modules add their own (POS: payments, splits…),
 * but anything two modules need lives here so the rules stay in one place.
 */
import { taxFor } from "./channels";
import { nowIso, startOfDay } from "@/lib/time";
import type { Db } from "./hooks";
import { priceItems, type CheckTotals } from "./pricing";
import { listSoon } from "./quick";
import type { Check, Order, OrderItemStatus, OrderMode, OrderSource, ServiceCall, TableStatus } from "./types";

export async function ackServiceCall(db: Db, call: Pick<ServiceCall, "id">) {
  return db.update("serviceCalls", call.id, { status: "ack", ackBy: db.actorId, ackAt: nowIso() });
}
export async function resolveServiceCall(db: Db, call: Pick<ServiceCall, "id">) {
  return db.update("serviceCalls", call.id, { status: "done", doneAt: nowIso(), ...(db.actorId ? { ackBy: db.actorId } : {}) });
}

export async function setTableStatus(db: Db, tableId: string, status: TableStatus) {
  return db.update("tables", tableId, { status, statusSince: nowIso() });
}

const ITEM_TIMESTAMP: Partial<Record<OrderItemStatus, "firedAt" | "readyAt" | "servedAt">> = { sent: "firedAt", ready: "readyAt", served: "servedAt" };

export async function setItemStatus(db: Db, itemId: string, status: OrderItemStatus) {
  const ts = ITEM_TIMESTAMP[status];
  return db.update("orderItems", itemId, { status, ...(ts ? { [ts]: nowIso() } : {}) });
}

/**
 * Recompute and store a check's totals from its live items (via @finance/tax).
 * Faster cashier: the reads go out together (settings and the VAT-exempt list from a short cache),
 * and one check is recomputed once at a time: taps that come while one runs share a single run after it, which reads
 * every line saved so far, so the last total written is always the full one.
 */
const recomputing = new Map<string, { running: Promise<CheckTotals | null>; next: Promise<CheckTotals | null> | null }>();
export function recomputeCheck(db: Db, checkId: string): Promise<CheckTotals | null> {
  const cur = recomputing.get(checkId);
  if (cur) {
    if (!cur.next) {
      cur.next = cur.running.catch(() => null).then(() => {
        const p = recomputeNow(db, checkId);
        recomputing.set(checkId, { running: p, next: null });
        p.finally(() => recomputing.get(checkId)?.running === p && !recomputing.get(checkId)?.next && recomputing.delete(checkId)).catch(() => undefined);
        return p;
      });
    }
    return cur.next;
  }
  const p = recomputeNow(db, checkId);
  recomputing.set(checkId, { running: p, next: null });
  p.finally(() => recomputing.get(checkId)?.running === p && !recomputing.get(checkId)?.next && recomputing.delete(checkId)).catch(() => undefined);
  return p;
}
async function recomputeNow(db: Db, checkId: string): Promise<CheckTotals | null> {
  const [[check], [settings], orders, exempt] = await Promise.all([
    db.list("checks", { where: { id: checkId } }),
    listSoon(db, "settings"),
    db.list("orders", { where: { checkId } }),
    listSoon(db, "menuItems", { where: { vatExempt: true } }),
  ]);
  if (!check || !settings) return null;
  const items = orders.length ? await db.list("orderItems", { where: { orderId: orders.map((o) => o.id) } }) : [];
  const vatExempt = new Set(exempt.map((m) => m.id));
  const { totals } = priceItems(items, { mode: orders[0]?.mode ?? "dine_in", tax: taxFor(settings, orders[0]), discount: check.discount, deliveryFee: orders[0]?.deliveryFee, vatExemptItemIds: vatExempt });
  await db.update("checks", checkId, { subtotal: totals.subtotal, discountTotal: totals.discountTotal, service: totals.service, vat: totals.vat, total: totals.total });
  return totals;
}

/** Next daily order number for a branch. (Supabase: the `next_order_number` SQL function is authoritative.) */
/**
 * رقم الطلب: the day's highest + 1. : two bills opened at once (or one whose save was still on the way)
 * took the same number, so this device reserves each number it gives out and the calls run one at a time.
 */
const reserved = new Map<string, number>();
let numbering: Promise<unknown> = Promise.resolve();
export function nextOrderNumber(db: Db, branchId: string): Promise<number> {
  const run = numbering.catch(() => undefined).then(async () => {
    const from = startOfDay().toISOString();
    const key = `${branchId}|${from}`;
    const today = await db.list("orders", { where: { branchId }, gte: { openedAt: from } });
    const n = Math.max(today.reduce((m, o) => Math.max(m, o.number), 0), reserved.get(key) ?? 0) + 1;
    reserved.set(key, n);
    return n;
  });
  numbering = run;
  return run;
}

/** a bill deleted before the kitchen gives its number back when it was the last one this device gave out */
export function releaseOrderNumber(branchId: string, number: number) {
  const key = `${branchId}|${startOfDay().toISOString()}`;
  if (reserved.get(key) === number) reserved.set(key, number - 1);
}

export const ACTIVE_ORDER: Order["status"][] = ["open", "sent", "ready", "served"];

/**
 * The order new lines go into for a check: its most recent still-active order (e.g. the empty dine-in order the floor
 * creates when seating, carrying the waiter), or a new one when there is none. POS and the waiter app both use this,
 * so a table never ends up with a second order just because someone else added the next round.
 */
export async function activeOrderFor(
  db: Db,
  check: Pick<Check, "id" | "branchId" | "tableIds" | "guests" | "customerId">,
  init: { source: OrderSource; mode?: OrderMode; tableId?: string | null; status?: Order["status"]; /** an order of this check already known on this screen: a new one keeps its channel, device and delivery */ like?: Order | null } = { source: "pos" },
): Promise<Order> {
  const all = await db.list("orders", { where: { checkId: check.id, status: ACTIVE_ORDER }, orderBy: [{ field: "openedAt", dir: "desc" }] });
  const hit = (init.tableId ? all.find((o) => o.tableIds.includes(init.tableId!)) : null) ?? all[0];
  if (hit) return hit;
  const t = nowIso();
  const mode = init.mode ?? "dine_in";
  return db.insert("orders", {
    branchId: check.branchId, number: await nextOrderNumber(db, check.branchId), mode, source: init.source, status: init.status ?? "open",
    tableIds: mode === "dine_in" ? (init.tableId ? [init.tableId] : check.tableIds) : [], checkId: check.id, customerId: check.customerId, guests: check.guests,
    openedBy: db.actorId, waiterId: init.source === "waiter" ? db.actorId : null, note: "", delivery: null, deliveryStatus: null, driverId: null, deliveryFee: 0,
    openedAt: t, closedAt: null,
    ...(init.like && mode !== "dine_in"
      ? { source: init.like.source, delivery: init.like.delivery ?? null, deliveryStatus: init.like.deliveryStatus ?? null, driverId: init.like.driverId ?? null,
          ...(init.like.channelId ? { channelId: init.like.channelId } : {}), ...(init.like.device ? { device: init.like.device } : {}) }
      : {}),
  });
}
