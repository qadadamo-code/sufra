import { describe, expect, it } from "vitest";
import { backOffice } from "./data";
import { isBalanced } from "./finance";

describe("back-office screen data", () => {
  const d = backOffice();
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
});
