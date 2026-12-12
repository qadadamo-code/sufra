import { describe, expect, it } from "vitest";
import { ACC, EGYPT_RESTAURANT_COA, validateChart } from "./chart";
import { allocateShared, balanceSheet, budgetVsActual, canPost, cashFlow, closeChecklist, consolidate, interBranchTransfer, isBalanced, netPay, periodNext, postCashDifference, postPayroll, postPurchase, postSale, postWaste, PostingError, profitAndLoss, readyToLock, reverse, tidy, trialBalance } from "./finance";
import { allocate, fmtEgp } from "./money";
import { computeBill, etaReadiness, vatDueDate, vatInside, vatReturns } from "./vat";
import { BUDGET, demoJournals, DEMO_TODAY, PERIODS } from "./seed";
import type { SaleDoc } from "@/data/backOfficeTypes";

const sale = (o: Partial<SaleDoc> = {}): SaleDoc => ({ id: "s1", orgId: "o", branchId: "b1", date: "2026-12-01", net: 10000, discount: 1000, service: 1080, vat: 1411, payments: [{ method: "cash", amount: 6000 }, { method: "card", amount: 5491 }], cogs: 3000, channel: "dine_in", ...o });

describe("chart of accounts", () => {
  it("the Egyptian template is consistent", () => {
    expect(validateChart(EGYPT_RESTAURANT_COA)).toEqual([]);
    expect(EGYPT_RESTAURANT_COA.filter((a) => a.postable).length).toBeGreaterThan(50);
  });
  it("catches duplicates, orphans and wrong prefixes", () => {
    const bad = [...EGYPT_RESTAURANT_COA, { code: "1101", name: { ar: "x", en: "x" }, cls: "asset" as const, parent: "11", postable: true }, { code: "9999", name: { ar: "y", en: "y" }, cls: "asset" as const, parent: "77", postable: true }];
    const errs = validateChart(bad);
    expect(errs).toContain("duplicate:1101");
    expect(errs).toContain("orphan:9999");
    expect(errs).toContain("prefix:9999");
  });
});

describe("posting rules — every journal balances", () => {
  it("sale: payments vs sales, service, VAT, discount and COGS", () => {
    const j = postSale(sale());
    expect(isBalanced(j.lines)).toBe(true);
    const by = (a: string) => j.lines.find((l) => l.account === a)!;
    expect(by(ACC.cashDrawers).debit).toBe(6000);
    expect(by(ACC.salesFood).credit).toBe(10000);
    expect(by(ACC.discounts).debit).toBe(1000);
    expect(by(ACC.vatOutput).credit).toBe(1411);
    expect(by(ACC.foodCost).debit).toBe(3000);
    expect(j.lines.every((l) => l.costCentre === "b1")).toBe(true);
  });
  it("service as a liability and periodic COGS", () => {
    const j = postSale(sale(), { serviceTreatment: "liability", perpetualCogs: false });
    expect(j.lines.some((l) => l.account === ACC.serviceStaff && l.credit === 1080)).toBe(true);
    expect(j.lines.some((l) => l.account === ACC.foodCost)).toBe(false);
  });
  it("small payment difference goes to rounding; a large one refuses", () => {
    const j = postSale(sale({ payments: [{ method: "cash", amount: 11500 }] }));
    expect(j.lines.find((l) => l.account === ACC.rounding)?.credit).toBe(9);
    expect(() => postSale(sale({ payments: [{ method: "cash", amount: 5000 }] }))).toThrow(PostingError);
  });
  it("purchase with partial payment", () => {
    const j = postPurchase({ id: "p", orgId: "o", branchId: "b1", date: "2026-12-02", supplierId: "s", net: 100000, vat: 14000, paid: 50000, paidFrom: "bank", category: "food" });
    expect(isBalanced(j.lines)).toBe(true);
    expect(j.lines.find((l) => l.account === ACC.ap)!.credit).toBe(64000); // merged: 114000 − 50000
    expect(() => postPurchase({ id: "p", orgId: "o", branchId: "b1", date: "2026-12-02", supplierId: "s", net: 100, vat: 0, paid: 200, category: "food" })).toThrow();
  });
  it("payroll: net pay and both insurance shares", () => {
    const p = { id: "pr", orgId: "o", branchId: "b1", month: "2026-11", gross: 1_000_000, employeeInsurance: 110_000, employerInsurance: 187_500, incomeTax: 30_000, advancesRecovered: 50_000 };
    expect(netPay(p)).toBe(810_000);
    const j = postPayroll(p);
    expect(isBalanced(j.lines)).toBe(true);
    expect(j.lines.find((l) => l.account === ACC.insurancePayable)!.credit).toBe(297_500);
    expect(() => postPayroll({ ...p, incomeTax: 2_000_000 })).toThrow();
  });
  it("waste and staff meals", () => {
    expect(postWaste({ id: "w", orgId: "o", branchId: "b", date: "2026-12-01", value: 5000, reason: "expired" }).lines[0].account).toBe(ACC.waste);
    expect(postWaste({ id: "w", orgId: "o", branchId: "b", date: "2026-12-01", value: 5000, reason: "staff_meal" }).lines[0].account).toBe(ACC.staffMeals);
  });
  it("cash over and short", () => {
    expect(postCashDifference({ id: "d", orgId: "o", branchId: "b", date: "2026-12-01", diff: 0, cashier: "c" })).toBeNull();
    expect(postCashDifference({ id: "d", orgId: "o", branchId: "b", date: "2026-12-01", diff: -700, cashier: "c" })!.lines.find((l) => l.account === ACC.cashShort)!.debit).toBe(700);
    expect(postCashDifference({ id: "d", orgId: "o", branchId: "b", date: "2026-12-01", diff: 300, cashier: "c" })!.lines.find((l) => l.account === ACC.cashOver)!.credit).toBe(300);
  });
  it("tidy rejects unbalanced, negative and fractional lines", () => {
    expect(() => tidy([{ account: "1101", debit: 100, credit: 0 }])).toThrow(/unbalanced/);
    expect(() => tidy([{ account: "1101", debit: -1, credit: 0 }, { account: "4101", debit: 0, credit: -1 }])).toThrow(/negative/);
    expect(() => tidy([{ account: "1101", debit: 1.5, credit: 0 }, { account: "4101", debit: 0, credit: 1.5 }])).toThrow(/fractional/);
  });
  it("reverse swaps the sides", () => {
    const j = postSale(sale());
    const r = reverse(j, "2026-12-03");
    expect(trialBalance([j, r]).every((x) => x.balance === 0)).toBe(true);
  });
});

