import { describe, expect, it } from "vitest";
import type { CustodyItem, DrawerSession } from "@/data/backOfficeTypes";
import { addMove, blindView, breakdown, CashError, closeCount, countTotal, depositSuggestion, depositsInTransitTooLong, diffZ, drawerTo, dropDue, expectedCash, overShortByCashier, pettyStatus, reconcileDeposit, safeBalance, safeMoveOk, xz } from "./cash";
import { addReceipt, ageing, approve, custodyAlerts, CustodyError, exitClearance, handover, outstanding, overspend, reject, returnCustody, statement, writeOff } from "./custody";
import { CUSTODY, DEMO_TODAY, DEPOSITS, DRAWERS, LEAVING, PETTY, SAFE_MOVES } from "./seed";

const rules = { payoutApprovalAbove: 20000, payInApprovalAbove: 100000, reasons: ["supplier", "petty"], minDrawer: 0 };
const open = (): DrawerSession => ({ id: "d", orgId: "o", branchId: "b", deviceId: "pos1", cashierId: "c1", openedAt: "2026-12-12T09:00:00Z", state: "open", float: 100000, moves: [{ id: "s", kind: "sale", amount: 500000, at: "t", by: "c1" }] });

describe("drawer", () => {
  it("denominations add up and break down", () => {
    expect(countTotal({ 20000: 2, 5000: 1, 100: 3, 25: 4 })).toBe(45400);
    expect(countTotal({ 20000: -1, 100: 1.7 })).toBe(100);
    const b = breakdown(38575);
    expect(countTotal(b.count)).toBe(38575);
    expect(b.left).toBe(0);
    expect(breakdown(30000, { 20000: 0, 10000: 1, 5000: 1 })).toEqual({ count: { 10000: 1, 5000: 1 }, left: 15000 });
  });
  it("expected cash = float + sales − refunds − drops + pay-ins − pay-outs", () => {
    let s = open();
    s = addMove(s, { id: "1", kind: "drop", amount: 300000, at: "t", by: "c1" }, rules);
    s = addMove(s, { id: "2", kind: "pay_out", amount: 15000, at: "t", by: "c1", reason: "supplier" }, rules);
    s = addMove(s, { id: "3", kind: "pay_in", amount: 5000, at: "t", by: "c1", reason: "petty" }, rules);
    s = addMove(s, { id: "4", kind: "refund", amount: 2000, at: "t", by: "c1" }, rules);
    expect(expectedCash(s)).toBe(100000 + 500000 - 300000 - 15000 + 5000 - 2000);
    expect(xz(s)).toMatchObject({ sales: 500000, drops: 300000, payOuts: 15000, payIns: 5000, refunds: 2000, counted: null });
  });
  it("pay-out rules: reason, approval, self-approval, floor", () => {
    const s = open();
    expect(() => addMove(s, { id: "x", kind: "pay_out", amount: 100, at: "t", by: "c1" }, rules)).toThrow(/reason/);
    expect(() => addMove(s, { id: "x", kind: "pay_out", amount: 30000, at: "t", by: "c1", reason: "supplier" }, rules)).toThrow(/approval/);
    expect(() => addMove(s, { id: "x", kind: "pay_out", amount: 30000, at: "t", by: "c1", reason: "supplier", approvedBy: "c1" }, rules)).toThrow(/own/);
    expect(addMove(s, { id: "x", kind: "pay_out", amount: 30000, at: "t", by: "c1", reason: "supplier", approvedBy: "m1" }, rules).moves).toHaveLength(2);
    expect(() => addMove(s, { id: "x", kind: "drop", amount: 700000, at: "t", by: "c1" }, rules)).toThrow(/not enough/);
    expect(() => addMove({ ...s, state: "counted" }, { id: "x", kind: "sale", amount: 1, at: "t", by: "c1" }, rules)).toThrow(/not open/);
    expect(() => addMove(s, { id: "x", kind: "sale", amount: 1.5, at: "t", by: "c1" }, rules)).toThrow(CashError);
  });
  it("drop due rounds down to 100 EGP", () => {
    expect(dropDue(open(), { dropAbove: 500000, keep: 100000 })).toBe(500000);
    expect(dropDue(open(), { dropAbove: 700000, keep: 100000 })).toBe(0);
  });
  it("blind count and over/short verdicts", () => {
    const s = { ...open(), state: "counting" as const };
    expect(blindView(s, true).expected).toBeNull();
    expect(blindView(s, false).expected).toBe(600000);
    expect(() => closeCount(s, { tolerance: 1000, recountAbove: 5000 })).toThrow();
    const short = closeCount({ ...s, counted: { 20000: 29, 10000: 1 } }, { tolerance: 1000, recountAbove: 5000 });
    expect(short).toMatchObject({ expected: 600000, counted: 590000, diff: -10000, verdict: "short", withinTolerance: false, needsRecount: true });
    expect(closeCount({ ...s, counted: { 20000: 29, 10000: 1 } }, { tolerance: 1000, recountAbove: 5000, recounted: true }).needsRecount).toBe(false);
    expect(closeCount({ ...s, counted: { 20000: 30, 500: 1 } }, { tolerance: 1000, recountAbove: 5000 })).toMatchObject({ verdict: "over", withinTolerance: true });
    expect(closeCount({ ...s, counted: { 20000: 30 } }, { tolerance: 0, recountAbove: 0 }).verdict).toBe("balanced");
  });
  it("drawer state machine", () => {
    const s = open();
    expect(drawerTo(s, "counting").state).toBe("counting");
    expect(() => drawerTo(s, "reconciled")).toThrow();
  });
  it("over/short per cashier on the demo week", () => {
    const st = overShortByCashier(DRAWERS);
    const y = st.find((x) => x.cashierId === "cashier-youssef")!;
    expect(y.shortSessions).toBeGreaterThanOrEqual(3);
    expect(st[0].cashierId).toBe("cashier-youssef"); // worst total first
    expect(st.find((x) => x.cashierId === "cashier-mona")!.sessions).toBe(9); // today's drawer is still open
    expect(diffZ([0, 0, 100, -100], 1000)).toBeGreaterThan(5);
    expect(diffZ([5, 5], 5)).toBe(0);
  });
});

