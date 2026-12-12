import { describe, expect, it } from "vitest";
import type { RuleLayer } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { branchPrice, canOverride, cashState, checkValue, deliveryVerdict, diffRules, discountVerdict, isSoldHere, reservationVerdict, resolveRules, RULES, ruleValue, setOverride, tipSplit, voidVerdict } from "./rules";
import { ackStatus, applyPolicy } from "./hq";
import { DEFAULT_SETTINGS } from "./settings";

const layer = (scope: RuleLayer["scope"], scopeId: string, values: RuleLayer["values"], locked: RuleLayer["locked"] = [], effectiveFrom: string | null = null): RuleLayer => ({ scope, scopeId, values, locked, effectiveFrom, note: "" });
const ids = { orgId: "org", brandId: "brand", branchId: "b1" };
const T = "2026-12-12";

describe("catalogue", () => {
  it("has ≥ 10 rules covering every group the owner named", () => {
    expect(RULES.length).toBeGreaterThanOrEqual(10);
    const groups = new Set(RULES.map((r) => r.group));
    for (const g of ["pricing", "menu", "discount", "void", "cash", "checklist", "delivery", "reservation", "tip"]) expect(groups.has(g as never)).toBe(true);
    for (const r of RULES) expect(checkValue(r.key, r.default)).toBeNull();
  });
  it("checks values against the rule's type and bounds", () => {
    expect(checkValue("discount.maxBp", 20000)).not.toBeNull();
    expect(checkValue("tip.mode", "random")).not.toBeNull();
    expect(checkValue("tip.allowed", 1)).not.toBeNull();
    expect(checkValue("menu.hiddenItems", ["x"])).toBeNull();
  });
});

describe("inheritance with HQ locks", () => {
  const layers = [
    layer("org", "org", { "discount.maxBp": 1500, "delivery.radiusKm": 6 }, ["discount.maxBp"]),
    layer("brand", "brand", { "delivery.radiusKm": 5, "reservation.maxParty": 8 }),
    layer("branch", "b1", { "discount.maxBp": 3000, "delivery.radiusKm": 8 }),
    layer("branch", "b1", { "price.adjustBp": -300 }, [], "2027-01-01"),
    layer("branch", "other", { "delivery.radiusKm": 99 }),
  ];
  const r = resolveRules(layers, ids, T);
  it("branch beats brand beats org beats default", () => {
    expect(r.get("delivery.radiusKm")).toMatchObject({ value: 8, source: "branch" });
    expect(r.get("reservation.maxParty")).toMatchObject({ value: 8, source: "brand" });
    expect(r.get("tip.allowed")).toMatchObject({ value: true, source: "default" });
  });
  it("a locked key ignores the branch override and reports it", () => {
    expect(r.get("discount.maxBp")).toMatchObject({ value: 1500, source: "org", locked: true, lockedBy: "org", ignoredOverride: true });
    expect(canOverride(r, "discount.maxBp", "branch")).toBe(false);
    expect(canOverride(r, "discount.maxBp", "org")).toBe(true);
  });
  it("future-dated layers wait for their day", () => {
    expect(ruleValue(r, "price.adjustBp")).toBe(0);
    expect(ruleValue(resolveRules(layers, ids, "2027-01-02"), "price.adjustBp")).toBe(-300);
  });
  it("setOverride refuses locked keys and bad values, clears with undefined", () => {
    const l = layer("branch", "b1", { "delivery.fee": major(20) });
    expect(setOverride(l, "discount.maxBp", 500, r).ok).toBe(false);
    expect(setOverride(l, "delivery.radiusKm", 999, r).ok).toBe(false);
    const ok = setOverride(l, "delivery.fee", undefined, r);
    expect(ok.ok && ok.layer.values).toEqual({});
  });
  it("diff shows where branches differ", () => {
    const d = diffRules([{ branchId: "b1", rules: r }, { branchId: "other", rules: resolveRules(layers, { ...ids, branchId: "other" }, T) }]);
    expect(d.find((x) => x.key === "delivery.radiusKm")!.differs).toBe(true);
    expect(d.find((x) => x.key === "discount.maxBp")!.differs).toBe(false);
  });
});

