import { describe, expect, it } from "vitest";
import type { StaffRequest } from "@/data/types";
import { autoCloseDue, openDayStart } from "./workDays";

const close = (day: string, fromAt: string, toAt: string) => ({ branchId: "b", data: { day, fromAt, toAt } }) as unknown as StaffRequest;

describe("day close", () => {
  it("the open day starts at the last close", () => {
    expect(openDayStart([close("2026-12-05", "2026-12-05T03:00:00.000Z", "2026-12-05T23:30:00.000Z")], Date.parse("2026-12-06T12:00:00Z"))).toEqual({ day: "2026-12-06", fromAt: "2026-12-05T23:30:00.000Z" });
    expect(openDayStart([], Date.parse("2026-12-06T00:00:00Z"))).toEqual({ day: "2026-12-05", fromAt: "2026-12-05T03:00:00.000Z" });
  });
  it("auto close: the hour at the end of the open day, never right after a close", () => {
    const open = { day: "2026-12-06", fromAt: "2026-12-05T23:30:00.000Z" };
    // 6 AM Cairo on the 6th = 04:00Z: only 4.5 h after the close → not due
    expect(autoCloseDue(6, open, Date.parse("2026-12-06T04:30:00Z"))).toBe(false);
    expect(autoCloseDue(6, open, Date.parse("2026-12-07T03:59:00Z"))).toBe(false);
    expect(autoCloseDue(6, open, Date.parse("2026-12-07T04:00:00Z"))).toBe(true);
    expect(autoCloseDue(null, open, Date.parse("2026-12-08T04:00:00Z"))).toBe(false);
  });
});
