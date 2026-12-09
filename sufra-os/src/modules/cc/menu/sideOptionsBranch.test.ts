import { describe, expect, it } from "vitest";
import type { MfgLists } from "@/data/productionTypes";
import { allSideOptions, sideOptionsOf, withSideOptionsFor } from "./sideOptions";

const a = { id: "a", name: "Double Beef", price: 85 };
describe("side options per branch", () => {
  const lists = { sideOptions: [a] } as unknown as MfgLists;
  it("main branch and a new branch read the main list", () => {
    expect(sideOptionsOf(lists, "main", "main")).toEqual([a]);
    expect(sideOptionsOf(lists, "b2", "main")).toEqual([a]);
  });
  it("a branch change stays in that branch", () => {
    const next = withSideOptionsFor(lists, "b2", "main", [{ ...a, available: false }]);
    expect(sideOptionsOf(next, "main", "main")[0].available).toBeUndefined();
    expect(sideOptionsOf(next, "b2", "main")[0].available).toBe(false);
    expect(allSideOptions(next)).toHaveLength(1);
  });
  it("the main branch writes the main list", () => {
    const next = withSideOptionsFor(lists, "main", "main", [{ ...a, price: 90 }]);
    expect(next.sideOptions?.[0].price).toBe(90);
    expect(next.sideOptionsByBranch).toBeUndefined();
  });
});

import { modsAtLevel } from "./sideOptions";
describe("modsAtLevel", () => {
  const lists = { sideOptions: [{ id: "a", name: "Cheese", price: 10, price2: 15 }, { id: "b", name: "Sauce", price: 5 }] };
  const mods = [{ id: "m1", price: 1_000_000, sideOptionId: "a" }, { id: "m2", price: 500_000, sideOptionId: "b" }, { id: "m3", price: 300_000, sideOptionId: null }];
  it("prices options by the channel level, empty level = price 1", () => {
    expect(modsAtLevel(lists, null, mods, 1)).toBe(mods);
    expect(modsAtLevel(lists, null, mods, 2).map((m) => m.price)).toEqual([1_500_000, 500_000, 300_000]);
    expect(modsAtLevel(lists, null, mods, 3).map((m) => m.price)).toEqual([1_000_000, 500_000, 300_000]);
  });
});
