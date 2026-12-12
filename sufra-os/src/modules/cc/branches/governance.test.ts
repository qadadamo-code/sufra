import { describe, expect, it } from "vitest";
import type { BranchDoc, RuleLayer } from "@/data/branchTypes";
import { applyRequest, changedKeys, isLiveLayer, needsApproval, overrideNotices, prunable, type OverrideRequest } from "./governance";
import { readState } from "./docs";
import { DEFAULT_SETTINGS } from "./settings";

const S = DEFAULT_SETTINGS;
const layer = (values: RuleLayer["values"], locked: RuleLayer["locked"] = []): RuleLayer => ({ scope: "branch", scopeId: "b1", values, locked, effectiveFrom: null, note: "" });
const doc = (p: Partial<BranchDoc>): BranchDoc => ({ id: "x", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", restaurantId: "r", kind: "rules", branchId: "b1", code: "", name: "", status: "active", date: null, amount: 0, data: {}, createdBy: null, ...p });

describe("branch overrides need approval", () => {
  it("only branch scope, only below HQ, only when the setting is on", () => {
    const on = { ...S, rules: { ...S.rules, overrideNeedsApproval: true } };
    expect(needsApproval(on, "branch", false)).toBe(true);
    expect(needsApproval(on, "branch", true)).toBe(false);
    expect(needsApproval(on, "org", false)).toBe(false);
    expect(needsApproval({ ...S, rules: { ...S.rules, overrideNeedsApproval: false } }, "branch", false)).toBe(false);
  });
  it("lists the changed keys, values and locks", () => {
    expect(changedKeys(layer({ "discount.maxBp": 1000 }), layer({ "discount.maxBp": 1500, "void.maxCountPerShift": 3 }))).toEqual(["discount.maxBp", "void.maxCountPerShift"]);
    expect(changedKeys(layer({ "discount.maxBp": 1000 }), layer({ "discount.maxBp": 1000 }, ["discount.maxBp"]))).toEqual(["discount.maxBp"]);
    expect(changedKeys(null, layer({}))).toEqual([]);
  });
  it("requests stay out of the rule book until approved", () => {
    const st = readState([
      doc({ id: "live", code: "rules:branch:b1:now", data: layer({ "discount.maxBp": 1000 }) as never }),
      doc({ id: "req", code: "rules:branch:b1:pending", status: "pending", data: { ...layer({ "discount.maxBp": 3000 }), request: { by: "m", byName: "Mgr", at: "2026-01-02T00:00:00Z", keys: ["discount.maxBp"] } } as never }),
      doc({ id: "old", code: "rules:branch:b1:pending", status: "rejected", data: layer({}) as never }),
    ]);
    expect(st.layers.map((l) => l.id)).toEqual(["live"]);
    expect(st.requests.map((l) => l.id)).toEqual(["req"]);
    expect(applyRequest(st.requests[0].data)).toEqual(layer({ "discount.maxBp": 3000 }));
    expect(isLiveLayer("active")).toBe(true);
    expect(isLiveLayer("pending")).toBe(false);
  });
});

describe("notify HQ when a branch overrides", () => {
  const rows = [
    { id: "a", status: "active", branchId: "b1", updatedAt: "2026-12-12T08:00:00Z", data: layer({ "discount.maxBp": 500 }) as OverrideRequest },
    { id: "b", status: "active", branchId: "b2", updatedAt: "2026-12-01T08:00:00Z", data: { ...layer({ "discount.maxBp": 500 }), scopeId: "b2" } as OverrideRequest },
    { id: "c", status: "pending", branchId: "b3", updatedAt: "2026-11-01T08:00:00Z", data: { ...layer({ "price.adjustBp": 300 }), scopeId: "b3", request: { by: "m", byName: "Mgr", at: "2026-11-01T08:00:00Z", keys: ["price.adjustBp" as const] } } },
    { id: "d", status: "active", branchId: null, updatedAt: "2026-12-12T08:00:00Z", data: { ...layer({ "discount.maxBp": 500 }), scope: "org" as const } },
  ];
  it("recent branch changes when on; waiting requests always, first", () => {
    const n = overrideNotices(rows, S, "2026-12-11T00:00:00Z");
    expect(n.map((x) => x.id)).toEqual(["c", "a"]);
    expect(n[0]).toMatchObject({ pending: true, by: "Mgr", keys: ["price.adjustBp"] });
    expect(overrideNotices(rows, { ...S, rules: { ...S.rules, notifyOnOverride: false } }, "2026-12-11T00:00:00Z").map((x) => x.id)).toEqual(["c"]);
  });
});

describe("keep history days", () => {
  const docs = [
    doc({ id: "stat-old", kind: "day-stat", date: "2025-11-30" }),
    doc({ id: "stat-new", kind: "day-stat", date: "2026-06-01" }),
    doc({ id: "wl-done", kind: "waitlist", updatedAt: "2025-10-01T10:00:00Z", data: { status: "seated" } }),
    doc({ id: "wl-waiting", kind: "waitlist", updatedAt: "2025-10-01T10:00:00Z", data: { status: "waiting" } }),
    doc({ id: "mark", kind: "table-state", updatedAt: "2025-01-01T10:00:00Z" }),
    doc({ id: "req-old", kind: "rules", status: "rejected", updatedAt: "2025-01-01T10:00:00Z" }),
    doc({ id: "rule-live", kind: "rules", status: "active", updatedAt: "2025-01-01T10:00:00Z" }),
    doc({ id: "transfer", kind: "transfer", date: "2020-01-01", status: "received" }),
  ];
  it("drops old operational rows, never live rules or documents", () => {
    expect(prunable(docs, 365, "2026-12-12").sort()).toEqual(["mark", "req-old", "stat-old", "wl-done"]);
    expect(prunable(docs, 0, "2026-12-12")).toEqual([]);
    expect(prunable(docs, 3650, "2026-12-12")).toEqual([]);
  });
});
