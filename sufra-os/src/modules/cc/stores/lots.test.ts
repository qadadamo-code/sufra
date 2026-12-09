import { describe, expect, it } from "vitest";
import type { CcDoc } from "@/data/ccDocTypes";
import type { StockBatch, StockCount, StockItem } from "@/data/inventoryTypes";
import { binProblem, binsOf, countVariances, expiryState, fefoPick, lastDueDay, lotRows, nextDueDay, planStates, qcCheck, qcKindOf, reorderRows } from "./lots";

const batch = (id: string, expiresOn: string | null, remaining: number, receivedAt = "2026-11-01T08:00:00Z"): StockBatch => ({ id, createdAt: "", updatedAt: "", restaurantId: "r", branchId: "b", locationId: "L", itemId: "milk", lot: id, receivedAt, expiresOn, qty: remaining, remaining, poId: null });

describe("expiry & FEFO", () => {
  it("expiry states", () => {
    expect(expiryState("2026-11-09", "2026-11-10")).toBe("expired");
    expect(expiryState("2026-11-10", "2026-11-10")).toBe("today");
    expect(expiryState("2026-11-12", "2026-11-10")).toBe("soon");
    expect(expiryState("2026-11-20", "2026-11-10")).toBe("ok");
    expect(expiryState(null, "2026-11-10")).toBe("none");
  });

  it("takes the first-expiring batch first, skips expired ones and empties, says what is short", () => {
    const bs = [batch("late", "2026-11-30", 5000), batch("nodate", null, 9000), batch("soon", "2026-11-12", 2000), batch("gone", "2026-11-08", 3000), batch("empty", "2026-11-11", 0)];
    const r = fefoPick(bs, 6000, "2026-11-10");
    expect(r.picks.map((p) => [p.batch.id, p.qty])).toEqual([["soon", 2000], ["late", 4000]]);
    expect(r.short).toBe(0);
    expect(r.skippedExpired).toBe(3000);
    const all = fefoPick(bs, 20_000, "2026-11-10");
    expect(all.picks.map((p) => p.batch.id)).toEqual(["soon", "late", "nodate"]);
    expect(all.short).toBe(4000);
    expect(fefoPick(bs, 1000, "2026-11-10", { allowExpired: true }).picks[0].batch.id).toBe("gone");
  });

  it("same expiry: the one received first goes first", () => {
    const r = fefoPick([batch("b", "2026-11-20", 10, "2026-11-05T00:00:00Z"), batch("a", "2026-11-20", 10, "2026-11-02T00:00:00Z")], 15, "2026-11-10");
    expect(r.picks.map((p) => [p.batch.id, p.qty])).toEqual([["a", 10], ["b", 5]]);
  });

  it("lot rows: value at last cost, closest expiry first", () => {
    const rows = lotRows([batch("x", "2026-11-30", 1000), batch("y", "2026-11-11", 500)], new Map([["milk", { lastCost: 40 }]]), "2026-11-10");
    expect(rows.map((r) => [r.batch.id, r.state, r.left, r.value])).toEqual([["y", "soon", 1, 20_000], ["x", "ok", 20, 40_000]]);
  });
});

describe("receiving with quality check", () => {
  it("temperature rules by kind, shelf life left and the look", () => {
    const ok = { kind: "chilled" as const, temp: 4, expiresOn: "2026-11-20", look: "ok" as const, qty: 10 };
    expect(qcCheck(ok, "2026-11-10")).toEqual([]);
    expect(qcCheck({ ...ok, temp: 7 }, "2026-11-10")[0]).toMatch(/أعلى من 5/);
    expect(qcCheck({ ...ok, temp: null }, "2026-11-10")).toContain("قيس الحرارة");
    expect(qcCheck({ ...ok, kind: "frozen", temp: -16 }, "2026-11-10")).toEqual([]);
    expect(qcCheck({ ...ok, kind: "frozen", temp: -12 }, "2026-11-10")[0]).toMatch(/−18|-18/);
    expect(qcCheck({ ...ok, kind: "ambient", temp: null }, "2026-11-10")).toEqual([]);
    expect(qcCheck({ ...ok, expiresOn: "2026-11-11" }, "2026-11-10")[0]).toMatch(/أقل من 2/);
    expect(qcCheck({ ...ok, expiresOn: "2026-11-09" }, "2026-11-10")).toContain("منتهي الصلاحية");
    expect(qcCheck({ ...ok, look: "bad" }, "2026-11-10")).toHaveLength(1);
    expect(qcKindOf("freezer")).toBe("frozen");
    expect(qcKindOf("cold")).toBe("chilled");
    expect(qcKindOf("dry")).toBe("ambient");
  });
});

