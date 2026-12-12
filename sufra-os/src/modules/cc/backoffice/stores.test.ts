import { describe, expect, it } from "vitest";
import type { StockCount, StockMove } from "@/data/backOfficeTypes";
import { actualVsTheoretical, apQty, batchCost, explode, foodCostPct, indexItems, indexRecipes, menuMixFoodCost, portionCost, RecipeError, rollUp, scale, suggestPrice, usedBy, yieldFromTest } from "./recipes";
import { BATCHES, DEMO_TODAY, ITEMS, PURCHASE_ORDERS, RECIPES, STOCK_MOVES, TEMP_READINGS } from "./seed";
import { adjustment, applyPicks, bestUnit, countSheet, countTo, countValue, cycleDue, excursions, expiryState, fefoPick, fromBase, missingReadings, onHand, receiveAgainstPo, receiveTransfer, reorderNeed, stockCard, StockError, toBase, transferDiscrepancy, value, variances, wrongStorage } from "./stores";

const rice = ITEMS.find((i) => i.id === "it-rice")!;
const mv = (qty: number, unitCost: number, at: string): StockMove => ({ id: at, itemId: "x", warehouseId: "w", kind: qty > 0 ? "receive" : "issue", qty, unitCost, at });

describe("units", () => {
  it("converts purchase units to base and back", () => {
    expect(toBase(rice, 2, "شيكارة 25")).toBe(50000);
    expect(fromBase(rice, 2500, "kg")).toBe(2.5);
    expect(toBase(rice, 7, "g")).toBe(7);
    expect(() => toBase(rice, 1, "box")).toThrow(StockError);
    expect(bestUnit(rice, 50000)).toEqual({ qty: 2, unit: "شيكارة 25" });
    expect(bestUnit(rice, 400)).toEqual({ qty: 400, unit: "g" });
  });
});

describe("batches & FEFO", () => {
  it("expiry states", () => {
    expect(expiryState({ expiresAt: "2026-12-11" }, DEMO_TODAY, 3)).toBe("expired");
    expect(expiryState({ expiresAt: "2026-12-14" }, DEMO_TODAY, 3)).toBe("near");
    expect(expiryState({ expiresAt: "2026-12-30" }, DEMO_TODAY, 3)).toBe("ok");
    expect(expiryState({ expiresAt: null }, DEMO_TODAY, 3)).toBe("none");
  });
  it("picks the first-expiring batch first and reports shortfall", () => {
    const p = fefoPick(BATCHES, "it-chicken", "wh-zamalek", 8000, DEMO_TODAY);
    expect(p.picks).toEqual([{ batchId: "bt-1", qty: 6000, unitCost: 16 }, { batchId: "bt-2", qty: 2000, unitCost: 16.5 }]);
    expect(p.short).toBe(0);
    expect(fefoPick(BATCHES, "it-chicken", "wh-zamalek", 20000, DEMO_TODAY).short).toBe(4000);
    // the expired Maadi tomatoes are skipped
    expect(fefoPick(BATCHES, "it-tomato", "wh-maadi", 100, DEMO_TODAY).short).toBe(100);
    const after = applyPicks(BATCHES, p.picks);
    expect(after.find((b) => b.id === "bt-1")!.qty).toBe(0);
    expect(() => applyPicks(BATCHES, [{ batchId: "bt-1", qty: 999999 }])).toThrow();
  });
});

describe("valuation", () => {
  const moves = [mv(100, 10, "1"), mv(100, 20, "2"), mv(-150, 0, "3")];
  it("FIFO consumes the oldest layer", () => {
    expect(value(moves, "fifo")).toMatchObject({ onHand: 50, value: 1000, cogs: 2000, unitCost: 20 });
  });
  it("weighted average keeps one moving cost", () => {
    expect(value(moves, "wac")).toMatchObject({ onHand: 50, value: 750, cogs: 2250, unitCost: 15 });
  });
  it("both methods conserve total cost (cogs + closing = purchases)", () => {
    const ms = STOCK_MOVES.filter((m) => m.itemId === "it-chicken" && m.warehouseId === "wh-zamalek");
    const bought = Math.round(ms.filter((m) => m.qty > 0).reduce((a, m) => a + m.qty * m.unitCost, 0));
    for (const method of ["fifo", "wac"] as const) {
      const v = value(ms, method);
      if (v.onHand >= 0) expect(Math.abs(v.cogs + v.value - bought)).toBeLessThanOrEqual(2);
    }
  });
  it("issue beyond stock goes negative at the last cost", () => {
    expect(value([mv(10, 5, "1"), mv(-15, 0, "2")], "fifo")).toMatchObject({ onHand: -5, cogs: 75 });
  });
  it("stock card running balance", () => {
    const card = stockCard(STOCK_MOVES, "it-rice", "wh-zamalek");
    expect(card[card.length - 1].balance).toBeCloseTo(onHand(STOCK_MOVES, "it-rice", "wh-zamalek"));
  });
});

