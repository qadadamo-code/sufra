import { describe, expect, it } from "vitest";
import { EMPTY_PRINT, kitchenRoutes } from "./setup";

const setup = { ...EMPTY_PRINT, printers: [{ id: "grill" }, { id: "fry" }] as never, categoryPrinters: { burgers: ["grill"], sides: ["fry"] }, kitchenDefaultPrinterId: "grill" };
const cat = new Map([["burger", "burgers"], ["fries", "sides"]]);
const line = { id: "L1", itemId: "burger", name: { ar: "برجر", en: "Burger" }, notes: null, modifiers: [{ modifierId: "m1", name: { ar: "بطاطس إضافي", en: "" }, itemId: "fries" }, { modifierId: "m2", name: { ar: "بدون بصل", en: "" }, itemId: null }] };

describe("kitchen routes", () => {
  it("linked option also prints on its item's printer, still under the burger", () => {
    const r = kitchenRoutes(setup, cat, line);
    expect(r.map((x) => x.pid)).toEqual(["grill", "fry"]);
    expect(r[0].line.modifiers).toHaveLength(2);
    expect(r[1].line).toMatchObject({ id: "L1~0", itemId: "fries", notes: "مع برجر", modifiers: [] });
  });
  it("same printer: no extra line", () => {
    expect(kitchenRoutes({ ...setup, categoryPrinters: { burgers: ["grill"], sides: ["grill"] } }, cat, line)).toHaveLength(1);
  });
});
