import { describe, expect, it } from "vitest";
import { favourites, recordOrder } from "./favourites";

describe("reorder favourites", () => {
  it("counts repeat orders per item + options and ranks by count", () => {
    let h = recordOrder([], [{ itemId: "kofta", modifierIds: ["b", "a"], qty: 2 }, { itemId: "tea", modifierIds: [], qty: 1 }], 1);
    h = recordOrder(h, [{ itemId: "kofta", modifierIds: ["a", "b"], qty: 1 }], 2);
    expect(h.find((e) => e.itemId === "kofta")!.count).toBe(2);
    expect(favourites(h, () => true).map((e) => e.itemId)).toEqual(["kofta", "tea"]);
  });
  it("hides sold-out / removed items and caps history", () => {
    const h = recordOrder([], Array.from({ length: 40 }, (_, i) => ({ itemId: `i${i}`, modifierIds: [], qty: 1 })), 1);
    expect(h).toHaveLength(30);
    expect(favourites(h, (id) => id === "i3")).toHaveLength(1);
  });
});
