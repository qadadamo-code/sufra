/**
 * المخازن والتخزين — units and conversions, par levels, batches & expiry (FEFO), stock counts (full / cycle / blind),
 * adjustments with reasons, waste, transfers, receiving against a PO (the Market GRN hook), valuation (FIFO or
 * weighted average as a setting) and storage conditions with the temperature log.
 * Unit costs are piastres per base unit (may be fractional); values are rounded to whole piastres.
 */
import type { Batch, CountLine, CountMode, PoLine, PurchaseOrder, StockCount, StockMove, StorageCondition, StoreItem, TempReading, Transfer } from "@/data/backOfficeTypes";
import { daysBetween, roundPt } from "./money";

export class StockError extends Error {}

// ───────────────────────────── units ─────────────────────────────
export function toBase(item: Pick<StoreItem, "baseUnit" | "units">, qty: number, unit: string): number {
  if (unit === item.baseUnit) return qty;
  const u = item.units.find((x) => x.unit === unit);
  if (!u) throw new StockError(`unknown unit ${unit}`);
  return qty * u.toBase;
}
export const fromBase = (item: Pick<StoreItem, "baseUnit" | "units">, qty: number, unit: string) => qty / toBase(item, 1, unit);
/** the biggest unit that gives a whole-ish number, for display: 2500 g → 2.5 kg */
export function bestUnit(item: Pick<StoreItem, "baseUnit" | "units">, qty: number): { qty: number; unit: string } {
  const sorted = [...item.units].sort((a, b) => b.toBase - a.toBase);
  for (const u of sorted) if (Math.abs(qty) >= u.toBase) return { qty: Math.round((qty / u.toBase) * 1000) / 1000, unit: u.unit };
  return { qty, unit: item.baseUnit };
}

// ───────────────────────────── batches & FEFO ─────────────────────────────
export type ExpiryState = "expired" | "near" | "ok" | "none";
export function expiryState(b: Pick<Batch, "expiresAt">, today: string, nearDays: number): ExpiryState {
  if (!b.expiresAt) return "none";
  const d = daysBetween(today, b.expiresAt.slice(0, 10));
  return d < 0 ? "expired" : d <= nearDays ? "near" : "ok";
}

/** FEFO order: first expiry first; no-expiry batches last; ties by received date (FIFO) */
export const fefoSort = (bs: readonly Batch[]) => [...bs].sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999") || a.receivedAt.localeCompare(b.receivedAt));

/**
 * قائمة السحب: take `qty` of an item from a warehouse, first-expiry-first, skipping expired batches (they go to waste).
 * Returns the picks and any shortfall.
 */
export function fefoPick(batches: readonly Batch[], itemId: string, warehouseId: string, qty: number, today: string): { picks: { batchId: string; qty: number; unitCost: number }[]; short: number } {
  let left = qty;
  const picks: { batchId: string; qty: number; unitCost: number }[] = [];
  for (const b of fefoSort(batches.filter((x) => x.itemId === itemId && x.warehouseId === warehouseId && x.qty > 0))) {
    if (left <= 0) break;
    if (expiryState(b, today, 0) === "expired") continue;
    const take = Math.min(b.qty, left);
    picks.push({ batchId: b.id, qty: take, unitCost: b.unitCost });
    left -= take;
  }
  return { picks, short: Math.max(0, left) };
}

export function applyPicks(batches: readonly Batch[], picks: readonly { batchId: string; qty: number }[]): Batch[] {
  return batches.map((b) => {
    const p = picks.filter((x) => x.batchId === b.id).reduce((a, x) => a + x.qty, 0);
    if (p > b.qty) throw new StockError(`over-pick on ${b.id}`);
    return p ? { ...b, qty: b.qty - p } : b;
  });
}

// ───────────────────────────── valuation ─────────────────────────────
export type Valuation = "fifo" | "wac";
export interface ValuationResult { onHand: number; value: number; unitCost: number; cogs: number }

/**
 * Run a list of moves (receipts add layers; issues/waste/transfer-out consume) and return what is left and the cost of
 * what went out. FIFO consumes the oldest layers; WAC keeps one moving average. Issues beyond stock go negative at the
 * last known cost (and are flagged by the caller).
 */
