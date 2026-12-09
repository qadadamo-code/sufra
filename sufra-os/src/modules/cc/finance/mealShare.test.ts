import { describe, expect, it } from "vitest";
import type { StockItem } from "@/data/inventoryTypes";
import { planEntries } from "./posting";
import { linkedCode } from "./sync";

const item = { id: "i1", kind: "raw", spec: { category: "لحوم" }, note: "" } as unknown as StockItem;
const items = new Map([["i1", item]]);
const move = (id: string, refId: string, value: number) => ({ id, itemId: "i1", locationId: "l1", branchId: "b1", kind: "sale" as const, qty: -1, value, refType: "order_item", refId, groupId: "g", reason: null, at: "2026-12-09T10:00:00.000Z" });

describe("وجبة الوردية goes to staff meals", () => {
  it("splits the cost of a staff bill line by the meal share", () => {
    const valued = new Map([["m1", { stock: -1000, counter: -1000 }], ["m2", { stock: -500, counter: -500 }]]);
    const plans = planEntries([move("m1", "line1", -1000), move("m2", "line2", -500)], valued, items, null, new Map([["line1", { share: 0.4, menuItemId: "burger", menuCatId: "cat1" }]]));
    const p1 = plans.find((p) => p.refId === "line1")!;
    expect(p1.lines.find((l) => l.target.key === "staff.meals")).toMatchObject({ debit: 400, target: { menuItemId: "burger", menuCatId: "cat1" } });
    expect(p1.lines.find((l) => l.target.key === "cogs.raw")?.debit).toBe(600);
    const p2 = plans.find((p) => p.refId === "line2")!;
    expect(p2.lines.some((l) => l.target.key === "staff.meals")).toBe(false);
    expect(p2.lines.find((l) => l.target.key === "cogs.raw")?.debit).toBe(500);
  });
  it("a fully free meal costs staff meals only", () => {
    const plans = planEntries([move("m1", "line1", -1000)], new Map([["m1", { stock: -1000, counter: -1000 }]]), items, null, new Map([["line1", { share: 1 }]]));
    expect(plans[0].lines.map((l) => l.target.key).sort()).toEqual(["staff.meals", "stock.raw"]);
  });
  it("menu item and menu category rules pick the staff meals account", () => {
    const s = { links: { "staff.meals": "5106" }, rules: [{ key: "staff.meals", scope: "category" as const, id: "cat1", account: "510601" }, { key: "staff.meals", scope: "item" as const, id: "burger", account: "510602" }] };
    expect(linkedCode(s, { key: "staff.meals", menuItemId: "burger", menuCatId: "cat1" }).code).toBe("510602");
    expect(linkedCode(s, { key: "staff.meals", menuItemId: "fries", menuCatId: "cat1" }).code).toBe("510601");
    expect(linkedCode(s, { key: "staff.meals", menuItemId: "fries", menuCatId: "cat2" }).code).toBe("5106");
  });
});
