import { describe, expect, it } from "vitest";
import type { BranchDoc, BudgetSpend } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { financeDb } from "@/modules/cc/finance/testDb";
import { budgetCheck, readState, recordSpend, recordSpendAdjust, recordSpendReversal, recordSpendReversalAsSupplier, spentFrom } from "./api";
import { spendAdjustStep, spendCode, spendStep } from "./sourcing";
import { DEFAULT_SETTINGS } from "./settings";

const S = DEFAULT_SETTINGS;
const sp = (id: string, amount: number, extra: Partial<BudgetSpend> = {}): BudgetSpend => ({ branchId: "b1", month: "2026-12", category: "*", amount, source: { type: "market_order", id }, at: "2026-12-12T10:00:00Z", reversedAt: null, ...extra });

describe("budget spend from purchases", () => {
  it("counts recorded spends: a category line its own category, the * line everything; reversed never", () => {
    const spends = [sp("o1", major(1000), { category: "meat" }), sp("o2", major(500)), sp("o3", major(9000), { reversedAt: "x" }), sp("o4", major(700), { month: "2026-11" }), sp("o5", major(300), { branchId: "b2" })];
    expect(spentFrom(spends, "b1", "2026-12", "*")).toBe(major(1500));
    expect(spentFrom(spends, "b1", "2026-12", "meat")).toBe(major(1000));
    const budgets = [{ branchId: "b1", month: "2026-12", category: "*", amount: major(10000), spent: major(2000) }, { branchId: "b1", month: "2026-12", category: "meat", amount: major(2000), spent: 0 }];
    expect(budgetCheck(budgets, "b1", "2026-12", "*", major(100), S, spends)).toMatchObject({ spent: major(3500), after: major(3600) });
    expect(budgetCheck(budgets, "b1", "2026-12", "meat", major(900), S, spends)).toMatchObject({ spent: major(1000), after: major(1900), state: "warn" });
    // without spends it behaves as before
    expect(budgetCheck(budgets, "b1", "2026-12", "*", 0, S).spent).toBe(major(2000));
  });
  it("record is idempotent per source; reversal is final and tombstones an unseen order", () => {
    const s = sp("o1", 100);
    expect(spendStep(null, "record", s, "t")).toMatchObject({ write: "insert", status: "spent" });
    expect(spendStep({ status: "spent", data: s }, "record", s, "t").write).toBeNull();
    expect(spendStep({ status: "spent", data: s }, "reverse", s, "t2")).toMatchObject({ write: "update", status: "reversed", data: { reversedAt: "t2" } });
    expect(spendStep({ status: "reversed", data: { ...s, reversedAt: "t2" } }, "reverse", s, "t3").write).toBeNull();
    expect(spendStep({ status: "reversed", data: { ...s, reversedAt: "t2" } }, "record", s, "t3")).toMatchObject({ write: null, status: "reversed" });
    expect(spendStep(null, "reverse", s, "t")).toMatchObject({ write: "insert", status: "reversed", data: { reversedAt: "t" } });
    expect(spendCode(s.source)).toBe("spend:market_order:o1");
  });
  it("readState keeps budget lines and spend rows apart", () => {
    const row = (code: string, status: string, data: object): BranchDoc => ({ id: code, createdAt: "", updatedAt: "", restaurantId: "r", kind: "budget", branchId: "b1", code, name: "", status, date: null, amount: 0, data: data as never, createdBy: null });
    const st = readState([row("bud:2026-12:0", "active", { branchId: "b1", month: "2026-12", category: "*", amount: 1, spent: 0 }), row("spend:market_order:o1", "spent", sp("o1", 5))]);
    expect(st.budgets.map((b) => b.id)).toEqual(["bud:2026-12:0"]);
    expect(st.spends.map((b) => b.data.amount)).toEqual([5]);
  });
  it("recordSpend / recordSpendReversal on the database: one row per order, counted once, then out", async () => {
    const db = await financeDb();
    const x = { branchId: "b1", amount: major(1200), source: { type: "market_order" as const, id: "ord-1" }, month: "2026-12" };
    expect(await recordSpend(db, x)).toEqual({ status: "spent", changed: true });
    expect(await recordSpend(db, { ...x, amount: major(99999) })).toEqual({ status: "spent", changed: false });
    let rows = await db.list("branchDocs", { where: { kind: "budget" } });
    expect(rows.filter((r) => r.code === "spend:market_order:ord-1")).toHaveLength(1);
    const budgets = [{ branchId: "b1", month: "2026-12", category: "*", amount: major(10000), spent: 0 }];
    expect(budgetCheck(budgets, "b1", "2026-12", "*", 0, S, readState(rows).spends.map((s) => s.data)).spent).toBe(major(1200));
    expect(await recordSpendReversal(db, x)).toEqual({ status: "reversed", changed: true });
    expect(await recordSpendReversal(db, x)).toEqual({ status: "reversed", changed: false });
    expect(await recordSpend(db, x)).toEqual({ status: "reversed", changed: false });
    rows = await db.list("branchDocs", { where: { kind: "budget" } });
    expect(budgetCheck(budgets, "b1", "2026-12", "*", 0, S, readState(rows).spends.map((s) => s.data)).spent).toBe(0);
    // a cancel that arrives before the record leaves a tombstone
    const y = { ...x, source: { type: "market_order" as const, id: "ord-2" } };
    expect(await recordSpendReversal(db, y)).toEqual({ status: "reversed", changed: true });
    expect(await recordSpend(db, y)).toEqual({ status: "reversed", changed: false });
  });
  it("an adjustment only lowers, once per id, never below zero, and leaves a reversed spend alone", () => {
    const s = sp("o1", 1000);
    const a = spendAdjustStep({ status: "spent", data: s }, "cn1", -300)!;
    expect(a).toMatchObject({ amount: 700, adjustments: { cn1: -300 } });
    expect(spendAdjustStep({ status: "spent", data: a }, "cn1", -300)).toBeNull();
    const b = spendAdjustStep({ status: "spent", data: a }, "cn2", -5000)!;
    expect(b).toMatchObject({ amount: 0, adjustments: { cn1: -300, cn2: -700 } });
    expect(spendAdjustStep({ status: "spent", data: s }, "up", 50)).toBeNull();
    expect(spendAdjustStep({ status: "spent", data: s }, "", -50)).toBeNull();
    expect(spendAdjustStep({ status: "reversed", data: { ...s, reversedAt: "t" } }, "cn1", -50)).toBeNull();
    expect(spentFrom([b], "b1", "2026-12", "*")).toBe(0);
  });
  it("recordSpendAdjust on the database: idempotent per id, clamped, counts a missing record first", async () => {
    const db = await financeDb();
    const x = { branchId: "b1", amount: major(1000), source: { type: "market_order" as const, id: "ord-a" }, month: "2026-12" };
    await recordSpend(db, x);
    expect(await recordSpendAdjust(db, { ...x, adjustId: "dispute:d1", delta: -major(250) })).toEqual({ amount: major(750), changed: true });
    expect(await recordSpendAdjust(db, { ...x, adjustId: "dispute:d1", delta: -major(250) })).toEqual({ amount: major(750), changed: false });
    expect(await recordSpendAdjust(db, { ...x, adjustId: "dispute:d2", delta: -major(5000) })).toEqual({ amount: 0, changed: true });
    expect(await recordSpendAdjust(db, { ...x, adjustId: "dispute:d3", delta: major(10) })).toEqual({ amount: null, changed: false });
    let rows = await db.list("branchDocs", { where: { kind: "budget" } });
    const row = rows.find((r) => r.code === "spend:market_order:ord-a")!;
    expect(row.amount).toBe(0);
    expect((row.data as unknown as BudgetSpend).adjustments).toEqual({ "dispute:d1": -major(250), "dispute:d2": -major(750) });
    // the original record never landed: it is counted, then lowered
    const y = { ...x, source: { type: "market_order" as const, id: "ord-b" } };
    expect(await recordSpendAdjust(db, { ...y, adjustId: "dispute:d9", delta: -major(100) })).toEqual({ amount: major(900), changed: true });
    // a reversed spend stays out
    const z = { ...x, source: { type: "market_order" as const, id: "ord-c" } };
    await recordSpendReversal(db, z);
    expect(await recordSpendAdjust(db, { ...z, adjustId: "dispute:d8", delta: -major(100) })).toEqual({ amount: null, changed: false });
    rows = await db.list("branchDocs", { where: { kind: "budget" } });
    expect(spentFrom(readState(rows).spends.map((s) => s.data), "b1", "2026-12", "*")).toBe(major(900));
  });
  it("the supplier reverses through its Repo, scoped to the order's restaurant", async () => {
    const db = await financeDb();
    const x = { branchId: "b1", amount: major(400), source: { type: "market_order" as const, id: "ord-s" }, month: "2026-12" };
    await recordSpend(db, x);
    expect(await recordSpendReversalAsSupplier(db.repo, { ...x, restaurantId: db.restaurantId })).toEqual({ status: "reversed", changed: true });
    expect(await recordSpendReversalAsSupplier(db.repo, { ...x, restaurantId: db.restaurantId })).toEqual({ status: "reversed", changed: false });
    const rows = await db.list("branchDocs", { where: { kind: "budget" } });
    expect(rows.filter((r) => r.code === "spend:market_order:ord-s").map((r) => r.status)).toEqual(["reversed"]);
  });
});