describe("rule checks", () => {
  const r = resolveRules([layer("branch", "b1", { "price.adjustBp": 500, "price.roundTo": 5, "menu.hiddenCategories": ["grill"], "tip.houseShareBp": 1000 })], ids, T);
  it("branch price adjusts then rounds", () => {
    expect(branchPrice(major(100), r)).toBe(major(105));
    expect(branchPrice(major(98), r)).toBe(major(105)); // 102.9 → 105
    expect(branchPrice(major(100), resolveRules([], ids, T))).toBe(major(100));
  });
  it("menu availability", () => {
    expect(isSoldHere(r, { id: "i1", categoryId: "grill" })).toBe(false);
    expect(isSoldHere(r, { id: "i1", categoryId: "salads" })).toBe(true);
  });
  it("discount, void, cash, delivery, reservation verdicts", () => {
    expect(discountVerdict(r, 1000, "عميل دائم")).toEqual({ ok: true });
    expect(discountVerdict(r, 2000, "عميل دائم")).toMatchObject({ ok: false, needs: "approval" });
    expect(discountVerdict(r, 500, "صاحبي")).toMatchObject({ ok: false, needs: "denied" });
    expect(voidVerdict(r, major(100), 0)).toEqual({ ok: true });
    expect(voidVerdict(r, major(200), 0)).toMatchObject({ needs: "approval" });
    expect(voidVerdict(r, major(10), 5)).toMatchObject({ needs: "approval" });
    expect(cashState(r, major(10000))).toBe("ok");
    expect(cashState(r, major(16000))).toBe("drop");
    expect(cashState(r, major(21000))).toBe("over");
    expect(deliveryVerdict(r, 7, major(500))).toMatchObject({ ok: false });
    expect(deliveryVerdict(r, 3, major(100))).toMatchObject({ ok: false });
    expect(deliveryVerdict(r, 3, major(200))).toEqual({ ok: true, fee: major(25) });
    expect(reservationVerdict(r, 10, 120)).toEqual({ ok: true, deposit: 10 * major(100) });
    expect(reservationVerdict(r, 4, 30)).toMatchObject({ ok: false, needs: "denied", deposit: 0 });
    expect(reservationVerdict(r, 20, 600)).toMatchObject({ ok: false, needs: "approval" });
  });
  it("tips: house share first, pooled shares add up exactly", () => {
    const split = tipSplit(r, major(100), "w1", ["w1", "w2", "w3"]);
    expect(split.house).toBe(major(10));
    expect(Object.values(split).reduce((a, b) => a + b, 0)).toBe(major(100));
    expect(tipSplit(resolveRules([layer("branch", "b1", { "tip.mode": "individual" })], ids, T), major(50), "w1", ["w1", "w2"])).toEqual({ w1: major(50) });
    expect(tipSplit(resolveRules([layer("branch", "b1", { "tip.allowed": false })], ids, T), major(50), "w1", [])).toEqual({});
  });
});

describe("policy push", () => {
  it("locked push goes on the org layer and wipes branch overrides of those keys", () => {
    const layers = [layer("org", "org", {}), layer("branch", "b1", { "discount.maxBp": 3000, "delivery.fee": 1 })];
    const out = applyPolicy({ title: "", values: { "discount.maxBp": 1000 }, lock: true, branchIds: [], note: "", pushedAt: null, acks: {} }, layers, "org", ["b1", "b2"]);
    const r = resolveRules(out, ids, T);
    expect(r.get("discount.maxBp")).toMatchObject({ value: 1000, locked: true, ignoredOverride: false });
    expect(out.find((l) => l.scope === "branch")!.values).toEqual({ "delivery.fee": 1 });
  });
  it("unlocked push writes each target branch", () => {
    const out = applyPolicy({ title: "", values: { "tip.suggestedBp": 1200 }, lock: false, branchIds: ["b2"], note: "", pushedAt: null, acks: {} }, [], "org", ["b1", "b2"]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ scope: "branch", scopeId: "b2", values: { "tip.suggestedBp": 1200 } });
  });
  it("tracks acknowledgements and overdue", () => {
    const p = { title: "", values: {}, lock: true, branchIds: [], note: "", pushedAt: "2026-12-10T10:00:00Z", acks: { b1: { at: "", by: "" } } };
    expect(ackStatus(p, ["b1", "b2"], DEFAULT_SETTINGS, Date.parse("2026-12-12T10:00:00Z"))).toEqual({ targets: 2, acked: 1, missing: ["b2"], overdue: true });
  });
});
