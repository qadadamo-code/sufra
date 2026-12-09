import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import { standardCtx, standardUnitCost } from "./standard";

const item = (id: string, baseUnit: "g" | "ml" | "pc", lastCost: number) => ({ id, baseUnit, lastCost });
const product = (stockItemId: string, p: Partial<{ unit: "kg" | "pc"; portionGrams: number | null; lines: { itemId: string; qty: number }[]; packaging: { itemId: string; qty: number }[] }>) => ({
  stockItemId, method: "weight" as const, unit: "kg" as const, portionGrams: null, lines: [], packaging: [], chickenMode: null, active: true, ...p,
});

describe("standard cost of a product made in house (the Cost Control formulas, no waste)", () => {
  // tahini 120 EGP/kg, lemon 40 EGP/kg, garlic 80 EGP/kg, a tub 2 EGP
  const items = [item("tahini", "g", Math.round(major(120) / 1000)), item("lemon", "g", Math.round(major(40) / 1000)), item("garlic", "g", Math.round(major(80) / 1000)), item("tub", "pc", major(2)), item("sauce", "g", 0), item("kofta", "pc", 0), item("meat", "g", Math.round(major(420) / 1000))];
  it("by weight: the price of a gram is the recipe's cost over its weight", () => {
    const ctx = standardCtx([product("sauce", { lines: [{ itemId: "tahini", qty: 600 }, { itemId: "lemon", qty: 300 }, { itemId: "garlic", qty: 100 }] })], items);
    // 600 g × 0.12 + 300 g × 0.04 + 100 g × 0.08 = 72 + 12 + 8 = 92 EGP for 1 kg
    expect(standardUnitCost("sauce", ctx)).toBe(Math.round(major(92) / 1000));
  });
  it("storage packaging is costed but adds no weight", () => {
    const ctx = standardCtx([product("sauce", { lines: [{ itemId: "tahini", qty: 1000 }], packaging: [{ itemId: "tub", qty: 4 }] })], items);
    expect(standardUnitCost("sauce", ctx)).toBe(Math.round((major(120) + major(8)) / 1000));
  });
  it("by portion: the price of a piece is the recipe's cost over the expected count", () => {
    const ctx = standardCtx([product("kofta", { unit: "pc", portionGrams: 150, lines: [{ itemId: "meat", qty: 1000 }, { itemId: "sauce", qty: 50 }] }), product("sauce", { lines: [{ itemId: "tahini", qty: 1000 }] })], items);
    // 1050 g → 7 pieces; cost 420 + 50 × 0.12 = 426 EGP → 60.857 EGP a piece
    expect(standardUnitCost("kofta", ctx)).toBe(Math.round((major(420) + major(6)) / 7));
  });
  it("a price already known (last purchase / last batch) wins, and a loop prices nothing", () => {
    const priced = standardCtx([product("sauce", { lines: [{ itemId: "tahini", qty: 1000 }] })], [...items.filter((i) => i.id !== "sauce"), item("sauce", "g", 999)]);
    expect(standardUnitCost("sauce", priced)).toBe(999);
    const loop = standardCtx([product("sauce", { lines: [{ itemId: "sauce", qty: 100 }] })], items);
    expect(standardUnitCost("sauce", loop)).toBe(0);
  });
});