describe("par, counts, adjustments", () => {
  it("reorder need", () => {
    expect(reorderNeed(rice, "wh-zamalek", 0)).toEqual({ state: "out", orderQty: 40000 });
    expect(reorderNeed(rice, "wh-zamalek", 10000)).toEqual({ state: "below_rop", orderQty: 30000 });
    expect(reorderNeed(rice, "wh-zamalek", 30000).state).toBe("below_par");
    expect(reorderNeed(rice, "wh-zamalek", 70000).state).toBe("over");
  });
  const count: StockCount = { id: "c", warehouseId: "w", mode: "blind", state: "counting", at: "t", lines: [{ itemId: "a", expected: 1000, counted: 900, unitCost: 10 }, { itemId: "b", expected: 50, counted: 50, unitCost: 100 }, { itemId: "c", expected: 0, counted: 5, unitCost: 2 }] };
  it("blind sheet hides expected until approved", () => {
    expect(countSheet(count).every((l) => l.expected === null)).toBe(true);
    expect(countSheet({ ...count, state: "approved" })[0].expected).toBe(1000);
    expect(countSheet({ ...count, mode: "full" })[0].expected).toBe(1000);
  });
  it("variances, flags and value", () => {
    const v = variances(count, { pctAbove: 5, valueAbove: 50000 });
    expect(v[0]).toMatchObject({ diff: -100, value: -1000, pct: -10, flagged: true });
    expect(v[1].flagged).toBe(false);
    expect(v[2].pct).toBe(100);
    expect(countValue(v)).toBe(-990);
  });
  it("count state machine requires every line", () => {
    expect(() => countTo({ ...count, lines: [{ ...count.lines[0], counted: null }] }, "submitted")).toThrow();
    expect(countTo(count, "submitted").state).toBe("submitted");
    expect(() => countTo(count, "posted")).toThrow();
  });
  it("cycle count picks A items first", () => {
    const due = cycleDue([{ itemId: "a", annualValue: 900, lastCounted: "2026-12-01" }, { itemId: "b", annualValue: 80, lastCounted: "2026-12-11" }, { itemId: "c", annualValue: 20, lastCounted: null }], DEMO_TODAY, 5);
    expect(due).toEqual(["a", "c"]);
  });
  it("adjustments need a reason and approval above the limit", () => {
    expect(() => adjustment({ id: "1", itemId: "a", warehouseId: "w", qty: -5, unitCost: 10, reason: "because", at: "t" }, { approvalAbove: 1000 })).toThrow(/reason/);
    expect(() => adjustment({ id: "1", itemId: "a", warehouseId: "w", qty: -500, unitCost: 10, reason: "damage", at: "t" }, { approvalAbove: 1000 })).toThrow(/approval/);
    expect(adjustment({ id: "1", itemId: "a", warehouseId: "w", qty: -500, unitCost: 10, reason: "damage", at: "t" }, { approvalAbove: 1000, approvedBy: "m" }).kind).toBe("adjust");
  });
});

describe("receiving & transfers", () => {
  it("checks a delivery against its PO", () => {
    const po = PURCHASE_ORDERS[0];
    const r = receiveAgainstPo(po, [{ itemId: "it-chicken", qty: 19500, unitPrice: 16 }, { itemId: "it-tomato", qty: 15000, unitPrice: 2.1 }], { qtyTolerancePct: 5, priceTolerancePct: 3 });
    expect(r.lines.find((l) => l.itemId === "it-chicken")).toMatchObject({ status: "ok", priceStatus: "ok", blocked: false });
    expect(r.lines.find((l) => l.itemId === "it-tomato")).toMatchObject({ status: "short", priceStatus: "up", blocked: true });
    expect(r.lines.find((l) => l.itemId === "it-onion")!.status).toBe("short");
    expect(r.blocked).toBe(true);
    const full = receiveAgainstPo(po, po.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })), { qtyTolerancePct: 5, priceTolerancePct: 3 });
    expect(full.poState).toBe("received");
    const part = receiveAgainstPo(po, [{ itemId: "it-chicken", qty: 20000, unitPrice: 16 }], { qtyTolerancePct: 5, priceTolerancePct: 3 });
    expect(part.poState).toBe("partial");
    expect(receiveAgainstPo(po, [{ itemId: "it-beef", qty: 1, unitPrice: 1 }], { qtyTolerancePct: 5, priceTolerancePct: 3 }).lines[0].status).toBe("not_ordered");
  });
  it("transfer discrepancies", () => {
    const t = receiveTransfer({ id: "t", from: "a", to: "b", state: "dispatched", lines: [{ itemId: "x", sent: 10, received: null }, { itemId: "y", sent: 5, received: null }] }, { x: 10, y: 4 });
    expect(t.state).toBe("disputed");
    expect(transferDiscrepancy(t)).toEqual([{ itemId: "y", diff: -1 }]);
    expect(() => receiveTransfer(t, {})).toThrow();
  });
});

