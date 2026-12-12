import { describe, expect, it } from "vitest";
import { major, type Units } from "@/lib/money";
import { buildPreset } from "@/modules/onboarding/presets";
import { cashRound, expectedCashEgp, fxNeeded, fxTender, hoursFromPunches, openItemProblem, poolTips, roundingStepFor, staffMealCheck, zTill } from "./tillRules";

const E = (n: number) => major(n);
describe("cash rounding", () => {
  it("per method step, nearest/down/up", () => {
    const pos = buildPreset("casual").pos;
    // off by default (no surprise for a running restaurant), then per method
    expect(roundingStepFor(pos, "cash")).toBe(0);
    expect(roundingStepFor({ ...pos, roundingByMethod: { cash: 0.5 } }, "cash")).toBe(0.5);
    expect(roundingStepFor({ ...pos, rounding: 1 }, "cash")).toBe(1);
    expect(roundingStepFor({ ...pos, roundingByMethod: { cash: 0.5 } }, "card")).toBe(0);
    expect(cashRound(E(186.6), 0.5)).toEqual({ pay: E(186.5), rounding: -E(0.1) });
    expect(cashRound(E(186.6), 1, "up")).toEqual({ pay: E(187), rounding: E(0.4) });
    expect(cashRound(E(186.6), 5, "down")).toEqual({ pay: E(185), rounding: -E(1.6) });
    expect(cashRound(E(2), 5, "nearest").pay).toBe(E(5));
    expect(cashRound(E(186.6), 0)).toEqual({ pay: E(186.6), rounding: 0 });
  });
});
describe("foreign currency", () => {
  const usd = { code: "USD", name: "دولار", rate: 50 };
  it("change in EGP, whole piastres", () => {
    expect(fxTender(E(186.6), 10, usd)).toEqual({ egp: E(500), applied: E(186.6), change: E(313.4) });
    expect(fxTender(E(600), 10, usd)).toEqual({ egp: E(500), applied: E(500), change: 0 });
    expect(fxNeeded(E(186.6), usd)).toBe(3.74);
    expect(() => fxTender(E(1), 0, usd)).toThrow();
  });
  it("Z per currency and expected EGP drawer", () => {
    const t = zTill([
      { kind: "sale", payments: [{ method: "cash", amount: E(186.6), currency: "USD", fxAmount: 10, fxRate: 50, tendered: E(500) }, { method: "cash", amount: E(100), rounding: -E(0.1) }] },
      { kind: "sale", payments: [{ method: "cash", amount: E(50), currency: "USD", fxAmount: 1, fxRate: 50, tendered: E(50) }] },
      { kind: "return", payments: [{ method: "cash", amount: -E(10), rounding: E(0.2) }] },
    ]);
    expect(t.byCurrency.USD).toEqual({ amount: 11, egp: E(550), count: 2 });
    expect(t.cashRounding).toBe(-E(0.3));
    expect(t.fxEgpOut).toBe(E(550));
    expect(expectedCashEgp(E(1000) as Units, t)).toBe(E(449.7));
  });
});
describe("tip pooling", () => {
  const w = [
    { id: "a", name: "A", role: "waiter", hours: 8 },
    { id: "b", name: "B", role: "waiter", hours: 4 },
    { id: "c", name: "C", role: "chef", hours: 8 },
    { id: "d", name: "D", role: "cashier", hours: 0 },
  ];
  const cfg = buildPreset("casual").pos.tips;
  it("equal, hours × role, points, house cut, piastres add up", () => {
    const eq = poolTips(E(100), w, { ...cfg, pooling: "equal" });
    expect(eq.payouts.map((p) => p.amount)).toEqual([E(25), E(25), E(25), E(25)]);
    const hrs = poolTips(E(100), w, { ...cfg, pooling: "hours", roleShares: { waiter: 1, chef: 1 } });
    expect(hrs.payouts.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(hrs.payouts.map((p) => p.amount)).toEqual([E(40), E(20), E(40)]);
    const pts = poolTips(E(10), w, { ...cfg, pooling: "points", roleShares: { waiter: 3, chef: 2, cashier: 1 }, houseCutPct: 10 });
    expect(pts.house).toBe(E(1));
    expect(pts.payouts.reduce((a, p) => a + p.amount, 0) + pts.house).toBe(E(10));
    const only = poolTips(E(100), w, { ...cfg, pooling: "equal", roles: ["chef"] });
    expect(only.payouts).toHaveLength(1);
    expect(poolTips(E(1), w, { ...cfg, pooling: "none" }).payouts.every((p) => p.amount === 0)).toBe(true);
  });
  it("hours from punches, open punch runs to the end", () => {
    const h = hoursFromPunches([
      { membershipId: "a", at: "2026-01-01T08:00:00Z", kind: "in" },
      { membershipId: "a", at: "2026-01-01T12:30:00Z", kind: "out" },
      { membershipId: "b", at: "2026-01-01T14:00:00Z", kind: "in" },
    ], "2026-01-01T00:00:00Z", "2026-01-01T16:00:00Z");
    expect(h.get("a")).toBe(4.5);
    expect(h.get("b")).toBe(2);
  });
});
describe("staff meal limits", () => {
  const cfg = buildPreset("casual").pos.staffMeals;
  it("within, over day → manager, block mode, personal", () => {
    expect(staffMealCheck(cfg, { shift: 0 as Units, day: E(100), month: E(200) }, E(150), null).ok).toBe(true);
    const r = staffMealCheck(cfg, { shift: 0 as Units, day: E(250), month: E(200) }, E(100), null);
    expect(r).toMatchObject({ ok: false, needsApproval: true });
    expect(r.over[0]).toEqual({ limit: "day", by: E(50) });
    expect(staffMealCheck({ ...cfg, overLimit: "block" }, { shift: 0 as Units, day: E(250), month: 0 as Units }, E(100), null).needsApproval).toBe(false);
    expect(staffMealCheck({ ...cfg, perShiftLimit: 50 }, { shift: E(40), day: 0 as Units, month: 0 as Units }, E(20), null).over[0].limit).toBe("shift");
    expect(staffMealCheck(cfg, { shift: 0 as Units, day: 0 as Units, month: 0 as Units }, E(20), E(10)).over[0]).toEqual({ limit: "personal", by: E(10) });
  });
});
describe("open-price items", () => {
  it("needs the setting, a price and a note", () => {
    const p = buildPreset("bakery");
    expect(openItemProblem(p, E(10), "تورتة عيد ميلاد")).toBeNull();
    expect(openItemProblem(p, 0 as Units, "x x")).toBe("price");
    expect(openItemProblem(p, E(10), "")).toBe("note");
    expect(openItemProblem({ ...p, notes: { ...p.notes, requireNoteForOpenItem: false } }, E(10), "")).toBeNull();
    expect(openItemProblem(buildPreset("casual"), E(10), "note")).toBe("disabled");
  });
});
