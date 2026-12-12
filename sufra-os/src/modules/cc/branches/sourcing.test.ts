import { describe, expect, it } from "vitest";
import type { SourceNode, TransferDoc } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { approversFor, budgetCheck, canMoveTransfer, etaDay, moveTransfer, nearestBranch, nextApprover, nextTransferNumber, rankSources, sourceFor, toStockLines, transferIdeas, transferUnitPrice, transferValue, variances } from "./sourcing";
import { DEFAULT_SETTINGS, mergeSettings } from "./settings";

const S = DEFAULT_SETTINGS;
const node = (id: string, kind: SourceNode["kind"], lat: number, lng: number, extra: Partial<SourceNode> = {}): SourceNode => ({ id, kind, name: id, branchId: null, supplierId: null, geo: { lat, lng }, categories: [], radiusKm: 100, leadHours: 12, cutoff: "16:00", days: [], minOrder: 0, active: true, ...extra });
const ZAM = { id: "zam", geo: { lat: 30.0626, lng: 31.2197 } };
const NODES = [
  node("ck", "central_kitchen", 30.2283, 31.4794, { categories: ["meat", "prep"] }),
  node("wh", "warehouse", 30.0601, 31.3362, { branchId: "nasr" }),
  node("veg", "supplier", 30.2235, 31.4612, { categories: ["produce"] }),
  node("meat", "supplier", 29.9792, 31.1342, { categories: ["meat"] }),
  node("alexB", "supplier", 31.2001, 29.9187, { categories: ["bakery"], radiusKm: 25 }),
  node("off", "supplier", 30.06, 31.22, { active: false }),
];
const at = new Date("2026-12-12T12:00:00+02:00"); // Saturday noon

describe("routing", () => {
  it("nearest source covering the category, inactive and out-of-radius skipped", () => {
    const meat = rankSources(ZAM, "meat", NODES, [], S, at);
    expect(meat.map((r) => r.source.id)).toEqual(["wh", "meat", "ck"]);
    expect(meat.every((r) => r.reason === "nearest")).toBe(true);
    expect(sourceFor(ZAM, "bakery", NODES, [], S, at)?.source.id).not.toBe("alexB");
    expect(rankSources(ZAM, "produce", NODES, [], S, at).some((r) => r.source.id === "off")).toBe(false);
  });
  it("a fixed rule wins with its fallbacks", () => {
    const r = rankSources(ZAM, "meat", NODES, [{ branchId: "zam", category: "meat", mode: "fixed", primary: "ck", fallbacks: ["meat"] }], S, at);
    expect(r.slice(0, 2).map((x) => [x.source.id, x.reason])).toEqual([["ck", "fixed"], ["meat", "fallback"]]);
  });
  it("a '*' rule in cheapest mode ranks by price", () => {
    const r = rankSources(ZAM, "meat", NODES, [{ branchId: "zam", category: "*", mode: "cheapest", primary: null, fallbacks: [] }], S, at, (n) => ({ ck: 90, meat: 120, wh: 200 })[n.id] ?? null);
    expect(r[0].source.id).toBe("ck");
    expect(r[0].reason).toBe("cheapest");
  });
  it("never sources a branch from itself", () => {
    expect(rankSources({ id: "nasr", geo: { lat: 30.0566, lng: 31.3301 } }, "dry", NODES, [], S, at).some((r) => r.source.id === "wh")).toBe(false);
  });
  it("ETA respects the cut-off, lead time and delivery days", () => {
    expect(etaDay({ cutoff: "16:00", leadHours: 12, days: [] }, at)).toBe("2026-12-12");
    expect(etaDay({ cutoff: "10:00", leadHours: 24, days: [] }, at)).toBe("2026-12-14");
    expect(etaDay({ cutoff: "16:00", leadHours: 0, days: [1] }, at)).toBe("2026-12-14");
  });
  it("nearest branch to an address", () => {
    const n = nearestBranch({ lat: 30.05, lng: 31.34 }, [{ id: "zam", geo: ZAM.geo }, { id: "nasr", geo: { lat: 30.0566, lng: 31.3301 } }, { id: "x", geo: null }]);
    expect(n?.branch.id).toBe("nasr");
  });
});

const doc = (status: TransferDoc["status"], cost = 100, qty = 10): TransferDoc => ({ number: "TR-0001", fromBranchId: "nasr", toBranchId: "zam", fromLocationId: null, toLocationId: null, lines: [{ itemId: "i", name: "طماطم", unit: "kg", qty, sentQty: null, receivedQty: null, unitCost: major(cost) }], status, reason: "", needBy: null, history: [] });

