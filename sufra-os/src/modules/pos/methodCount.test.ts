import { describe, expect, it } from "vitest";
import { methodCounts, methodExpects } from "./methodCount";

const r = (kind: "SC" | "RC", checkId: string, payments: { method: never; amount: number; tip: number; payMethodId?: string; label?: string }[]) => ({ kind, checkId, payments }) as never;

describe("methodExpects", () => {
  it("sums each non-cash method by its pay method, minus returns, skips cash and apps", () => {
    const list = methodExpects([
      r("SC", "a", [{ method: "wallet" as never, amount: 500, tip: 0, payMethodId: "v", label: "فودافون" }, { method: "cash" as never, amount: 100, tip: 0 }]),
      r("SC", "b", [{ method: "wallet" as never, amount: 300, tip: 0, payMethodId: "v", label: "فودافون" }]),
      r("RC", "c", [{ method: "wallet" as never, amount: -100, tip: 0, payMethodId: "v", label: "فودافون" }]),
      r("SC", "t", [{ method: "card" as never, amount: 900, tip: 0, payMethodId: "tal", label: "حساب طلبات" }]),
    ], (id) => id === "t");
    expect(list).toEqual([{ key: "v", label: "فودافون", method: "wallet", payMethodId: "v", expected: 700 }]);
    expect(methodCounts(list, { v: 650 as never })[0]).toMatchObject({ counted: 650, difference: -50 });
  });
});
