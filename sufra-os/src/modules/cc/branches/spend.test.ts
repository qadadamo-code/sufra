import { describe, expect, it } from "vitest";
import type { BranchDoc, BudgetSpend } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { financeDb } from "@/modules/cc/finance/testDb";
import { budgetCheck, readState, recordSpend, recordSpendReversal, spentFrom } from "./api";
import { spendCode, spendStep } from "./sourcing";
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
});