describe("safe, bank and petty cash", () => {
  it("safe balance and dual control", () => {
    expect(safeBalance(SAFE_MOVES, 1_000_000)).toBe(1_000_000 + 2_000_000 + 2_200_000 - 3_000_000 - 200_000 - 150_000);
    expect(safeMoveOk({ id: "x", branchId: "b", at: "t", kind: "deposit_out", amount: 2_000_000, by: "a" }, 1_000_000)).toBe(false);
    expect(safeMoveOk({ id: "x", branchId: "b", at: "t", kind: "deposit_out", amount: 2_000_000, by: "a", witness: "a" }, 1_000_000)).toBe(false);
    expect(safeMoveOk({ id: "x", branchId: "b", at: "t", kind: "deposit_out", amount: 2_000_000, by: "a", witness: "b" }, 1_000_000)).toBe(true);
    expect(depositSuggestion(6_000_000, { safeLimit: 5_000_000, keepFloats: 400_000 })).toBe(5_600_000);
    expect(depositSuggestion(4_000_000, { safeLimit: 5_000_000, keepFloats: 400_000 })).toBe(0);
  });
  it("deposits reconcile or mismatch; old in-transit ones alert", () => {
    expect(reconcileDeposit(DEPOSITS[0], 3_000_000, "t").state).toBe("banked");
    expect(reconcileDeposit(DEPOSITS[0], 2_990_000, "t").state).toBe("mismatch");
    expect(() => reconcileDeposit(DEPOSITS[2], 1, "t")).toThrow();
    expect(depositsInTransitTooLong(DEPOSITS, DEMO_TODAY, 2).map((d) => d.id)).toEqual(["dep-0"]);
  });
  it("petty-cash imprest", () => {
    const p = pettyStatus(PETTY.limit, PETTY.vouchers, PETTY.cashOnHand);
    expect(p).toMatchObject({ spent: 182_000, unsupported: 22_000, expectedOnHand: 118_000, diff: 0, replenish: 182_000 });
  });
});

const cash = (o: Partial<CustodyItem> = {}): CustodyItem => ({ id: "c", orgId: "o", branchId: "b", employeeId: "e1", kind: "cash", title: "t", amount: 100000, issuedAt: "2026-12-01", dueAt: "2026-12-08", state: "requested", receipts: [], returned: 0, ...o });

