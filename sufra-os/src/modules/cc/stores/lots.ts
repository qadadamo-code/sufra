/**
 * الصلاحية والدفعات، الفحص عند الاستلام، أماكن التخزين، جدولة الجرد والفروقات، حدود الطلب (pure).
 *
 *  - FEFO: what to take first is the batch that expires first (no date last), never an expired batch unless asked.
 *  - الفحص: a chilled delivery above 5°C or a frozen one above −18°C (−15°C tolerated on the surface) is refused,
 *    and so is anything that expires within the minimum shelf life left or looks bad.
 *  - الفروقات: a counted line whose difference passes the percent or the value threshold raises an alert.
 */
import type { CcDoc } from "@/data/ccDocTypes";
import type { CountLine, StockBatch, StockCount, StockItem, StockLevels } from "@/data/inventoryTypes";
import type { Units } from "@/lib/money";

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/* ───────── expiry & FEFO ───────── */

export type ExpiryState = "expired" | "today" | "soon" | "ok" | "none";
export function expiryState(expiresOn: string | null | undefined, today: string, soonDays = 3): ExpiryState {
  if (!expiresOn) return "none";
  const left = days(today, expiresOn);
  return left < 0 ? "expired" : left === 0 ? "today" : left <= soonDays ? "soon" : "ok";
}
export const daysLeft = (expiresOn: string | null | undefined, today: string) => (expiresOn ? days(today, expiresOn) : null);

export interface Pick { batch: StockBatch; qty: number }
/** first expiry, first out: the batches to take `qty` from, oldest expiry first; `short` is what the batches cannot cover */
export function fefoPick(batches: StockBatch[], qty: number, today: string, opts: { allowExpired?: boolean } = {}): { picks: Pick[]; short: number; skippedExpired: number } {
  const usable = batches.filter((b) => b.remaining > 0);
  const expired = usable.filter((b) => expiryState(b.expiresOn, today) === "expired");
  const pool = (opts.allowExpired ? usable : usable.filter((b) => !expired.includes(b))).sort(
    (a, b) => (a.expiresOn ?? "9999-12-31").localeCompare(b.expiresOn ?? "9999-12-31") || a.receivedAt.localeCompare(b.receivedAt),
  );
  let need = Math.round(qty * 1000) / 1000;
  const picks: Pick[] = [];
  for (const b of pool) {
    if (need <= 0) break;
    const take = Math.min(b.remaining, need);
    picks.push({ batch: b, qty: Math.round(take * 1000) / 1000 });
    need = Math.round((need - take) * 1000) / 1000;
  }
  return { picks, short: Math.max(0, need), skippedExpired: opts.allowExpired ? 0 : expired.reduce((s, b) => s + b.remaining, 0) };
}

export interface LotRow { batch: StockBatch; state: ExpiryState; left: number | null; value: Units }
/** every batch with something left, the closest expiry first, with what it is worth at the item's last cost */
export function lotRows(batches: StockBatch[], items: Map<string, Pick2<StockItem, "lastCost">>, today: string, soonDays = 3): LotRow[] {
  return batches.filter((b) => b.remaining > 0).map((b) => ({ batch: b, state: expiryState(b.expiresOn, today, soonDays), left: daysLeft(b.expiresOn, today), value: Math.round(b.remaining * (items.get(b.itemId)?.lastCost ?? 0)) }))
    .sort((a, b) => (a.batch.expiresOn ?? "9999").localeCompare(b.batch.expiresOn ?? "9999"));
}
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };

/* ───────── receiving with quality check ───────── */

