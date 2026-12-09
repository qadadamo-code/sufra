import { describe, expect, it } from "vitest";
import type { DayEval } from "@/modules/hr/lib/attendance";
import { DEFAULT_MONTH_RULES, deductionAmount, monthLines, monthSum, requestDates } from "./lateness";

const att = { lateTiers: [{ fromMin: 15, days: 0.25 }, { fromMin: 30, days: 0.5 }, { fromMin: 60, days: 1 }], earlyTiers: [{ fromMin: 30, days: 0.25 }], absenceDays: 1 };
const day = (date: string, p: Partial<DayEval> = {}): DayEval => ({ date, status: "on_time", scheduledMin: 480, workedMin: 480, breakMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, nightOvertimeMin: 0, restDayMin: 0, firstIn: `${date}T10:00:00Z`, lastOut: `${date}T18:00:00Z`, deductionDays: 0, leave: null, punches: 2, ...p });
const late = (date: string, min: number) => day(date, { status: "late", lateMin: min });

describe("lateness month", () => {
  it("first late arrivals of the month are free, then the tiers apply, then the repeat rule adds", () => {
    const days = [late("2026-12-01", 20), late("2026-12-02", 40), late("2026-12-03", 20), late("2026-12-04", 70), late("2026-12-05", 20)];
    const l = monthLines(days, att, DEFAULT_MONTH_RULES, new Map(), new Set());
    expect(l.map((x) => x.total)).toEqual([0, 0, 0.25, 1, 0.75]);
    expect(l[4].repeatDays).toBe(0.5);
    const s = monthSum(l);
    expect(s.lateCount).toBe(5);
    expect(s.lateMin).toBe(170);
    expect(s.totalDays).toBe(2);
  });
  it("absence costs absenceDays; excused days and permissions cost nothing and do not count as a late arrival", () => {
    const days = [day("2026-12-01", { status: "absent", workedMin: 0, firstIn: null, lastOut: null, deductionDays: 1 }), late("2026-12-02", 40), late("2026-12-03", 40), late("2026-12-04", 40), late("2026-12-05", 40)];
    const l = monthLines(days, att, { ...DEFAULT_MONTH_RULES, lateFree: 1 }, new Map([["2026-12-02", "مواصلات"]]), new Set(["2026-12-03"]));
    expect(l.map((x) => x.kind)).toEqual(["absent", "excused", "excused", "late", "late"]);
    expect(l.map((x) => x.total)).toEqual([1, 0, 0, 0, 0.5]);
    const s = monthSum(l);
    expect(s.absent).toBe(1);
    expect(s.excused).toBe(2);
    expect(s.totalDays).toBe(1.5);
  });
  it("leave, rest days and days still open are not deducted; early leave has its own tiers", () => {
    const days = [day("2026-12-01", { status: "leave" }), day("2026-12-02", { status: "off", scheduledMin: 0, workedMin: 0 }), day("2026-12-03", { status: "absent", deductionDays: 0, workedMin: 0, firstIn: null }), day("2026-12-04", { earlyMin: 45 })];
    const l = monthLines(days, att, DEFAULT_MONTH_RULES, new Map(), new Set());
    expect(l.map((x) => x.kind)).toEqual(["leave", "off", "open", "early"]);
    expect(l[3].total).toBe(0.25);
    expect(monthSum(l)).toMatchObject({ leave: 1, scheduled: 1, earlyCount: 1, totalDays: 0.25 });
  });
  it("amount = days × monthly ÷ month days; request dates are inclusive", () => {
    expect(deductionAmount(1.5, 900_000, 30)).toBe(45_000);
    expect(deductionAmount(0, 900_000, 30)).toBe(0);
    expect(requestDates("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(requestDates("2026-12-05", null)).toEqual(["2026-12-05"]);
  });
});
