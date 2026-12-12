import { describe, expect, it } from "vitest";
import { attachOf, burnDiscount, loyaltyChannel, loyaltyLines, refundBp, toCheckLoyalty } from "./loyaltyTill";
import type { Units } from "@/lib/money";

const U = (n: number) => n as Units;
describe("loyalty at the till", () => {
  it("lines: options in, line discount out, voids dropped", () => {
    const l = loyaltyLines([
      { itemId: "a", qty: 2, unitPrice: U(100), modifiers: [{ groupId: "g", modifierId: "m", name: { ar: "", en: "" }, price: U(10) }], discount: U(20), status: "new" },
      { itemId: "b", qty: 1, unitPrice: U(50), modifiers: [], discount: U(0), status: "void" },
    ], (id) => (id === "a" ? "cat" : null));
    expect(l).toEqual([{ itemId: "a", categoryId: "cat", qty: 2, net: 200 }]);
  });
  it("channel", () => {
    expect(loyaltyChannel("delivery")).toBe("delivery");
    expect(loyaltyChannel("takeaway")).toBe("dine_in");
    expect(loyaltyChannel("delivery", true)).toBe("online");
  });
  it("burn discount never above due", () => {
    expect(burnDiscount(U(500), U(300))).toEqual({ kind: "amount", value: 300 });
    expect(burnDiscount(U(0), U(300))).toBeNull();
  });
  it("refund share", () => {
    expect(refundBp(-250, 1000)).toBe(2500);
    expect(refundBp(1000, 1000)).toBe(10_000);
    expect(refundBp(5, 0)).toBe(10_000);
  });
  describe("attach on the check row", () => {
    it("round-trips and hides once committed", () => {
      const a = { checkId: "c1", customerId: "m1", name: "x", burnPoints: 10, burnValue: U(1000), rewardId: null, rewardName: null, at: "2026-01-01T00:00:00Z" };
      const stored = toCheckLoyalty(a);
      expect("checkId" in stored).toBe(false);
      expect(attachOf({ id: "c1", loyalty: stored })).toEqual({ ...a, committedAt: null });
      expect(attachOf({ id: "c1", loyalty: toCheckLoyalty(a, "2026-01-01T01:00:00Z") })).toBeNull();
      expect(attachOf({ id: "c1", loyalty: null })).toBeNull();
      expect(attachOf(null)).toBeNull();
    });
  });

});