export type QcKind = "ambient" | "chilled" | "frozen";
export const QC_KIND_LABEL: Record<QcKind, string> = { ambient: "جاف / حرارة الغرفة", chilled: "مبرد (≤ 5°)", frozen: "مجمد (≤ −18°)" };
export interface QcRules { chilledMax: number; frozenMax: number; frozenTolerance: number; minShelfDays: number }
export const QC_RULES: QcRules = { chilledMax: 5, frozenMax: -18, frozenTolerance: 3, minShelfDays: 2 };
export interface QcLine {
  itemId: string;
  name: string;
  /** base units received */
  qty: number;
  unit: string;
  lot: string;
  expiresOn: string | null;
  temp: number | null;
  kind: QcKind;
  look: "ok" | "bad";
  accepted: boolean;
  reasons: string[];
}
/** the warehouse type an item is kept in → how it must arrive */
export const qcKindOf = (storeType: string | null | undefined): QcKind => (storeType === "freezer" ? "frozen" : storeType === "cold" ? "chilled" : "ambient");
/** why a line is refused (empty = accepted) */
export function qcCheck(l: Pick2<QcLine, "kind" | "temp" | "expiresOn" | "look" | "qty">, today: string, r: QcRules = QC_RULES): string[] {
  const out: string[] = [];
  if (!(l.qty > 0)) out.push("الكمية صفر");
  if (l.kind === "chilled") {
    if (l.temp == null) out.push("قيس الحرارة");
    else if (l.temp > r.chilledMax) out.push(`الحرارة ${l.temp}° أعلى من ${r.chilledMax}°`);
  }
  if (l.kind === "frozen") {
    if (l.temp == null) out.push("قيس الحرارة");
    else if (l.temp > r.frozenMax + r.frozenTolerance) out.push(`الحرارة ${l.temp}° أعلى من ${r.frozenMax}°`);
  }
  if (l.expiresOn) {
    const left = days(today, l.expiresOn);
    if (left < 0) out.push("منتهي الصلاحية");
    else if (left < r.minShelfDays) out.push(`الصلاحية الباقية ${left} يوم أقل من ${r.minShelfDays}`);
  }
  if (l.look === "bad") out.push("الشكل أو التغليف مش سليم");
  return out;
}
export interface QcData {
  supplierId: string | null;
  supplierName: string;
  locationId: string;
  vehicleTemp: number | null;
  lines: QcLine[];
  inspectorName: string;
  photos: string[];
  note: string;
  /** the batches made from the accepted lines */
  batchIds: string[];
  /** the purchase request it was received against */
  requestId?: string | null;
}
export const qcSummary = (lines: Pick2<QcLine, "accepted">[]) => ({ accepted: lines.filter((l) => l.accepted).length, rejected: lines.filter((l) => !l.accepted).length });

/* ───────── storage bins ───────── */

export interface BinData { locationId: string; zone: string; temp: string; itemIds: string[]; note: string }
/** where an item is kept: the bins that list it */
export const binsOf = (itemId: string, bins: CcDoc[]) => bins.filter((b) => b.kind === "bin" && b.status !== "off" && (b.data as unknown as BinData).itemIds.includes(itemId));
export function binProblem(code: string, locationId: string, bins: CcDoc[], selfId?: string): string {
  if (!/^[A-Za-z0-9؀-ۿ][A-Za-z0-9؀-ۿ\- ]{0,15}$/.test(code.trim())) return "اكتب كود المكان (مثلاً A-01-02)";
  if (!locationId) return "اختر المخزن";
  if (bins.some((b) => b.kind === "bin" && b.id !== selfId && b.code.trim().toUpperCase() === code.trim().toUpperCase() && (b.data as unknown as BinData).locationId === locationId)) return "الكود ده موجود في نفس المخزن";
  return "";
}

/* ───────── stocktake schedule ───────── */

