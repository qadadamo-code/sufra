import { describe, expect, it } from "vitest";
import { build } from "./data";
import { isBalanced } from "./finance";
import { DEMO_TODAY } from "./seed";
import { seedSet } from "./store";

describe("back-office screen data", () => {
  const d = build(seedSet(), DEMO_TODAY);
  it("every demo journal balances and the statements tie out", () => {
    expect(d.journals.filter((j) => j.status === "posted").every((j) => isBalanced(j.lines))).toBe(true);
    expect(d.bs.balanced).toBe(true);
    expect(d.cf.reconciles).toBe(true);
    expect(d.consolidated.mismatch).toBe(0);
  });
  it("the smart layer has something to say on the demo data", () => {
    const kinds = new Set(d.alerts.map((a) => a.kind));
    for (const k of ["fraud_pattern", "food_cost_drift", "expiry_push", "temperature", "custody_overdue", "backup_stale", "eta_not_ready"]) expect(kinds.has(k as never), k).toBe(true);
    expect(d.alerts[0].severity).toBe("critical");
  });
  it("dishes cost between 15% and 45% of their price", () => {
    for (const x of d.dishes) {
      expect(x.fc, x.recipe.id).toBeGreaterThan(15);
      expect(x.fc, x.recipe.id).toBeLessThan(45);
    }
  });
  it("stored settings change what the screens compute", () => {
    const off = build({ ...seedSet(), settings: [{ key: "ai.enabled", scope: "org", scopeId: "org-demo", value: false }] }, DEMO_TODAY);
    expect(off.alerts).toEqual([]);
    const cheap = build({ ...seedSet(), settings: [{ key: "rcp.targetFoodCostPct", scope: "org", scopeId: "org-demo", value: 40 }] }, DEMO_TODAY);
    expect(cheap.dishes[0].suggested.rounded).toBeLessThan(d.dishes[0].suggested.rounded);
  });
  it("an empty back office builds without throwing", () => {
    const e = build({ ...seedSet(), branches: [], warehouses: [], items: [], recipes: [], batches: [], stockMoves: [], tempReadings: [], purchaseOrders: [], journals: [], budget: [], drawers: [], custody: [], safeMoves: [], deposits: [], backups: [] }, DEMO_TODAY);
    expect(e.stock).toEqual([]);
    expect(e.bs.balanced).toBe(true);
  });
});