describe("statements on the demo books", () => {
  const js = demoJournals();
  const tb = trialBalance(js);
  it("trial balance debits = credits, drafts excluded", () => {
    expect(tb.reduce((a, r) => a + r.debit, 0)).toBe(tb.reduce((a, r) => a + r.credit, 0));
    expect(tb.find((r) => r.code === ACC.admin)).toBeUndefined();
  });
  it("balance sheet balances", () => {
    const bs = balanceSheet(tb);
    expect(bs.balanced).toBe(true);
    expect(bs.assets).toBeGreaterThan(0);
  });
  it("P&L ratios are restaurant-shaped", () => {
    const p = profitAndLoss(tb);
    expect(p.netSales).toBe(p.sales - p.discounts);
    expect(p.foodCostPct).toBeGreaterThan(25);
    expect(p.foodCostPct).toBeLessThan(40);
    expect(p.primeCostPct).toBeGreaterThan(p.foodCostPct);
    expect(p.netProfit).toBe(p.grossProfit + p.otherIncome - p.opex);
  });
  it("cash flow reconciles to the change in cash", () => {
    const opening = trialBalance(js, undefined, { to: "2026-11-11" });
    const cf = cashFlow(opening, tb);
    expect(cf.reconciles).toBe(true);
    expect(cf.nonCash).toBe(5_000_000);
  });
  it("budget vs actual flags unfavourable variances", () => {
    const rows = budgetVsActual(BUDGET, trialBalance(js, undefined, { from: "2026-12-01", branchId: "br-zamalek" }), { month: "2026-12", branchId: "br-zamalek", thresholdPct: 10 });
    expect(rows).toHaveLength(5);
    const rev = rows.find((r) => r.account === ACC.salesFood)!;
    expect(rev.favourable).toBe(rev.actual >= rev.budget);
    const w = budgetVsActual([{ account: ACC.waste, month: "2026-12", branchId: "b", amount: 1000 }], [{ code: ACC.waste, debit: 2000, credit: 0, balance: 2000 }], { month: "2026-12", branchId: "b", thresholdPct: 10 })[0];
    expect(w.flagged).toBe(true);
    expect(w.variancePct).toBe(100);
  });
});