export function value(moves: readonly StockMove[], method: Valuation): ValuationResult {
  const sorted = [...moves].sort((a, b) => a.at.localeCompare(b.at));
  if (method === "wac") {
    let qty = 0, val = 0, cogs = 0, avg = 0;
    for (const m of sorted) {
      if (m.qty > 0) {
        qty += m.qty; val += m.qty * m.unitCost;
        avg = qty > 0 ? val / qty : m.unitCost;
      } else {
        const out = -m.qty;
        cogs += out * avg;
        qty -= out; val = qty * avg;
      }
    }
    return { onHand: qty, value: roundPt(val), unitCost: avg, cogs: roundPt(cogs) };
  }
  const layers: { qty: number; cost: number }[] = [];
  let cogs = 0, last = 0;
  for (const m of sorted) {
    if (m.qty > 0) { layers.push({ qty: m.qty, cost: m.unitCost }); last = m.unitCost; continue; }
    let out = -m.qty;
    while (out > 0 && layers.length) {
      const l = layers[0];
      const t = Math.min(l.qty, out);
      cogs += t * l.cost; l.qty -= t; out -= t;
      if (l.qty === 0) layers.shift();
    }
    if (out > 0) { cogs += out * last; layers.unshift({ qty: -out, cost: last }); }
  }
  const qty = layers.reduce((a, l) => a + l.qty, 0);
  const val = layers.reduce((a, l) => a + l.qty * l.cost, 0);
  return { onHand: qty, value: roundPt(val), unitCost: qty ? val / qty : last, cogs: roundPt(cogs) };
}

/** كارت الصنف: running balance of one item in one warehouse */
export function stockCard(moves: readonly StockMove[], itemId: string, warehouseId: string) {
  let bal = 0;
  return [...moves].filter((m) => m.itemId === itemId && m.warehouseId === warehouseId).sort((a, b) => a.at.localeCompare(b.at)).map((m) => ({ ...m, balance: (bal += m.qty) }));
}

export const onHand = (moves: readonly StockMove[], itemId: string, warehouseId: string) => moves.filter((m) => m.itemId === itemId && m.warehouseId === warehouseId).reduce((a, m) => a + m.qty, 0);

// ───────────────────────────── par & reorder ─────────────────────────────
export function reorderNeed(item: Pick<StoreItem, "par" | "reorderPoint">, warehouseId: string, qty: number): { state: "out" | "below_rop" | "below_par" | "ok" | "over"; orderQty: number } {
  const par = item.par[warehouseId] ?? 0;
  const rop = item.reorderPoint?.[warehouseId] ?? par * 0.4;
  if (qty <= 0) return { state: "out", orderQty: par - qty };
  if (qty <= rop) return { state: "below_rop", orderQty: par - qty };
  if (qty < par) return { state: "below_par", orderQty: 0 };
  return { state: qty > par * 1.5 ? "over" : "ok", orderQty: 0 };
}

// ───────────────────────────── counts ─────────────────────────────
export interface VarianceLine extends CountLine { diff: number; value: number; pct: number; flagged: boolean }

/** The count sheet a counter sees: blind mode hides the expected quantity. */
export const countSheet = (c: StockCount) => c.lines.map((l) => ({ itemId: l.itemId, counted: l.counted, expected: c.mode === "blind" && c.state !== "approved" && c.state !== "posted" ? null : l.expected }));

export function variances(c: StockCount, o: { pctAbove: number; valueAbove: number }): VarianceLine[] {
  return c.lines.map((l) => {
    const counted = l.counted ?? l.expected;
    const diff = counted - l.expected;
    const v = roundPt(diff * l.unitCost);
    const p = l.expected ? (diff / l.expected) * 100 : counted ? 100 : 0;
    return { ...l, diff, value: v, pct: p, flagged: Math.abs(p) > o.pctAbove || Math.abs(v) > o.valueAbove };
  });
}
export const countValue = (vs: readonly VarianceLine[]) => vs.reduce((a, v) => a + v.value, 0);

/** count state machine */
const COUNT_NEXT: Record<StockCount["state"], StockCount["state"][]> = { draft: ["counting"], counting: ["submitted"], submitted: ["approved", "counting"], approved: ["posted"], posted: [] };
export function countTo(c: StockCount, to: StockCount["state"]): StockCount {
  if (!COUNT_NEXT[c.state].includes(to)) throw new StockError(`count ${c.state} → ${to}`);
  if (to === "submitted" && c.lines.some((l) => l.counted === null)) throw new StockError("every line must be counted");
  return { ...c, state: to };
}

