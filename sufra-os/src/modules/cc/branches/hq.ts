/**
 * 5. برج المراقبة (HQ control tower): the live multi-branch board, alerts, branch comparison and league tables, the
 * branch health score, and policy push to all branches with acknowledgements. Pure.
 */
import type { Localized } from "@/data/types";
import type { BranchDayStat, BranchLive, BranchesSettings, HealthScore, HqAlert, PolicyPush, RuleKey, RuleLayer } from "@/data/branchTypes";
import type { Units } from "@/lib/money";
import { addDays } from "./geo";

export interface Totals {
  sales: Units;
  covers: number;
  orders: number;
  openTables: number;
  tables: number;
  kitchenLate: number;
  staffOnShift: number;
  staffPlanned: number;
  cash: Units;
  waiting: number;
  avgCheck: Units;
  occupancyBp: number;
}
export function totals(live: BranchLive[]): Totals {
  const sum = <K extends keyof BranchLive>(k: K) => live.reduce((s, x) => s + (x[k] as number), 0);
  const sales = sum("sales");
  const covers = sum("covers");
  const tables = sum("tables");
  return {
    sales, covers, orders: sum("orders"), openTables: sum("openTables"), tables, kitchenLate: sum("kitchenLate"), staffOnShift: sum("staffOnShift"), staffPlanned: sum("staffPlanned"),
    cash: sum("cash"), waiting: sum("waiting"), avgCheck: covers ? Math.round(sales / covers) : 0, occupancyBp: tables ? Math.round((sum("openTables") * 10_000) / tables) : 0,
  };
}

