import { describe, expect, it } from "vitest";
import { canAt, DEFAULT_DRIVER_RULES as R, driverReport, lateOf, metersBetween } from "./rules";

const shop = { lat: 30.0626, lng: 31.3417 };
const near = { lat: 30.06268, lng: 31.3417 }; // ~9 m
const far = { lat: 30.0636, lng: 31.3417 }; // ~111 m

describe("مندوب التوصيل (Saqr 2026-12-02)", () => {
  it("measures meters", () => {
    expect(metersBetween(shop, near)).toBeLessThan(15);
    expect(metersBetween(shop, far)).toBeGreaterThan(100);
  });
  it("lets him pick up only near the branch", () => {
    expect(canAt("pickup", R, { ...near, accuracy: 5 }, shop).ok).toBe(true);
    const no = canAt("pickup", R, { ...far, accuracy: 5 }, shop);
    expect(no.ok).toBe(false);
    expect(canAt("pickup", R, null, shop).ok).toBe(false);
    expect(canAt("pickup", { ...R, pickupM: 0 }, null, shop).ok).toBe(true);
    expect(canAt("drop", R, null, null).ok).toBe(true); // no customer location: not blocked
  });
  it("flags late orders by the rules", () => {
    const now = Date.parse("2026-12-02T10:30:00Z");
    expect(lateOf({ openedAt: "2026-12-02T10:15:00Z", driverId: null, dispatch: null }, "kitchen", null, R, now).late).toBe("unassigned");
    expect(lateOf({ openedAt: "2026-12-02T10:15:00Z", driverId: "d", dispatch: null }, "pass", "2026-12-02T10:20:00Z", R, now).late).toBe("pickup");
    expect(lateOf({ openedAt: "2026-12-02T10:00:00Z", driverId: "d", dispatch: { pickedUpAt: "2026-12-02T10:20:00Z" } as never }, "road", null, R, now).late).toBe(null);
    expect(lateOf({ openedAt: "2026-12-02T09:00:00Z", driverId: "d", dispatch: { pickedUpAt: "2026-12-02T09:50:00Z" } as never }, "road", null, R, now).late).toBe("road");
  });
  it("reports per driver", () => {
    const o = (a: string, b: string) => ({ driverId: "d", deliveryStatus: "delivered" as const, dispatch: { pickedUpAt: a, deliveredAt: b } as never });
    const r = driverReport([o("2026-12-02T10:00:00Z", "2026-12-02T10:20:00Z"), o("2026-12-02T11:00:00Z", "2026-12-02T11:40:00Z")], "d", R);
    expect(r).toEqual({ orders: 2, delivered: 2, avgRoad: 30, late: 1 });
  });
});