/**
 * جرد دوري (cycle): ABC by consumption value — A items every week, B every 2 weeks, C monthly. Returns the items due
 * today, at most `max`, A first.
 */
export function cycleDue(items: readonly { itemId: string; annualValue: number; lastCounted: string | null }[], today: string, max: number): string[] {
  const sorted = [...items].sort((a, b) => b.annualValue - a.annualValue);
  const total = sorted.reduce((a, x) => a + x.annualValue, 0) || 1;
  let cum = 0;
  const due: { id: string; cls: number; age: number }[] = [];
  for (const x of sorted) {
    // the class is decided by the share reached before this item: the top item is always A
    const share = cum / total;
    cum += x.annualValue;
    const cls = share < 0.8 ? 0 : share < 0.95 ? 1 : 2;
    const every = [7, 14, 30][cls];
    const age = x.lastCounted ? daysBetween(x.lastCounted, today) : Infinity;
    if (age >= every) due.push({ id: x.itemId, cls, age });
  }
  return due.sort((a, b) => a.cls - b.cls || b.age - a.age).slice(0, max).map((d) => d.id);
}

export function countFrom(mode: CountMode, id: string, warehouseId: string, at: string, lines: { itemId: string; expected: number; unitCost: number }[]): StockCount {
  return { id, warehouseId, mode, state: "draft", at, lines: lines.map((l) => ({ ...l, counted: null })) };
}

// ───────────────────────────── adjustments ─────────────────────────────
export const ADJUST_REASONS = ["count", "damage", "expired", "theft", "found", "data_fix", "sample", "staff_meal"] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];
export function adjustment(x: { itemId: string; warehouseId: string; qty: number; unitCost: number; reason: string; at: string; id: string }, o: { approvalAbove: number; approvedBy?: string }): StockMove {
  if (!(ADJUST_REASONS as readonly string[]).includes(x.reason)) throw new StockError("reason required");
  if (x.qty === 0) throw new StockError("zero adjustment");
  if (Math.abs(x.qty * x.unitCost) > o.approvalAbove && !o.approvedBy) throw new StockError("needs approval");
  return { id: x.id, itemId: x.itemId, warehouseId: x.warehouseId, kind: "adjust", qty: x.qty, unitCost: x.unitCost, at: x.at, reason: x.reason };
}

// ───────────────────────────── receiving against PO ─────────────────────────────
export interface ReceiveLine { itemId: string; qty: number; unitPrice: number }
export interface ReceiveCheck { itemId: string; ordered: number; received: number; status: "ok" | "short" | "over" | "not_ordered"; priceStatus: "ok" | "up" | "down"; priceDiffPct: number; blocked: boolean }

/**
 * Three-way check of a delivery (GRN) against its PO: quantity within `qtyTolerancePct`, price within
 * `priceTolerancePct`. Over-delivery beyond tolerance and price rises beyond tolerance block the receipt until a
 * manager accepts. Market's GRN (marketGrnId) calls this same check.
 */
export function receiveAgainstPo(po: PurchaseOrder, got: readonly ReceiveLine[], o: { qtyTolerancePct: number; priceTolerancePct: number; alreadyReceived?: Record<string, number> }): { lines: ReceiveCheck[]; poState: PurchaseOrder["state"]; blocked: boolean } {
  const lines: ReceiveCheck[] = [];
  const ordered = new Map<string, PoLine>(po.lines.map((l) => [l.itemId, l]));
  for (const g of got) {
    const l = ordered.get(g.itemId);
    if (!l) { lines.push({ itemId: g.itemId, ordered: 0, received: g.qty, status: "not_ordered", priceStatus: "ok", priceDiffPct: 0, blocked: true }); continue; }
    const prior = o.alreadyReceived?.[g.itemId] ?? 0;
    const total = prior + g.qty;
    const qd = ((total - l.qty) / l.qty) * 100;
    const status = Math.abs(qd) <= o.qtyTolerancePct ? "ok" : qd < 0 ? "short" : "over";
    const pd = ((g.unitPrice - l.unitPrice) / l.unitPrice) * 100;
    const priceStatus = Math.abs(pd) <= o.priceTolerancePct ? "ok" : pd > 0 ? "up" : "down";
    lines.push({ itemId: g.itemId, ordered: l.qty, received: total, status, priceStatus, priceDiffPct: pd, blocked: status === "over" || priceStatus === "up" });
  }
  for (const l of po.lines) if (!got.some((g) => g.itemId === l.itemId)) {
    const prior = o.alreadyReceived?.[l.itemId] ?? 0;
    lines.push({ itemId: l.itemId, ordered: l.qty, received: prior, status: prior >= l.qty * (1 - o.qtyTolerancePct / 100) ? "ok" : "short", priceStatus: "ok", priceDiffPct: 0, blocked: false });
  }
  const blocked = lines.some((l) => l.blocked);
  const allIn = lines.every((l) => l.status === "ok" || l.status === "over" || l.status === "not_ordered");
  return { lines, poState: blocked ? po.state : allIn ? "received" : "partial", blocked };
}

