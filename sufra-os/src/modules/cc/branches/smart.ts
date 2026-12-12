/**
 * الطبقة الذكية: branch anomaly detection, covers forecast, staffing suggestions from the forecast. Pure.
 * (Transfer suggestions live in ./sourcing.ts `transferIdeas`, auto-seat in ../hallmgr/hall.ts `seatSuggestions`.)
 */
import type { Localized } from "@/data/types";
import type { BranchDayStat, BranchRole, HqAlert } from "@/data/branchTypes";
import { addDays, weekdayOf } from "./geo";

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

export type AnomalyMetric = "sales" | "covers" | "voids" | "discounts" | "complaints" | "avgTurnMin" | "labourCost";
const METRIC_LABEL: Record<AnomalyMetric, Localized> = {
  sales: { ar: "المبيعات", en: "Sales" },
  covers: { ar: "عدد الضيوف", en: "Covers" },
  voids: { ar: "الإلغاءات", en: "Voids" },
  discounts: { ar: "الخصومات", en: "Discounts" },
  complaints: { ar: "الشكاوى", en: "Complaints" },
  avgTurnMin: { ar: "زمن دوران الترابيزة", en: "Turn time" },
  labourCost: { ar: "تكلفة العمالة", en: "Labour cost" },
};
/** metrics where only a rise is bad */
const UP_BAD = new Set<AnomalyMetric>(["voids", "discounts", "complaints", "avgTurnMin", "labourCost"]);

export interface Anomaly {
  branchId: string;
  date: string;
  metric: AnomalyMetric;
  value: number;
  expected: number;
  z: number;
  direction: "up" | "down";
}
/**
 * A day's metric far from the branch's own history: z = (value − mean) / sd over the same weekday in the last
 * `weeks` weeks (falls back to the last 14 days when there are fewer than 3 same-weekday points). Sales / covers
 * flag both ways; costs, voids, discounts, complaints and turn time only when they rise.
 */
export function detectAnomalies(stats: BranchDayStat[], date: string, zLimit = 2, weeks = 6): Anomaly[] {
  const out: Anomaly[] = [];
  const branches = [...new Set(stats.map((s) => s.branchId))];
  for (const b of branches) {
    const day = stats.find((s) => s.branchId === b && s.date === date);
    if (!day) continue;
    const wd = weekdayOf(date);
    let hist = stats.filter((s) => s.branchId === b && s.date < date && s.date >= addDays(date, -7 * weeks) && weekdayOf(s.date) === wd);
    if (hist.length < 3) hist = stats.filter((s) => s.branchId === b && s.date < date && s.date >= addDays(date, -14));
    if (hist.length < 3) continue;
    for (const m of Object.keys(METRIC_LABEL) as AnomalyMetric[]) {
      const xs = hist.map((h) => h[m] as number);
      const mu = mean(xs);
      const sigma = Math.max(sd(xs), Math.abs(mu) * 0.05, 1);
      const z = ((day[m] as number) - mu) / sigma;
      if (Math.abs(z) < zLimit) continue;
      if (UP_BAD.has(m) && z < 0) continue;
      out.push({ branchId: b, date, metric: m, value: day[m] as number, expected: Math.round(mu), z: Math.round(z * 10) / 10, direction: z > 0 ? "up" : "down" });
    }
  }
  return out.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
}
export function anomalyAlert(a: Anomaly, name: string): HqAlert {
  const l = METRIC_LABEL[a.metric];
  const dir = a.direction === "up" ? { ar: "أعلى", en: "above" } : { ar: "أقل", en: "below" };
  return {
    id: `${a.branchId}:anomaly:${a.metric}`, branchId: a.branchId, kind: "anomaly", severity: Math.abs(a.z) >= 3 ? "danger" : "warn",
    message: { ar: `${name}: ${l.ar} ${dir.ar} من المعتاد بكتير`, en: `${name}: ${l.en} far ${dir.en} normal` }, value: a.value, threshold: a.expected,
  };
}

