import { describe, expect, it } from "vitest";
import type { BranchDayStat, BranchLive } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { alerts, compare, healthScore, league, periodStats, totals } from "./hq";
import { anomalyAlert, detectAnomalies, forecastCovers, staffingGaps, staffingPlan, staffingSummary } from "./smart";
import { addDays } from "./geo";
import { DEFAULT_SETTINGS } from "./settings";

const S = DEFAULT_SETTINGS;
const live = (branchId: string, x: Partial<BranchLive> = {}): BranchLive => ({ branchId, at: "", sales: major(10000), covers: 50, orders: 20, openTables: 5, tables: 10, kitchenLate: 0, avgTicketMin: 12, staffOnShift: 8, staffPlanned: 8, cash: major(5000), voids: 0, discounts: 0, waiting: 0, ...x });
const stat = (branchId: string, date: string, x: Partial<BranchDayStat> = {}): BranchDayStat => ({ branchId, date, sales: major(100000), covers: 250, orders: 90, labourCost: major(25000), foodCost: major(30000), voids: major(500), discounts: major(2000), avgTurnMin: 70, complaints: 0, rating: 45, ...x });
const T = "2026-12-12";
const days = (n: number, f: (date: string, i: number) => BranchDayStat) => Array.from({ length: n }, (_, i) => f(addDays(T, -(i + 1)), i));

describe("live board", () => {
  it("totals, average check and occupancy", () => {
    const t = totals([live("a"), live("b", { sales: major(30000), covers: 50, openTables: 10 })]);
    expect(t).toMatchObject({ sales: major(40000), covers: 100, avgCheck: major(400), occupancyBp: 7500 });
  });
  it("alerts: kitchen, cash, staff gap, voids, discounts, waiting — worst first", () => {
    const list = alerts([live("a", { kitchenLate: 3, cash: major(24000), staffOnShift: 4 }), live("b", { voids: major(500), discounts: major(1000), waiting: 7, avgTicketMin: 25 })], S, () => major(25000), (id) => id);
    const kinds = list.map((x) => `${x.branchId}:${x.kind}:${x.severity}`);
    expect(kinds).toEqual(expect.arrayContaining(["a:kitchen:danger", "a:cash:warn", "a:staff:danger", "b:voids:warn", "b:discounts:warn", "b:waiting:info", "b:kitchen:warn"]));
    expect(list[0].severity).toBe("danger");
    expect(alerts([live("c")], S, () => 0, (id) => id)).toEqual([]);
  });
});

describe("comparison, league and health", () => {
  const stats = [...days(14, (d, i) => stat("a", d, { sales: major(i < 7 ? 120000 : 100000) })), ...days(14, (d) => stat("b", d, { labourCost: major(40000), complaints: 2, rating: 38, avgTurnMin: 95 }))];
  it("period stats and week-over-week", () => {
    expect(periodStats(stats, "a", addDays(T, -7), addDays(T, -1))).toMatchObject({ days: 7, labourBp: 2083 });
    const c = compare(stats, ["a", "b"], T, 7);
    expect(c[0].salesDeltaBp).toBe(2000);
    expect(c[1].salesDeltaBp).toBe(0);
  });
  it("league ranks with ties and lower-is-better", () => {
    const l = league([{ branchId: "a", v: 3 }, { branchId: "b", v: 5 }, { branchId: "c", v: 5 }], (r) => r.v);
    expect(l.map((x) => [x.branchId, x.rank])).toEqual([["b", 1], ["c", 1], ["a", 3]]);
    expect(league([{ branchId: "a", v: 3 }, { branchId: "b", v: 5 }], (r) => r.v, true)[0].branchId).toBe("a");
  });
  it("health: growing, efficient, well-rated branch beats a slow, costly one", () => {
    const c = compare(stats, ["a", "b"], T, 7);
    const ha = healthScore(c[0], S, 75, { alerts: 0, unacked: 0, ignored: 0 });
    const hb = healthScore(c[1], S, 75, { alerts: 3, unacked: 1, ignored: 2 });
    expect(ha.score).toBeGreaterThan(hb.score);
    expect(ha.grade).toBe("A");
    expect(["C", "D"]).toContain(hb.grade);
    for (const v of Object.values(hb.parts)) expect(v).toBeGreaterThanOrEqual(0);
  });
});

describe("smart layer", () => {
  it("flags a sales collapse and a void spike, not normal noise", () => {
    const hist = [...days(42, (d, i) => stat("a", d, { sales: major(100000 + (i % 3) * 2000) })), ...days(42, (d, i) => stat("b", d, { voids: major(500 + (i % 2) * 50) }))];
    const today = [stat("a", T, { sales: major(50000) }), stat("b", T, { voids: major(4000) })];
    const an = detectAnomalies([...hist, ...today], T, 2);
    expect(an.find((x) => x.branchId === "a" && x.metric === "sales")?.direction).toBe("down");
    expect(an.find((x) => x.branchId === "b" && x.metric === "voids")?.direction).toBe("up");
    expect(an.some((x) => (x.metric as string) === "rating")).toBe(false);
    expect(anomalyAlert(an[0], "x").kind).toBe("anomaly");
    expect(detectAnomalies([...hist, stat("a", T)], T, 2).filter((x) => x.branchId === "a")).toEqual([]);
  });
  it("a fall in voids is not an anomaly", () => {
    const hist = days(42, (d, i) => stat("b", d, { voids: major(500 + (i % 2) * 50) }));
    expect(detectAnomalies([...hist, stat("b", T, { voids: 0 })], T, 2).filter((x) => x.metric === "voids")).toEqual([]);
  });
  it("forecasts covers from the same weekday with a clamped trend", () => {
    const hist = days(28, (d) => stat("a", d, { covers: new Date(`${d}T12:00:00Z`).getUTCDay() === 6 ? 300 : 200 }));
    expect(forecastCovers(hist, "a", T)).toBe(300); // T is a Saturday
  });
  it("staffing plan and gaps from the forecast", () => {
    const plan = staffingPlan(300);
    const peak = plan.find((h) => h.hour === 21)!;
    expect(peak.covers).toBe(39);
    expect(peak.need.waiter).toBe(4);
    expect(plan.find((h) => h.hour === 12)!.need.waiter).toBe(2);
    const gaps = staffingGaps(plan, (role) => (role === "waiter" ? 3 : 1));
    const sum = staffingSummary(gaps, plan).find((x) => x.role === "waiter")!;
    expect(sum.short).toBe(1);
    expect(sum.hours).toContain(21);
  });
});
