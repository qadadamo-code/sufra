import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { NetworkMember, PointsTxn } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import { burnablePlaces, canBurnNetwork, canEarnNetwork, nextMemberStatus, periodOf, poolSummary, settle } from "./network";

const N = DEFAULT_SETTINGS.network; // 1 network pt = EGP 0.10, fee 5%
const t = (x: Partial<PointsTxn>): PointsTxn => ({ id: Math.random().toString(36), restaurantId: "A", branchId: null, customerId: "c", kind: "earn", wallet: "network", points: 0, spend: 0, checkId: null, rule: "spend", at: "2026-12-05T10:00:00Z", lockedUntil: null, expiresAt: null, ofTxnId: null, note: "", ...x });

describe("network membership", () => {
  const members: NetworkMember[] = [
    { restaurantId: "A", name: { ar: "", en: "" }, area: "", earn: true, burn: true, status: "active", joinedAt: "" },
    { restaurantId: "B", name: { ar: "", en: "" }, area: "", earn: true, burn: false, status: "active", joinedAt: "" },
    { restaurantId: "C", name: { ar: "", en: "" }, area: "", earn: true, burn: true, status: "suspended", joinedAt: "" },
  ];
  it("earn/burn flags and status gate participation", () => {
    expect([canEarnNetwork(members, "A"), canBurnNetwork(members, "A")]).toEqual([true, true]);
    expect(canBurnNetwork(members, "B")).toBe(false);
    expect(canEarnNetwork(members, "C")).toBe(false);
    expect(canEarnNetwork(members, "Z")).toBe(false);
    expect(burnablePlaces(members).map((m) => m.restaurantId)).toEqual(["A"]);
  });
  it("state machine", () => {
    expect(nextMemberStatus("invited", "accept")).toBe("active");
    expect(nextMemberStatus("active", "suspend")).toBe("suspended");
    expect(nextMemberStatus("suspended", "resume")).toBe("active");
    expect(() => nextMemberStatus("invited", "suspend")).toThrow();
  });
});

describe("settlement", () => {
  it("periods: monthly and Saturday-start weeks in Cairo time", () => {
    expect(periodOf("2026-11-30T23:30:00Z", "monthly")).toBe("2026-12"); // 01:30 Dec 1 Cairo
    expect(periodOf("2026-12-11T10:00:00Z", "weekly")).toBe("W2026-12-05");
  });
  it("earning place funds, spending place is paid less the fee; reversals undo", () => {
    const earnA = t({ id: "e1", restaurantId: "A", points: 1000 });
    const txns = [
      earnA,
      t({ restaurantId: "B", points: 200 }),
      t({ id: "b1", restaurantId: "B", kind: "redeem", points: -600, rule: null }),
      t({ restaurantId: "A", kind: "redeem", points: -100, rule: null }),
      t({ restaurantId: "A", kind: "reverse", points: -100, ofTxnId: "e1" }), // refund at A
      t({ restaurantId: "B", kind: "reverse", points: 100, ofTxnId: "b1" }), // void part of B's burn
      t({ restaurantId: "A", wallet: "restaurant", points: 999 }), // own points never settle
      t({ restaurantId: "A", points: 50, at: "2026-11-05T10:00:00Z" }), // other period
    ];
    const lines = settle(txns, "2026-12", N);
    const A = lines.find((l) => l.restaurantId === "A")!;
    const B = lines.find((l) => l.restaurantId === "B")!;
    expect([A.earnedPoints, A.burnedPoints]).toEqual([900, 100]);
    expect([B.earnedPoints, B.burnedPoints]).toEqual([200, 500]);
    expect(A.earnedFunding).toBe(major(90));
    expect(B.burnedValue).toBe(major(50));
    expect(B.fee).toBe(major(2.5));
    expect(B.net).toBe(major(50 - 2.5 - 20));
    expect(A.net).toBe(major(10 - 0.5 - 90));
    const pool = poolSummary(lines);
    expect(pool.balanced).toBe(true);
    expect(pool.fees).toBe(major(3));
    expect(pool.liabilityChange).toBe(major(110 - 60));
  });
});
