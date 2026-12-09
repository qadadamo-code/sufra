import { describe, expect, it } from "vitest";
import type { FinAccount } from "@/data/financeTypes";
import { linkedStoresOf, onlyLinked } from "./linkedStores";

const acc = (code: string, parentCode: string | null, linkId: string | null) => ({ code, parentCode, linkType: linkId ? "warehouse" : null, linkId }) as unknown as FinAccount;
const accounts = [acc("110602", "1106", null), acc("11060201", "110602", "cold6"), acc("11060202", "110602", "freezer"), acc("11060203", null, "dry")];

describe("الصنف المربوط بمخزن في الربط الخاص", () => {
  it("ties an item to its warehouse account, the item's own rule first", () => {
    const rules = [{ key: "stock.product", scope: "item" as const, id: "smoky", account: "11060201" }, { key: "stock.raw", scope: "category" as const, id: "صوصات", account: "110602" }, { key: "waste.store", scope: "item" as const, id: "x", account: "11060203" }];
    expect(linkedStoresOf({ id: "smoky", spec: null, note: "" }, rules, accounts)).toEqual(["cold6"]);
    expect(linkedStoresOf({ id: "mayo", spec: null, note: "صوصات" }, rules, accounts)).toEqual(["cold6", "freezer"]);
    expect(linkedStoresOf({ id: "x", spec: null, note: "" }, rules, accounts)).toBeNull();
    expect(onlyLinked([{ id: "cold6" }, { id: "dry" }], ["cold6"])).toEqual([{ id: "cold6" }]);
    expect(onlyLinked([{ id: "dry" }], ["cold6"])).toEqual([{ id: "dry" }]);
  });
});