export type PlanEvery = "daily" | "weekly" | "monthly";
export interface CountPlanData {
  locationId: string | null;
  every: PlanEvery;
  /** weekly: 0 = Sunday … 6 = Saturday */
  weekday: number;
  /** monthly: day of the month (1–28) */
  monthDay: number;
  /** all items, one raw category, or the most valuable N */
  scope: "all" | "category" | "top";
  category: string;
  topN: number;
  /** alert when a line differs by more than this percent … */
  thresholdPct: number;
  /** … or by more than this value */
  thresholdValue: Units;
  blind: boolean;
}
/** the last day the plan was due on or before `today` */
export function lastDueDay(p: Pick2<CountPlanData, "every" | "weekday" | "monthDay">, today: string): string {
  if (p.every === "daily") return today;
  const t = new Date(`${today}T00:00:00Z`);
  if (p.every === "weekly") return addDays(today, -((t.getUTCDay() - p.weekday + 7) % 7));
  const md = Math.min(28, Math.max(1, p.monthDay));
  const thisMonth = `${today.slice(0, 7)}-${String(md).padStart(2, "0")}`;
  if (thisMonth <= today) return thisMonth;
  const prev = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, md));
  return prev.toISOString().slice(0, 10);
}
export const nextDueDay = (p: Pick2<CountPlanData, "every" | "weekday" | "monthDay">, today: string): string => {
  const last = lastDueDay(p, today);
  if (p.every === "daily") return today;
  if (p.every === "weekly") return last === today ? today : addDays(last, 7);
  if (last === today) return today;
  const d = new Date(`${last}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())).toISOString().slice(0, 10);
};
export interface PlanState { plan: CcDoc; lastDone: string | null; due: string; next: string; overdue: boolean; doneToday: boolean }
/** each active plan: when it was last counted, when it was due, and whether that count is missing */
export function planStates(plans: CcDoc[], counts: Pick2<StockCount, "locationId" | "status" | "startedAt" | "submittedAt">[], today: string): PlanState[] {
  return plans.filter((p) => p.kind === "count-plan" && p.status === "active").map((plan) => {
    const d = plan.data as unknown as CountPlanData;
    const done = counts.filter((c) => (c.status === "submitted" || c.status === "approved") && (!d.locationId || c.locationId === d.locationId)).map((c) => (c.submittedAt ?? c.startedAt).slice(0, 10)).sort();
    const lastDone = done.length ? done[done.length - 1] : null;
    const due = lastDueDay(d, today);
    return { plan, lastDone, due, next: nextDueDay(d, today), overdue: !lastDone || lastDone < due, doneToday: lastDone === today };
  });
}

export interface VarianceRow { itemId: string; locationId: string; countId: string; at: string; expected: number; counted: number; diff: number; pct: number; value: Units; flagged: boolean }
/** every counted line of the counts, with its difference; flagged when it passes either threshold */
export function countVariances(counts: StockCount[], o: { thresholdPct: number; thresholdValue: Units }): VarianceRow[] {
  const out: VarianceRow[] = [];
  for (const c of counts) {
    if (c.status !== "submitted" && c.status !== "approved") continue;
    for (const l of c.lines as CountLine[]) {
      if (l.counted == null) continue;
      const diff = Math.round((l.counted - l.expected) * 1000) / 1000;
      const pct = l.expected ? Math.round((diff / l.expected) * 1000) / 10 : diff ? 100 : 0;
      const value = Math.round(diff * l.unitCost);
      out.push({ itemId: l.itemId, locationId: l.locationId, countId: c.id, at: c.submittedAt ?? c.startedAt, expected: l.expected, counted: l.counted, diff, pct, value, flagged: !!diff && (Math.abs(pct) > o.thresholdPct || Math.abs(value) > o.thresholdValue) });
    }
  }
  return out.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

/* ───────── par levels & reorder ───────── */

export interface ReorderRow { item: StockItem; onHand: number; levels: StockLevels; suggest: number; state: "out" | "low" | "ok" | "over" }
/** the item's levels for a branch: its own, else the defaults */
export const levelsFor = (item: Pick2<StockItem, "levels" | "branchLevels">, branchId: string | null) => (branchId && item.branchLevels?.[branchId]) || item.levels;
/** under the reorder point → order up to par (never past max); over max is flagged too */
export function reorderRows(items: StockItem[], onHand: (itemId: string) => number, branchId: string | null): ReorderRow[] {
  return items.filter((i) => i.active).map((item) => {
    const levels = levelsFor(item, branchId) ?? { min: 0, par: 0, max: 0 };
    const q = onHand(item.id);
    const state: ReorderRow["state"] = q <= 0 && levels.min > 0 ? "out" : q <= levels.min && levels.min > 0 ? "low" : levels.max > 0 && q > levels.max ? "over" : "ok";
    const target = levels.par || levels.max || levels.min;
    const suggest = state === "out" || state === "low" ? Math.max(0, Math.min(levels.max || Infinity, target) - q) : 0;
    return { item, onHand: q, levels, suggest: Math.round(suggest * 1000) / 1000, state };
  }).filter((r) => r.levels.min > 0 || r.levels.par > 0 || r.levels.max > 0)
    .sort((a, b) => ["out", "low", "over", "ok"].indexOf(a.state) - ["out", "low", "over", "ok"].indexOf(b.state));
}
