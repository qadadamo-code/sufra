import { describe, expect, it } from "vitest";
import type { StaffTask } from "@/data/types";
import { isMine, memberReport, slotsOn, taskNow, taskPeriod } from "./logic";

const T = (p: Partial<StaffTask>): StaffTask => ({ id: "t", title: "x", place: "", everyMin: 60, ...p });
const d = (h: number, m = 0, day = 2) => new Date(2026, 11, day, h, m);
const L = (h: number, by = "m1", day = 2) => ({ taskId: "t", doneAt: d(h, 5, day).toISOString(), doneBy: by });

describe("مهام الموظفين", () => {
  it("slots per mode", () => {
    expect(slotsOn(T({ from: "10:00", to: "13:00" }), d(0)).map((x) => x.getHours())).toEqual([10, 11, 12]);
    expect(slotsOn(T({ mode: "at", at: ["15:00", "09:30"] }), d(0)).map((x) => x.getHours())).toEqual([9, 15]);
    expect(slotsOn(T({ mode: "shift", from: "12:00" }), d(0))).toHaveLength(1);
  });
  it("mine: assigned or general", () => {
    expect(isMine(T({}), "a")).toBe(true);
    expect(isMine(T({ memberIds: ["a"] }), "a")).toBe(true);
    expect(isMine(T({ memberIds: ["a"] }), "b")).toBe(false);
  });
  it("now: late when a due slot is not done", () => {
    const t = T({ from: "10:00", to: "14:00", memberIds: ["m1"] });
    expect(taskNow(t, [L(10)], "m1", d(11, 30))).toMatchObject({ due: 2, done: 1, late: true });
    expect(taskNow(t, [L(10), L(11)], "m1", d(11, 30))).toMatchObject({ due: 2, done: 2, late: false });
    // someone else's «تم» doesn't count for an assigned task
    expect(taskNow(t, [L(10, "m2")], "m1", d(10, 30)).done).toBe(0);
  });
  it("period: past days full, today until now", () => {
    const t = T({ mode: "at", at: ["09:00", "18:00"], memberIds: ["m1"] });
    const r = taskPeriod(t, [L(9, "m1", 1), L(18, "m1", 1), L(9, "m1", 2)], "m1", d(0, 0, 1), d(23, 0, 2), d(12, 0, 2));
    expect(r).toEqual({ expected: 3, done: 3 });
    const rep = memberReport([t], [L(9, "m1", 1)], "m1", d(0, 0, 1), d(23, 0, 2), d(12, 0, 2));
    expect(rep).toMatchObject({ expected: 3, done: 1, rate: 33 });
  });
});
