import { afterEach, describe, expect, it } from "vitest";
import { setWorkDays, workDayOf, workDayRange } from "./workDay";

afterEach(() => setWorkDays([]));

describe("work day", () => {
  it("falls back to the 5 AM rule with no close", () => {
    // 2026-12-06 02:00 Cairo (UTC+2) = 00:00Z
    expect(workDayOf("2026-12-06T00:00:00Z")).toBe("2026-12-05");
    expect(workDayOf("2026-12-06T04:00:00Z")).toBe("2026-12-06");
    expect(workDayRange("2026-12-05")).toEqual({ from: "2026-12-05T03:00:00.000Z", to: "2026-12-06T03:00:00.000Z" });
  });
  it("uses the closes: a closed day is exactly its range, the night after the close is the next day", () => {
    setWorkDays([{ day: "2026-12-05", fromAt: "2026-12-05T03:00:00.000Z", toAt: "2026-12-05T23:30:00.000Z" }]);
    expect(workDayOf("2026-12-05T23:00:00Z")).toBe("2026-12-05");
    // after the close at 01:30 Cairo: still before 5 AM, but the day is closed → the next day
    expect(workDayOf("2026-12-05T23:45:00Z")).toBe("2026-12-06");
    expect(workDayRange("2026-12-06").from).toBe("2026-12-05T23:30:00.000Z");
    expect(workDayRange("2026-12-05")).toEqual({ from: "2026-12-05T03:00:00.000Z", to: "2026-12-05T23:30:00.000Z" });
  });
  it("a late close keeps the morning in the closed day", () => {
    setWorkDays([{ day: "2026-12-05", fromAt: "2026-12-05T03:00:00.000Z", toAt: "2026-12-06T05:00:00.000Z" }]);
    expect(workDayOf("2026-12-06T04:00:00Z")).toBe("2026-12-05");
    expect(workDayOf("2026-12-06T06:00:00Z")).toBe("2026-12-06");
  });
});
