import { describe, expect, it } from "vitest";
import type { SourceNode, TransferDoc } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { approversFor, budgetCheck, canMoveTransfer, etaDay, planTransfer, moveTransfer, nearestBranch, nextApprover, nextTransferNumber, rankSources, sourceFor, toStockLines, transferIdeas, transferUnitPrice, transferValue, variances } from "./sourcing";
import { DEFAULT_SETTINGS, mergeSettings } from "./settings";
import { transferHtml } from "./transferPrint";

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

describe("new transfer form", () => {
  const base = { existingNumbers: ["TR-0001", "TR-0007"], chains: [{ branchId: null, kind: "transfer" as const, tiers: [{ above: 0, role: "manager" }, { above: major(5000), role: "admin" }] }], budgets: [{ branchId: "b", month: "2026-12", category: "*", amount: major(10000), spent: major(9000) }], month: "2026-12", by: "m1", at: "2026-12-12T10:00:00Z" };
  const line = (itemId: string, qty: number, cost = major(10), extra = {}) => ({ itemId, name: itemId, unit: "كجم", qty, cost, ...extra });
  it("numbers, prices, merges duplicate lines and builds the chain", () => {
    const p = planTransfer({ fromBranchId: "a", toBranchId: "b", reason: " نقص ", needBy: "2026-12-14", lines: [line("rice", 10), line("rice", 5), line("oil", 2, major(50))] }, base, S);
    expect(p.doc.number).toBe("TR-0008");
    expect(p.doc.lines.map((l) => [l.itemId, l.qty])).toEqual([["rice", 15], ["oil", 2]]);
    expect(p.value).toBe(major(250));
    expect(p.doc.reason).toBe("نقص");
    expect(p.doc.status).toBe("requested");
    expect(p.doc.history[0]).toMatchObject({ action: "requested", by: "m1" });
    expect(p.approvers).toEqual(["manager"]);
    expect(p.problems).toEqual([]);
    const big = planTransfer({ fromBranchId: "a", toBranchId: "c", reason: "", needBy: null, lines: [line("beef", 100, major(80))] }, base, S);
    expect(big.approvers).toEqual(["manager", "admin"]);
    expect(big.needsHq).toBe(big.value > S.sourcing.transferApprovalAbove);
  });
  it("cost plus markup when the settings say so", () => {
    const s = mergeSettings({ sourcing: { ...S.sourcing, transferPricing: "cost_plus", transferMarkupBp: 1000 } });
    expect(planTransfer({ fromBranchId: "a", toBranchId: "c", reason: "", needBy: null, lines: [line("rice", 1, major(100))] }, base, s).doc.lines[0].unitCost).toBe(major(110));
  });
  it("refuses bad forms and warns on stock and budget", () => {
    expect(planTransfer({ fromBranchId: "a", toBranchId: "a", reason: "", needBy: null, lines: [] }, base, S).problems.map((x) => x.en)).toEqual(["From and to are the same branch", "Add at least one line"]);
    expect(planTransfer({ fromBranchId: "a", toBranchId: "c", reason: "", needBy: null, lines: [line("rice", 0)] }, base, S).problems).toHaveLength(1);
    const w = planTransfer({ fromBranchId: "a", toBranchId: "b", reason: "", needBy: null, lines: [line("rice", 80, major(10), { onHand: 50 })] }, base, S);
    expect(w.warnings.map((x) => x.en)).toEqual(["rice: asking 80, the branch holds 50", "Receiving budget reaches 98%"]);
    const hard = mergeSettings({ sourcing: { ...S.sourcing, budgetHardStop: true } });
    expect(planTransfer({ fromBranchId: "a", toBranchId: "b", reason: "", needBy: null, lines: [line("rice", 200)] }, base, hard).budget.blocked).toBe(true);
    expect(planTransfer({ fromBranchId: "a", toBranchId: "b", reason: "", needBy: null, lines: [line("rice", 1)] }, { ...base, status: "draft" }, S).doc.status).toBe("draft");
  });
  it("prints a full transfer document, escaped", () => {
    const p = planTransfer({ fromBranchId: "a", toBranchId: "b", reason: "<script>x</script>", needBy: null, lines: [line("rice", 3)] }, base, S);
    const html = transferHtml(p.doc, { company: "سُفرة", branchName: (id) => `فرع ${id}`, money: (u) => String(u / 100000), approvers: ["مدير الفرع"], needsHq: true, statusLabel: (s) => s, who: () => "مدير", printedAt: "2026-12-12" });
    expect(html).toContain("TR-0008");
    expect(html).toContain("فرع a");
    expect(html).toContain("مدير الفرع ثم الإدارة");
    expect(html).toContain("المستلِم");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;script&gt;");
  });
});