/** covers expected on a day: the mean of the same weekday over the last 4 weeks, times the recent trend (last 7 days vs the 7 before), clamped to ±25% */
export function forecastCovers(stats: BranchDayStat[], branchId: string, date: string): number {
  const mine = stats.filter((s) => s.branchId === branchId && s.date < date);
  const wd = weekdayOf(date);
  const same = mine.filter((s) => weekdayOf(s.date) === wd && s.date >= addDays(date, -28)).map((s) => s.covers);
  const base = same.length ? mean(same) : mean(mine.slice(-7).map((s) => s.covers));
  const last7 = mine.filter((s) => s.date >= addDays(date, -7)).map((s) => s.covers);
  const prev7 = mine.filter((s) => s.date < addDays(date, -7) && s.date >= addDays(date, -14)).map((s) => s.covers);
  const trend = prev7.length && last7.length && mean(prev7) ? Math.max(0.75, Math.min(1.25, mean(last7) / mean(prev7))) : 1;
  return Math.round(base * trend);
}

/** default hourly share of a day's covers (Egyptian casual dining: lunch bump, big late dinner) */
export const DAY_CURVE: Record<number, number> = { 12: 0.04, 13: 0.07, 14: 0.08, 15: 0.06, 16: 0.05, 17: 0.05, 18: 0.07, 19: 0.09, 20: 0.12, 21: 0.13, 22: 0.12, 23: 0.08, 0: 0.04 };
/** covers one person of a role can handle per hour */
export const COVERS_PER_HOUR: Partial<Record<BranchRole, number>> = { waiter: 12, host: 60, busser: 30, cashier: 40, chef: 25, kitchen: 18 };
export const MIN_STAFF: Partial<Record<BranchRole, number>> = { waiter: 2, host: 1, cashier: 1, chef: 1, kitchen: 1, busser: 1 };

export interface StaffingHour {
  hour: number;
  covers: number;
  need: Partial<Record<BranchRole, number>>;
}
/** people needed per role per hour for a forecast day */
export function staffingPlan(forecast: number, curve: Record<number, number> = DAY_CURVE): StaffingHour[] {
  return Object.entries(curve).map(([h, share]) => {
    const covers = Math.round(forecast * share);
    const need: Partial<Record<BranchRole, number>> = {};
    for (const [role, per] of Object.entries(COVERS_PER_HOUR) as [BranchRole, number][]) need[role] = Math.max(MIN_STAFF[role] ?? 0, Math.ceil(covers / per));
    return { hour: Number(h), covers, need };
  });
}
export interface StaffingGap {
  role: BranchRole;
  hour: number;
  need: number;
  planned: number;
  gap: number;
}
/** planned headcount per role per hour (from the roster) against the plan: positive gap = short */
export function staffingGaps(plan: StaffingHour[], planned: (role: BranchRole, hour: number) => number): StaffingGap[] {
  const out: StaffingGap[] = [];
  for (const h of plan)
    for (const [role, need] of Object.entries(h.need) as [BranchRole, number][]) {
      const p = planned(role, h.hour);
      if (need !== p) out.push({ role, hour: h.hour, need, planned: p, gap: need - p });
    }
  return out.sort((a, b) => b.gap - a.gap);
}
/** one line per role: peak need, peak planned, and a suggestion */
export function staffingSummary(gaps: StaffingGap[], plan: StaffingHour[]): { role: BranchRole; peakNeed: number; short: number; over: number; hours: number[] }[] {
  const roles = [...new Set(plan.flatMap((h) => Object.keys(h.need)))] as BranchRole[];
  return roles.map((role) => {
    const mine = gaps.filter((g) => g.role === role);
    return {
      role,
      peakNeed: Math.max(...plan.map((h) => h.need[role] ?? 0)),
      short: Math.max(0, ...mine.map((g) => g.gap)),
      over: Math.max(0, ...mine.map((g) => -g.gap)),
      hours: mine.filter((g) => g.gap > 0).map((g) => g.hour),
    };
  });
}