describe("periods, close and consolidation", () => {
  it("locked / soft-closed / back-dating", () => {
    const o = { role: "manager", today: DEMO_TODAY, backdateDays: 7 };
    expect(canPost("2026-10-15", "br-zamalek", PERIODS, o)).toEqual({ ok: false, reason: "locked" });
    expect(canPost("2026-11-15", "br-zamalek", PERIODS, o)).toEqual({ ok: false, reason: "soft_closed" });
    expect(canPost("2026-11-15", "br-zamalek", PERIODS, { ...o, role: "accountant" })).toEqual({ ok: true });
    expect(canPost("2026-12-01", "br-zamalek", PERIODS, o)).toEqual({ ok: false, reason: "too_old" });
    expect(canPost("2026-12-10", "br-zamalek", PERIODS, o)).toEqual({ ok: true });
    expect(canPost("2026-12-20", "br-zamalek", PERIODS, o)).toEqual({ ok: false, reason: "future" });
  });
  it("period state machine and who may move it", () => {
    const p = { month: "2026-12", branchId: "all" as const, state: "open" as const };
    const s = periodNext(p, "soft_close", "accountant", "t");
    const l = periodNext(s, "lock", "accountant", "t");
    expect(l.state).toBe("locked");
    expect(() => periodNext(l, "unlock", "accountant", "t")).toThrow();
    expect(periodNext(l, "unlock", "owner", "t").state).toBe("soft_closed");
    expect(() => periodNext(p, "lock", "owner", "t")).toThrow();
  });
  it("close checklist blocks on drafts but not on deposits", () => {
    const c = closeChecklist({ drafts: 1, pendingApprovals: 0, openDrawers: 0, unpostedCounts: 0, unreconciledDeposits: 3, unsettledCustody: 2, trialBalanced: true, vatFiled: false });
    expect(readyToLock(c)).toBe(false);
    expect(readyToLock(closeChecklist({ drafts: 0, pendingApprovals: 0, openDrawers: 0, unpostedCounts: 0, unreconciledDeposits: 3, unsettledCustody: 2, trialBalanced: true, vatFiled: false }))).toBe(true);
  });
  it("inter-branch transfers eliminate on consolidation", () => {
    const [a, b] = interBranchTransfer({ id: "t1", orgId: "o", from: "b1", to: "b2", date: "2026-12-01", value: 25_000 });
    const c = consolidate({ b1: trialBalance([a]), b2: trialBalance([b]) });
    expect(c.mismatch).toBe(0);
    expect(c.tb.find((r) => r.code === ACC.interBranch)).toBeUndefined();
    expect(c.tb.find((r) => r.code === ACC.invFood)!.balance).toBe(0);
    const half = consolidate({ b1: trialBalance([a]) });
    expect(half.mismatch).toBe(-25_000);
  });
  it("shared cost allocation sums exactly", () => {
    const r = allocateShared(1_000_001, [{ id: "a", sales: 3, headcount: 1, area: 1 }, { id: "b", sales: 3, headcount: 1, area: 1 }, { id: "c", sales: 3, headcount: 1, area: 1 }], "sales");
    expect(Object.values(r).reduce((a, b) => a + b, 0)).toBe(1_000_001);
    expect(allocate(-10, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(-10);
    expect(allocate(10, [0, 0])).toEqual([10, 0]);
  });
});

describe("VAT and ETA", () => {
  it("bill with VAT-inclusive prices, discount, service in the VAT base", () => {
    const b = computeBill({ subtotal: 11400, discount: 0, serviceRate: 0.12, vatRate: 0.14, pricesIncludeVat: true, vatOnService: true });
    expect(b.net).toBe(10000);
    expect(b.service).toBe(1200);
    expect(b.vat).toBe(1568);
    expect(b.total).toBe(12768);
    const nb = computeBill({ subtotal: 10000, discount: 1000, serviceRate: 0.12, vatRate: 0.14, pricesIncludeVat: false, vatOnService: false });
    expect(nb.vat).toBe(1260);
    expect(() => computeBill({ subtotal: 100, discount: 200, serviceRate: 0, vatRate: 0.14, pricesIncludeVat: false, vatOnService: false })).toThrow();
  });
  it("VAT inside a gross amount", () => expect(vatInside(11400, 0.14)).toBe(1400));
  it("VAT returns carry a credit forward", () => {
    const r = vatReturns([{ month: "2026-11", output: 1000, input: 1500 }, { month: "2026-12", output: 2000, input: 300 }]);
    expect(r[0]).toMatchObject({ payable: 0, carryOut: 500 });
    expect(r[1]).toMatchObject({ carryIn: 500, payable: 1200, carryOut: 0 });
    expect(vatDueDate("2026-12")).toBe("2027-01-31");
    expect(vatDueDate("2027-01")).toBe("2027-02-28");
  });
  it("ETA readiness lists what is missing", () => {
    const r = etaReadiness({ rin: "123456789", companyName: "مطعم", activityCode: "5610", branchCode: "0", address: { governate: "القاهرة", regionCity: "الزمالك", street: "26 يوليو", buildingNumber: "5" }, posSerial: "SN1", posOsVersion: "android 14", envPresent: { ETA_CLIENT_ID: false, ETA_CLIENT_SECRET: true }, itemsTotal: 10, itemsCoded: 9, environment: "preprod", lastSubmitOk: null });
    expect(r.ready).toBe(false);
    expect(r.items.filter((i) => !i.ok).map((i) => i.id)).toEqual(["client_id", "codes", "test"]);
    expect(r.score).toBe(70);
  });
  it("money formatting", () => {
    expect(fmtEgp(123450)).toBe("1,234.50 ج.م");
    expect(fmtEgp(-5, { currency: false })).toBe("-0.05");
  });
});