// ───────────────────────────── transfers ─────────────────────────────
export function receiveTransfer(t: Transfer, received: Record<string, number>): Transfer {
  if (t.state !== "dispatched") throw new StockError("transfer is not on the way");
  const lines = t.lines.map((l) => ({ ...l, received: received[l.itemId] ?? 0 }));
  return { ...t, lines, state: lines.some((l) => l.received !== l.sent) ? "disputed" : "received" };
}
export const transferDiscrepancy = (t: Transfer) => t.lines.filter((l) => l.received !== null && l.received !== l.sent).map((l) => ({ itemId: l.itemId, diff: (l.received ?? 0) - l.sent }));

// ───────────────────────────── storage conditions & temperature ─────────────────────────────
export const TEMP_RANGE: Record<StorageCondition, { min: number; max: number }> = {
  chilled: { min: 0, max: 5 }, frozen: { min: -30, max: -18 }, dry: { min: 10, max: 25 }, ambient: { min: 5, max: 30 },
};

export interface Excursion { warehouseId: string; zone: StorageCondition; from: string; to: string; readings: number; worst: number; minutes: number; critical: boolean }

/**
 * Temperature excursions: consecutive out-of-range readings in a zone. An excursion that lasts longer than
 * `criticalMinutes` (default 120: the food-safety two-hour rule) is critical and its batches should be checked.
 */
export function excursions(readings: readonly TempReading[], ranges = TEMP_RANGE, criticalMinutes = 120): Excursion[] {
  const out: Excursion[] = [];
  const groups = new Map<string, TempReading[]>();
  for (const r of readings) {
    const k = `${r.warehouseId}|${r.zone}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const rs of groups.values()) {
    let cur: TempReading[] = [];
    const flush = () => {
      if (!cur.length) return;
      const rg = ranges[cur[0].zone];
      const worst = cur.reduce((w, r) => (Math.abs(r.celsius - (r.celsius > rg.max ? rg.max : rg.min)) > Math.abs(w - (w > rg.max ? rg.max : rg.min)) ? r.celsius : w), cur[0].celsius);
      const minutes = (Date.parse(cur[cur.length - 1].at) - Date.parse(cur[0].at)) / 60000;
      out.push({ warehouseId: cur[0].warehouseId, zone: cur[0].zone, from: cur[0].at, to: cur[cur.length - 1].at, readings: cur.length, worst, minutes, critical: minutes >= criticalMinutes });
      cur = [];
    };
    for (const r of [...rs].sort((a, b) => a.at.localeCompare(b.at))) {
      const rg = ranges[r.zone];
      if (r.celsius < rg.min || r.celsius > rg.max) cur.push(r);
      else flush();
    }
    flush();
  }
  return out;
}

/** readings are due every `everyHours` per zone; return the zones whose last reading is older than that */
export function missingReadings(readings: readonly TempReading[], zones: readonly { warehouseId: string; zone: StorageCondition }[], now: string, everyHours: number) {
  return zones.filter((z) => {
    const last = readings.filter((r) => r.warehouseId === z.warehouseId && r.zone === z.zone).map((r) => r.at).sort().pop();
    return !last || (Date.parse(now) - Date.parse(last)) / 3_600_000 > everyHours;
  });
}

/** an item stored in the wrong condition (e.g. a chilled item in a dry store) */
export const wrongStorage = (item: Pick<StoreItem, "storage">, zones: readonly StorageCondition[]) => !zones.includes(item.storage);