describe("custody", () => {
  it("full cash flow: approve → handover → receipts → return → settled", () => {
    let c = approve(cash(), "manager", "m1", 0);
    expect(() => handover(c, "manager", "m1", { signedBy: "someone", at: "t" })).toThrow(/sign/);
    c = handover(c, "manager", "m1", { signedBy: "e1", at: "2026-12-01" });
    c = addReceipt(c, { id: "r1", amount: 60000, date: "2026-12-02", vendor: "v", category: "x", photo: true }, "cashier");
    expect(c.state).toBe("partially_settled");
    expect(outstanding(c)).toBe(40000);
    expect(() => addReceipt(c, { id: "r1", amount: 1, date: "d", vendor: "v", category: "x" }, "cashier")).toThrow(/duplicate/);
    expect(() => addReceipt(c, { id: "r2", amount: 30000, date: "d", vendor: "v", category: "x" }, "cashier")).toThrow(/photo/);
    expect(() => returnCustody(c, "manager", { at: "t", receivedBy: "e1", cash: 10 })).toThrow(/holder/);
    expect(() => returnCustody(c, "manager", { at: "t", receivedBy: "m1", cash: 50000 })).toThrow(/within/);
    c = returnCustody(c, "manager", { at: "2026-12-03", receivedBy: "m1", cash: 40000 });
    expect(c.state).toBe("settled");
    expect(statement([c], "e1").map((r) => r.balance)).toEqual([100000, 40000, 0]);
  });
  it("guards: own approval, limit, wrong state, roles, reject, write-off", () => {
    expect(() => approve(cash(), "manager", "e1", 0)).toThrow(/own/);
    expect(() => approve(cash(), "cashier", "m1", 0)).toThrow(CustodyError);
    expect(() => approve(cash(), "manager", "m1", 450000)).toThrow(/limit/);
    expect(reject(cash(), "manager", "m1").state).toBe("rejected");
    expect(() => writeOff(cash({ state: "handed" }), "manager")).toThrow();
    expect(writeOff(cash({ state: "handed" }), "owner").state).toBe("written_off");
  });
  it("overspend is owed to the employee", () => {
    const c = addReceipt(cash({ state: "handed", handover: { signedBy: "e1", at: "t" } }), { id: "r", amount: 120000, date: "d", vendor: "v", category: "c", photo: true }, "cashier");
    expect(c.state).toBe("settled");
    expect(overspend(c)).toBe(20000);
  });
  it("asset return deducts by condition", () => {
    const a = handover(approve({ ...cash(), kind: "asset", amount: 900000 }, "manager", "m1", 0), "manager", "m1", { signedBy: "e1", at: "t", condition: "new" });
    expect(() => handover(approve({ ...cash(), kind: "asset" }, "manager", "m1", 0), "manager", "m1", { signedBy: "e1", at: "t" })).toThrow(/condition/);
    expect(returnCustody(a, "manager", { at: "t", receivedBy: "m1", condition: "damaged" }).returnDoc!.deduction).toBe(450000);
    expect(returnCustody(a, "manager", { at: "t", receivedBy: "m1", condition: "good" }).returnDoc!.deduction).toBe(0);
    expect(outstanding(returnCustody(a, "manager", { at: "t", receivedBy: "m1" }))).toBe(0);
  });
  it("ageing buckets, alerts and exit clearance on the demo register", () => {
    const ag = ageing(CUSTODY, DEMO_TODAY);
    expect(ag["0-7"].count).toBe(1);
    expect(ag["8-30"].count).toBe(1);
    expect(ag["31-60"]).toEqual({ count: 1, amount: 250_000 });
    expect(ag["60+"].count).toBe(2);
    const al = custodyAlerts(CUSTODY, { today: DEMO_TODAY, leaving: LEAVING, maxOpenPerEmployee: 300_000, graceDays: 2 });
    expect(al.map((a) => a.kind).sort()).toEqual(["exit_open", "over_limit", "overdue", "overdue", "unsigned"]);
    const ex = exitClearance(CUSTODY, "emp-omar");
    expect(ex).toMatchObject({ cleared: false, owed: 50_000 });
    expect(exitClearance(CUSTODY, "emp-nobody").cleared).toBe(true);
  });
});