/** live alerts of every branch, worst first. `cashLimit` per branch comes from its rules (cash.drawerMax × tills). */
export function alerts(live: BranchLive[], s: BranchesSettings, cashLimit: (branchId: string) => Units, names: (id: string) => string): HqAlert[] {
  const out: HqAlert[] = [];
  const add = (b: BranchLive, kind: HqAlert["kind"], severity: HqAlert["severity"], ar: string, en: string, value: number, threshold: number) =>
    out.push({ id: `${b.branchId}:${kind}`, branchId: b.branchId, kind, severity, message: { ar: `${names(b.branchId)}: ${ar}`, en: `${names(b.branchId)}: ${en}` }, value, threshold });
  for (const b of live) {
    if (b.kitchenLate > 0) add(b, "kitchen", b.kitchenLate >= 3 ? "danger" : "warn", `${b.kitchenLate} طلب متأخر في المطبخ`, `${b.kitchenLate} late kitchen tickets`, b.kitchenLate, 0);
    if (b.avgTicketMin > s.hq.kitchenLateMin) add(b, "kitchen", "warn", `متوسط التحضير ${b.avgTicketMin} دقيقة`, `Avg ticket ${b.avgTicketMin} min`, b.avgTicketMin, s.hq.kitchenLateMin);
    const limit = cashLimit(b.branchId);
    if (limit > 0 && b.cash * 10_000 >= limit * s.hq.cashAlertBp) add(b, "cash", b.cash > limit ? "danger" : "warn", "النقدية قربت من الحد: رحّل للخزينة", "Cash near the limit: drop to safe", b.cash, limit);
    const gap = b.staffPlanned - b.staffOnShift;
    if (gap >= s.hq.staffGapAlert) add(b, "staff", gap >= s.hq.staffGapAlert * 2 ? "danger" : "warn", `ناقص ${gap} موظف عن الجدول`, `${gap} staff short of the roster`, gap, s.hq.staffGapAlert);
    if (b.sales > 0 && b.voids * 10_000 > b.sales * s.hq.voidAlertBp) add(b, "voids", "warn", "إلغاءات عالية النهارده", "High voids today", b.voids, Math.round((b.sales * s.hq.voidAlertBp) / 10_000));
    if (b.sales > 0 && b.discounts * 10_000 > b.sales * s.hq.discountAlertBp) add(b, "discounts", "warn", "خصومات عالية النهارده", "High discounts today", b.discounts, Math.round((b.sales * s.hq.discountAlertBp) / 10_000));
    if (b.waiting >= s.hq.waitingAlert) add(b, "waiting", "info", `${b.waiting} في قائمة الانتظار`, `${b.waiting} waiting`, b.waiting, s.hq.waitingAlert);
  }
  const rank = { danger: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/* ───────────── comparison & league ───────────── */

export interface PeriodStat {
  branchId: string;
  sales: Units;
  covers: number;
  orders: number;
  avgCheck: Units;
  labourBp: number;
  foodBp: number;
  voidBp: number;
  discountBp: number;
  avgTurnMin: number;
  complaints: number;
  rating: number;
  days: number;
}
export function periodStats(stats: BranchDayStat[], branchId: string, from: string, to: string): PeriodStat {
  const rows = stats.filter((x) => x.branchId === branchId && x.date >= from && x.date <= to);
  const sum = <K extends keyof BranchDayStat>(k: K) => rows.reduce((s, x) => s + (x[k] as number), 0);
  const sales = sum("sales");
  const bp = (v: number) => (sales ? Math.round((v * 10_000) / sales) : 0);
  const covers = sum("covers");
  return {
    branchId, sales, covers, orders: sum("orders"), avgCheck: covers ? Math.round(sales / covers) : 0, labourBp: bp(sum("labourCost")), foodBp: bp(sum("foodCost")),
    voidBp: bp(sum("voids")), discountBp: bp(sum("discounts")), avgTurnMin: rows.length ? Math.round(sum("avgTurnMin") / rows.length) : 0, complaints: sum("complaints"),
    rating: rows.length ? Math.round(sum("rating") / rows.length) : 0, days: rows.length,
  };
}
export interface Comparison {
  branchId: string;
  now: PeriodStat;
  before: PeriodStat;
  /** change in bp of the previous period (null when it had nothing) */
  salesDeltaBp: number | null;
  coversDeltaBp: number | null;
}
/** the last `days` days against the `days` before them */
export function compare(stats: BranchDayStat[], branchIds: string[], today: string, days: number): Comparison[] {
  const to = addDays(today, -1);
  const from = addDays(to, -(days - 1));
  const pTo = addDays(from, -1);
  const pFrom = addDays(pTo, -(days - 1));
  const delta = (a: number, b: number) => (b ? Math.round(((a - b) * 10_000) / b) : null);
  return branchIds.map((id) => {
    const now = periodStats(stats, id, from, to);
    const before = periodStats(stats, id, pFrom, pTo);
    return { branchId: id, now, before, salesDeltaBp: delta(now.sales, before.sales), coversDeltaBp: delta(now.covers, before.covers) };
  });
}

export type LeagueMetric = BranchesSettings["hq"]["leagueMetric"];
export const LEAGUE_METRICS: { id: LeagueMetric; label: Localized; lowerIsBetter?: boolean }[] = [
  { id: "sales", label: { ar: "المبيعات", en: "Sales" } },
  { id: "covers", label: { ar: "عدد الضيوف", en: "Covers" } },
  { id: "avgCheck", label: { ar: "متوسط الفاتورة للفرد", en: "Avg check" } },
  { id: "health", label: { ar: "صحة الفرع", en: "Health" } },
  { id: "labourBp", label: { ar: "تكلفة العمالة ٪", en: "Labour %" }, lowerIsBetter: true },
];
export function league<T extends { branchId: string }>(rows: T[], value: (r: T) => number, lowerIsBetter = false): (T & { rank: number; value: number })[] {
  const sorted = rows.map((r) => ({ ...r, value: value(r) })).sort((a, b) => (lowerIsBetter ? a.value - b.value : b.value - a.value));
  let rank = 0;
  let last: number | null = null;
  return sorted.map((r, i) => {
    if (r.value !== last) rank = i + 1;
    last = r.value;
    return { ...r, rank };
  });
}

/* ───────────── health ───────────── */

const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
/**
 * Branch health 0–100 from five parts (weights in settings):
 *   sales      — this period vs the one before (−20% → 0, +20% → 100)
 *   service    — average turn time vs target and complaints per 100 covers
 *   cost       — labour + food cost (55% prime cost → 100, 75% → 0)
 *   quality    — guest rating (3.0★ → 0, 5.0★ → 100)
 *   compliance — open alerts, ignored rule overrides, unacknowledged policies
 */
export function healthScore(c: Comparison, s: BranchesSettings, turnTargetMin: number, compliance: { alerts: number; unacked: number; ignored: number }): HealthScore {
  const sales = c.salesDeltaBp === null ? 60 : clamp(50 + c.salesDeltaBp / 40);
  const complaintsPer100 = c.now.covers ? (c.now.complaints * 100) / c.now.covers : 0;
  const turnPenalty = c.now.avgTurnMin > turnTargetMin ? (c.now.avgTurnMin - turnTargetMin) * 2 : 0;
  const service = clamp(100 - turnPenalty - complaintsPer100 * 20);
  const prime = (c.now.labourBp + c.now.foodBp) / 100;
  const cost = c.now.sales ? clamp(100 - (prime - 55) * 5) : 50;
  const quality = c.now.rating ? clamp(((c.now.rating - 30) * 100) / 20) : 60;
  const compliancePart = clamp(100 - compliance.alerts * 10 - compliance.unacked * 15 - compliance.ignored * 5);
  const w = s.hq.healthWeights;
  const total = w.sales + w.service + w.cost + w.quality + w.compliance || 1;
  const score = clamp((sales * w.sales + service * w.service + cost * w.cost + quality * w.quality + compliancePart * w.compliance) / total);
  return { branchId: c.branchId, score, grade: score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : "D", parts: { sales, service, cost, quality, compliance: compliancePart } };
}

/* ───────────── policy push ───────────── */

/**
 * Push a policy: the values go onto every target branch's rule layer; with `lock` they go on the org layer and are
 * locked there, so no branch can change them (and branch overrides of those keys are dropped).
 */
export function applyPolicy(p: PolicyPush, layers: RuleLayer[], orgId: string, allBranchIds: string[]): RuleLayer[] {
  const targets = p.branchIds.length ? p.branchIds : allBranchIds;
  const keys = Object.keys(p.values) as RuleKey[];
  const blank = (scope: RuleLayer["scope"], scopeId: string): RuleLayer => ({ scope, scopeId, values: {}, locked: [], effectiveFrom: null, note: "" });
  let out = [...layers];
  if (p.lock) {
    const org = out.find((l) => l.scope === "org" && l.scopeId === orgId && !l.effectiveFrom) ?? blank("org", orgId);
    const next = { ...org, values: { ...org.values, ...p.values }, locked: [...new Set([...org.locked, ...keys])] };
    out = out.filter((l) => l !== org).map((l) => (l.scope === "branch" && targets.includes(l.scopeId) ? { ...l, values: Object.fromEntries(Object.entries(l.values).filter(([k]) => !keys.includes(k as RuleKey))) } : l));
    return [next, ...out];
  }
  for (const id of targets) {
    const cur = out.find((l) => l.scope === "branch" && l.scopeId === id && !l.effectiveFrom) ?? blank("branch", id);
    out = [...out.filter((l) => l !== cur), { ...cur, values: { ...cur.values, ...p.values } }];
  }
  return out;
}
/** which target branches have not acknowledged, and whether the deadline passed */
export function ackStatus(p: PolicyPush, allBranchIds: string[], s: BranchesSettings, now: number) {
  const targets = p.branchIds.length ? p.branchIds : allBranchIds;
  const missing = targets.filter((id) => !p.acks[id]);
  const overdue = !!p.pushedAt && s.rules.pushRequiresAck && missing.length > 0 && now - Date.parse(p.pushedAt) > s.rules.ackDeadlineHours * 3600_000;
  return { targets: targets.length, acked: targets.length - missing.length, missing, overdue };
}