describe("temperature", () => {
  it("finds the chiller failure as one critical excursion", () => {
    const ex = excursions(TEMP_READINGS);
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ warehouseId: "wh-zamalek", zone: "chilled", readings: 3, minutes: 240, critical: true, worst: 10 });
  });
  it("missing readings and wrong storage", () => {
    expect(missingReadings(TEMP_READINGS, [{ warehouseId: "wh-zamalek", zone: "chilled" }, { warehouseId: "wh-maadi", zone: "chilled" }], `${DEMO_TODAY}T01:00:00Z`, 4).map((z) => z.warehouseId)).toEqual(["wh-maadi"]);
    expect(wrongStorage({ storage: "chilled" }, ["dry"])).toBe(true);
  });
});

describe("recipe formulas", () => {
  const items = indexItems(ITEMS), recipes = indexRecipes(RECIPES);
  it("yield", () => {
    expect(apQty(85, 0.85)).toBe(100);
    expect(() => apQty(1, 0)).toThrow(RecipeError);
    expect(yieldFromTest(1000, 700)).toBe(0.7);
  });
  it("sub-recipe cost per gram feeds the dish", () => {
    const sauce = batchCost("rc-sauce", items, recipes);
    // 1100/0.9×2 + 150/0.85×1.5 + 30/0.8×8 + 50×0.8 + 5×30
    expect(sauce).toBeCloseTo(1100 / 0.9 * 2 + 150 / 0.85 * 1.5 + 30 / 0.8 * 8 + 40 + 150, 6);
    const koshary = portionCost("rc-koshary", items, recipes);
    const manual = 120 * 4.2 + 60 * 6 + 80 * 3.5 + (sauce / 1000) * 150 + (batchCost("rc-crispy", items, recipes) / 300) * 30 + 10 * 0.8;
    expect(koshary).toBe(Math.round(manual));
    expect(portionCost("rc-koshary", items, recipes, "takeaway")).toBe(koshary + 400);
  });
  it("cycles are refused", () => {
    const bad = indexRecipes([...RECIPES, { id: "x", name: { ar: "x", en: "x" }, sub: true, yieldQty: 1, lines: [{ ref: { kind: "recipe", id: "y" }, qty: 1 }] }, { id: "y", name: { ar: "y", en: "y" }, sub: true, yieldQty: 1, lines: [{ ref: { kind: "recipe", id: "x" }, qty: 1 }] }]);
    expect(() => batchCost("x", items, bad)).toThrow(/cycle/);
  });
  it("food cost % and price suggestion", () => {
    expect(foodCostPct(3000, 11400, 0.14)).toBeCloseTo(30, 6);
    const s = suggestPrice(2100, { targetPct: 30, vatRate: 0.14, pricesIncludeVat: true });
    expect(s.exVat).toBe(7000);
    expect(s.inclVat).toBe(7980);
    expect(s.rounded).toBe(8000);
    expect(s.achievedPct).toBeLessThanOrEqual(30);
    expect(suggestPrice(2100, { targetPct: 30, vatRate: 0.14, pricesIncludeVat: true, charm: "9" }).rounded).toBe(8900);
    expect(suggestPrice(2100, { targetPct: 30, vatRate: 0.14, pricesIncludeVat: true, charm: "5" }).rounded).toBe(8500);
    expect(() => suggestPrice(1, { targetPct: 0, vatRate: 0.14, pricesIncludeVat: true })).toThrow();
  });
  it("roll-up finds dishes through sub-recipes", () => {
    expect(usedBy({ kind: "item", id: "it-tahini" }, recipes).sort()).toEqual(["rc-kofta", "rc-shawarma", "rc-tahini"]);
    const r = rollUp("it-onion", 3, items, recipes);
    expect(r.map((x) => x.recipeId).sort()).toEqual(["rc-kofta", "rc-koshary"]);
    expect(r.every((x) => x.delta > 0)).toBe(true);
  });
  it("explode and actual vs theoretical", () => {
    const e = explode("rc-shawarma", 10, items, recipes);
    expect(e.get("it-chicken")).toBeCloseTo((180 / 0.92) * 10, 6);
    expect(e.get("it-tahini")).toBeCloseTo((250 / 500) * 40 * 10, 6);
    const avt = actualVsTheoretical({ sales: { "rc-fries": 100 }, opening: { "it-potato": 50000 }, purchases: { "it-potato": 20000 }, closing: { "it-potato": 35000 }, items, recipes, flagPct: 8 });
    const p = avt.find((r) => r.itemId === "it-potato")!;
    expect(p.theoretical).toBeCloseTo(31250, 6);
    expect(p.actual).toBe(35000);
    expect(p.flagged).toBe(true);
  });
  it("menu mix and scaling", () => {
    expect(menuMixFoodCost([{ cost: 3000, price: 11400, sold: 1 }, { cost: 1000, price: 11400, sold: 1 }], 0.14)).toBeCloseTo(20, 6);
    expect(scale(RECIPES[0], 2000).lines[0].qty).toBe(2200);
  });
});