describe("transfers", () => {
  it("numbers and values documents", () => {
    expect(nextTransferNumber(["TR-0003", "TR-0010"])).toBe("TR-0011");
    expect(transferValue(doc("draft").lines)).toBe(major(1000));
    expect(transferUnitPrice(major(10), mergeSettings({ sourcing: { transferPricing: "cost_plus", transferMarkupBp: 500 } }))).toBe(major("10.5"));
  });
  it("state machine with actors and the HQ threshold", () => {
    expect(canMoveTransfer(doc("draft"), "requested", "to", S).ok).toBe(true);
    expect(canMoveTransfer(doc("draft"), "received", "to", S).ok).toBe(false);
    expect(canMoveTransfer(doc("requested"), "approved", "to", S).ok).toBe(false);
    expect(canMoveTransfer(doc("requested"), "approved", "from", S).ok).toBe(true);
    expect(canMoveTransfer(doc("requested", 1000), "approved", "from", S).ok).toBe(false);
    expect(canMoveTransfer(doc("requested", 1000), "approved", "hq", S).ok).toBe(true);
    expect(canMoveTransfer(doc("approved"), "dispatched", "from", S).ok).toBe(false);
    expect(() => moveTransfer(doc("received"), "cancelled", "hq", "u", S, "t")).toThrow();
  });
  it("dispatch → partial receive with variances → received", () => {
    let d = doc("approved");
    d = { ...d, lines: d.lines.map((l) => ({ ...l, sentQty: 10 })) };
    d = moveTransfer(d, "dispatched", "from", "u1", S, "t1");
    d = { ...d, lines: d.lines.map((l) => ({ ...l, receivedQty: 9 })) };
    d = moveTransfer(d, "partial", "to", "u2", S, "t2", "كرتونة ناقصة");
    expect(d.history.map((h) => h.action)).toEqual(["dispatched", "partial"]);
    expect(variances(d, S)).toEqual([{ itemId: "i", name: "طماطم", sent: 10, received: 9, diff: -1, value: -major(100), alert: true }]);
    expect(toStockLines(d)[0].qty).toBe(9);
    expect(canMoveTransfer(d, "partial", "to", mergeSettings({ sourcing: { partialReceiveAllowed: false } })).ok).toBe(false);
    expect(moveTransfer(d, "received", "hq", "u3", S, "t3").status).toBe("received");
  });
});

describe("budgets & approval chains", () => {
  const budgets = [{ branchId: "zam", month: "2026-12", category: "*", amount: major(1000), spent: major(700) }, { branchId: "zam", month: "2026-12", category: "meat", amount: major(500), spent: major(490) }];
  it("category budget first, then the branch total; warn at 80%, hard stop optional", () => {
    expect(budgetCheck(budgets, "zam", "2026-12", "produce", major(50), S)).toMatchObject({ state: "ok", usedBp: 7500 });
    expect(budgetCheck(budgets, "zam", "2026-12", "produce", major(150), S).state).toBe("warn");
    expect(budgetCheck(budgets, "zam", "2026-12", "meat", major(20), S)).toMatchObject({ state: "over", blocked: false });
    expect(budgetCheck(budgets, "zam", "2026-12", "meat", major(20), mergeSettings({ sourcing: { budgetHardStop: true } })).blocked).toBe(true);
    expect(budgetCheck(budgets, "nasr", "2026-12", "meat", major(20), S).state).toBe("none");
  });
  it("approvers by tier, branch chain over org chain, next approver", () => {
    const chains = [{ branchId: null, kind: "purchase" as const, tiers: [{ above: major(15000), role: "admin" }, { above: major(2000), role: "manager" }] }, { branchId: "alex", kind: "purchase" as const, tiers: [{ above: major(1000), role: "manager" }] }];
    expect(approversFor(chains, "purchase", "zam", major(1000))).toEqual([]);
    expect(approversFor(chains, "purchase", "zam", major(20000))).toEqual(["manager", "admin"]);
    expect(approversFor(chains, "purchase", "alex", major(1500))).toEqual(["manager"]);
    expect(nextApprover(["manager", "admin"], ["manager"])).toBe("admin");
    expect(nextApprover(["manager"], ["manager"])).toBeNull();
  });
});

describe("transfer suggestions", () => {
  it("moves surplus from the nearest overstocked branch to the short one", () => {
    const geo = { zam: { lat: 30.0626, lng: 31.2197 }, nasr: { lat: 30.0566, lng: 31.3301 }, alex: { lat: 31.2156, lng: 29.9553 } };
    const ideas = transferIdeas([
      { branchId: "zam", itemId: "chk", name: "فراخ", unit: "kg", qty: 260, daily: 18, unitCost: major(95) },
      { branchId: "nasr", itemId: "chk", name: "فراخ", unit: "kg", qty: 70, daily: 20, unitCost: major(95) },
      { branchId: "alex", itemId: "chk", name: "فراخ", unit: "kg", qty: 12, daily: 11, unitCost: major(95) },
    ], geo, S);
    expect(ideas).toHaveLength(1);
    expect(ideas[0]).toMatchObject({ fromBranchId: "zam", toBranchId: "alex", qty: 80 });
    expect(ideas[0].coverAfter).toBeGreaterThan(ideas[0].coverBefore);
  });
});
