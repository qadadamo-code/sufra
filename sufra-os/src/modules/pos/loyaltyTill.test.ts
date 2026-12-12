import { beforeEach, describe, expect, it } from "vitest";
import { burnDiscount, loyaltyAttach, loyaltyChannel, loyaltyLines, refundBp } from "./loyaltyTill";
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
  describe("attach store", () => {
    beforeEach(() => { try { localStorage.clear(); } catch { /* node */ } });
    it("set/get/drop", () => {
      const a = { checkId: "c1", customerId: "m1", name: "x", burnPoints: 10, burnValue: U(1000), rewardId: null, rewardName: null, at: "2026-01-01T00:00:00Z" };
      loyaltyAttach.set(a);
      expect(loyaltyAttach.get("c1")?.customerId).toBe(typeof localStorage === "undefined" ? undefined : "m1");
      loyaltyAttach.drop("c1");
      expect(loyaltyAttach.get("c1")).toBeNull();
    });
  });
});
