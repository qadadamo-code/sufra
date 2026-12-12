import { describe, expect, it } from "vitest";
import { DEFAULT_GUEST_SETTINGS, depositFor, guestSettingsOf, zonedDayHour } from "./guestTypes";

describe("guest experience settings", () => {
  it("defaults when missing and clamps / sanitises bad values", () => {
    expect(guestSettingsOf(null)).toEqual(DEFAULT_GUEST_SETTINGS);
    const s = guestSettingsOf({ qr: { groupMaxMembers: 999, tipPresetsPct: [10, -5, 300, "x"] }, booking: { deposit: "nonsense", slotStepMin: 7 }, waiter: { upsell: "active", maxMessagesPerSession: 0, enabled: "yes" } });
    expect(s.qr.groupMaxMembers).toBe(20);
    expect(s.qr.tipPresetsPct.every((p) => p >= 0 && p <= 40)).toBe(true);
    expect(s.booking.deposit).toBe(DEFAULT_GUEST_SETTINGS.booking.deposit);
    expect([15, 30, 60]).toContain(s.booking.slotStepMin);
    expect(s.waiter.upsell).toBe("active");
    expect(s.waiter.maxMessagesPerSession).toBeGreaterThan(0);
    expect(s.waiter.enabled).toBe(DEFAULT_GUEST_SETTINGS.waiter.enabled);
  });

  it("uses Cairo wall-clock time for peak deposits", () => {
    // 2026-12-10 is a Thursday; 18:30 UTC = 20:30 in Cairo (UTC+2)
    expect(zonedDayHour(new Date("2026-12-10T18:30:00Z"))).toEqual({ day: 4, hour: 20 });
    const b = { ...DEFAULT_GUEST_SETTINGS.booking, deposit: "peak" as const, depositPerGuest: 100, depositMinParty: 8, peakDays: [4, 5], peakFromHour: 19 };
    expect(depositFor(b, 2, new Date("2026-12-10T18:30:00Z"))).toBe(200); // Thursday night
    expect(depositFor(b, 2, new Date("2026-12-08T18:30:00Z"))).toBe(0); // Tuesday
    expect(depositFor(b, 8, new Date("2026-12-08T10:00:00Z"))).toBe(800); // large party any time
    expect(depositFor({ ...b, deposit: "off" }, 10, new Date())).toBe(0);
    expect(depositFor({ ...b, deposit: "large_parties" }, 7, new Date("2026-12-10T18:30:00Z"))).toBe(0);
  });
});