describe("bins, stocktake schedule, variance, reorder", () => {
  const bin = (id: string, code: string, loc: string, items: string[]): CcDoc => ({ id, createdAt: "", updatedAt: "", restaurantId: "r", kind: "bin", code, name: "", branchId: null, memberId: null, status: "active", date: null, amount: 0, data: { locationId: loc, zone: "", temp: "", itemIds: items, note: "" }, createdBy: null });
  it("bins: codes unique per warehouse, where an item is kept", () => {
    const bins = [bin("1", "A-01", "L1", ["milk"]), bin("2", "B-02", "L1", ["milk", "cheese"])];
    expect(binsOf("milk", bins).map((b) => b.code)).toEqual(["A-01", "B-02"]);
    expect(binProblem("a-01", "L1", bins)).toMatch(/موجود/);
    expect(binProblem("A-01", "L2", bins)).toBe("");
    expect(binProblem("A-01", "L1", bins, "1")).toBe("");
    expect(binProblem("", "L1", bins)).toMatch(/كود/);
  });

  it("due days: daily, weekly on a weekday, monthly on a day", () => {
    // 2026-11-10 is a Tuesday
    expect(lastDueDay({ every: "daily", weekday: 0, monthDay: 1 }, "2026-11-10")).toBe("2026-11-10");
    expect(lastDueDay({ every: "weekly", weekday: 6, monthDay: 1 }, "2026-11-10")).toBe("2026-11-07");
    expect(nextDueDay({ every: "weekly", weekday: 6, monthDay: 1 }, "2026-11-10")).toBe("2026-11-14");
    expect(lastDueDay({ every: "monthly", weekday: 0, monthDay: 1 }, "2026-11-10")).toBe("2026-11-01");
    expect(lastDueDay({ every: "monthly", weekday: 0, monthDay: 25 }, "2026-11-10")).toBe("2026-10-25");
    expect(nextDueDay({ every: "monthly", weekday: 0, monthDay: 25 }, "2026-11-10")).toBe("2026-11-25");
  });

  it("plan states: overdue until a count on or after the due day", () => {
    const plan: CcDoc = { ...bin("p", "", "", []), kind: "count-plan", data: { locationId: "L1", every: "weekly", weekday: 6, monthDay: 1, scope: "all", category: "", topN: 0, thresholdPct: 5, thresholdValue: 0, blind: true } };
    const c = (at: string, loc = "L1") => ({ locationId: loc, status: "approved" as const, startedAt: `${at}T10:00:00Z`, submittedAt: `${at}T11:00:00Z` });
    expect(planStates([plan], [c("2026-11-01")], "2026-11-10")[0]).toMatchObject({ lastDone: "2026-11-01", due: "2026-11-07", overdue: true });
    expect(planStates([plan], [c("2026-11-07"), c("2026-11-09", "L2")], "2026-11-10")[0]).toMatchObject({ lastDone: "2026-11-07", overdue: false });
  });

  it("variance rows are flagged past either threshold", () => {
    const count = { id: "c", status: "approved", startedAt: "2026-11-09T10:00:00Z", submittedAt: "2026-11-09T11:00:00Z", lines: [
      { itemId: "a", locationId: "L", expected: 1000, counted: 940, unitCost: 10 },
      { itemId: "b", locationId: "L", expected: 1000, counted: 1010, unitCost: 10 },
      { itemId: "c", locationId: "L", expected: 50, counted: 50, unitCost: 10 },
      { itemId: "d", locationId: "L", expected: 0, counted: 5, unitCost: 3000 },
      { itemId: "e", locationId: "L", expected: 10, counted: null, unitCost: 10 },
    ] } as unknown as StockCount;
    const rows = countVariances([count], { thresholdPct: 5, thresholdValue: 50_000 });
    expect(rows.map((r) => [r.itemId, r.diff, r.pct, r.value, r.flagged])).toEqual([["a", -60, -6, -600, true], ["b", 10, 1, 100, false], ["d", 5, 100, 15_000, true], ["c", 0, 0, 0, false]].sort((x, y) => Math.abs(y[3] as number) - Math.abs(x[3] as number)));
  });

  it("reorder: under the point orders up to par, never past max", () => {
    const item = (id: string, min: number, par: number, max: number, branch?: Record<string, { min: number; par: number; max: number }>) => ({ id, active: true, levels: { min, par, max }, branchLevels: branch ?? {} }) as unknown as StockItem;
    const stock: Record<string, number> = { a: 0, b: 300, c: 900, d: 50, e: 5000 };
    const rows = reorderRows([item("a", 100, 500, 800), item("b", 400, 1000, 900), item("c", 100, 500, 800), item("d", 0, 0, 0), item("e", 100, 500, 800, { B: { min: 6000, par: 8000, max: 9000 } })], (id) => stock[id], "B");
    expect(rows.map((r) => [r.item.id, r.state, r.suggest])).toEqual([["a", "out", 500], ["b", "low", 600], ["e", "low", 3000], ["c", "over", 0]]);
  });
});
