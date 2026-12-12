import { describe, expect, it } from "vitest";
import { bidCollusion, cashierAnomalies, fakeReviewSignals, gpsSpoofing, haversineKm, robustZ, similarity, type StaffActivity } from "./fraudSignals";

const staff = (id: string, o: Partial<StaffActivity> = {}): StaffActivity => ({ memberId: id, checks: 100, voidsAfterSend: 2, discountValue: 300, salesValue: 10_000, noSaleOpens: 1, refunds: 1, selfApproved: 0, ...o });

describe("fraud signals", () => {
  it("robust z ignores one outlier when measuring the team", () => {
    expect(robustZ(10, [1, 2, 2, 3, 10])).toBeGreaterThan(3);
    expect(robustZ(2, [2, 2, 2])).toBe(0);
  });

  it("flags the cashier who voids far more than the team, not the team", () => {
    const rows = [staff("a", { voidsAfterSend: 2 }), staff("b", { voidsAfterSend: 3 }), staff("c", { voidsAfterSend: 2 }), staff("d", { voidsAfterSend: 1 }), staff("x", { voidsAfterSend: 25 })];
    const f = cashierAnomalies(rows);
    expect(f.map((x) => x.subject)).toEqual(["x"]);
    expect(f[0].reasons[0]).toMatch(/void/);
  });

  it("self-approval is always a finding; new staff (few checks) and tiny teams are not rated", () => {
    const rows = [staff("a"), staff("b"), staff("c"), staff("s", { selfApproved: 2 })];
    expect(cashierAnomalies(rows)[0].subject).toBe("s");
    expect(cashierAnomalies([staff("a", { voidsAfterSend: 50 }), staff("b")])).toEqual([]);
    expect(cashierAnomalies([staff("a"), staff("b"), staff("c"), staff("new", { checks: 5, voidsAfterSend: 5 })]).find((f) => f.subject === "new")).toBeUndefined();
  });

  it("reviews: duplicates without orders in a burst are flagged; one honest review is not", () => {
    const base = "2026-12-01T12:00:00Z";
    const at = (m: number) => new Date(Date.parse(base) + m * 60_000).toISOString();
    const fake = Array.from({ length: 5 }, (_, i) => ({ id: "f" + i, restaurantId: "r", at: at(i), text: "أحسن مطعم في مصر الأكل تحفة والخدمة ممتازة", stars: 5, orderId: null, deviceHash: "dev1" }));
    const honest = { id: "h", restaurantId: "r", at: at(600), text: "the koshary was a bit cold but the staff fixed it", stars: 4, orderId: "o1", deviceHash: "dev9" };
    const out = fakeReviewSignals([...fake, honest]);
    expect(out.length).toBe(5);
    expect(out.every((f) => f.score >= 60)).toBe(true);
    expect(out.find((f) => f.subject.endsWith(":h"))).toBeUndefined();
    expect(similarity("good food here", "good food here")).toBe(1);
  });

  it("bids: rotating winners with cover bids are flagged; a real market is not", () => {
    const ring = ["s1", "s2", "s3", "s1", "s2", "s3"].map((w, i) => ({
      id: "t" + i,
      bids: ["s1", "s2", "s3"].map((s) => ({ supplierId: s, amount: s === w ? 1000 : 1010 + (s === "s3" ? 5 : 0) })),
    }));
    const f = bidCollusion(ring);
    expect(f[0].score).toBeGreaterThanOrEqual(80);
    const real = [0, 1, 2, 3, 4].map((i) => ({ id: "m" + i, bids: [{ supplierId: "s1", amount: 1000 }, { supplierId: "s2", amount: 1200 + i * 10 }] }));
    expect(bidCollusion(real)).toEqual([]);
  });

  it("GPS: teleport and mock flags are caught; a normal ride is clean", () => {
    expect(haversineKm({ lat: 30.0444, lng: 31.2357 }, { lat: 31.2001, lng: 29.9187 })).toBeGreaterThan(170);
    const teleport = gpsSpoofing("d1", [
      { at: "2026-12-01T12:00:00Z", lat: 30.0444, lng: 31.2357 },
      { at: "2026-12-01T12:05:00Z", lat: 31.2001, lng: 29.9187 },
    ]);
    expect(teleport?.reasons[0]).toMatch(/impossible/);
    expect(gpsSpoofing("d2", [{ at: "2026-12-01T12:00:00Z", lat: 30, lng: 31, mocked: true }])?.score).toBeGreaterThanOrEqual(50);
    const ride = [0, 1, 2, 3].map((i) => ({ at: new Date(Date.parse("2026-12-01T12:00:00Z") + i * 60_000).toISOString(), lat: 30.04 + i * 0.002 + (i % 2) * 0.0003, lng: 31.23 + i * 0.001, accuracy: 8 }));
    expect(gpsSpoofing("d3", ride)).toBeNull();
  });
});
