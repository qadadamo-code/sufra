import { describe, expect, it } from "vitest";
import { limitLeft, mealLeft, phoneKey, rulesOf, samePhone, staffPrice, staffQuery } from "./model";

const E = 100_000;
describe("staff purchases", () => {
  it("discount on every category", () => {
    expect(staffPrice([{ catId: "a", gross: 100 * E }, { catId: "b", gross: 50 * E }], rulesOf({ on: true, pct: 20 }), 0)).toEqual({ gross: 150 * E, meal: 0, discount: 30 * E, total: 120 * E });
  });
  it("discount on chosen categories only", () => {
    expect(staffPrice([{ catId: "a", gross: 100 * E }, { catId: "b", gross: 50 * E }], rulesOf({ on: true, pct: 20, allCats: false, catIds: ["a"] }), 0).discount).toBe(20 * E);
  });
  it("the meal is free, without the discount, and covers the lines with no discount first", () => {
    const r = rulesOf({ on: true, pct: 10, allCats: false, catIds: ["a"], meal: 80 * E });
    // 50 drinks (no discount) + 30 of the 100 burger in the meal; 10% on the 70 left
    expect(staffPrice([{ catId: "a", gross: 100 * E }, { catId: "b", gross: 50 * E }], r, 80 * E)).toEqual({ gross: 150 * E, meal: 80 * E, discount: 7 * E, total: 63 * E });
    expect(staffPrice([{ catId: "a", gross: 40 * E }], r, 80 * E)).toEqual({ gross: 40 * E, meal: 40 * E, discount: 0, total: 0 });
  });
  it("meal and limit left", () => {
    const r = rulesOf({ on: true, meal: 80 * E, limit: 500 * E });
    expect(mealLeft(r, [{ data: { meal: 30 * E } }])).toBe(50 * E);
    expect(limitLeft(r, [{ amount: 450 * E }, { amount: 100 * E }])).toBe(0);
    expect(limitLeft(rulesOf({ on: true }), [])).toBeNull();
  });
  it("phones and the «موظف» search", () => {
    expect(phoneKey("+20 101 234 5678")).toBe("1012345678");
    expect(samePhone("٠١٠١٢٣٤٥٦٧٨", "01012345678")).toBe(true);
    expect(staffQuery("موظف أحمد")).toBe("أحمد");
    expect(staffQuery("موظف")).toBe("");
    expect(staffQuery("أحمد")).toBeNull();
  });
});
