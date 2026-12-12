/**
 * المالية — auto-posting rules (sales, purchases, payroll, waste, cash over/short), the balance guard, trial balance,
 * P&L / balance sheet / cash flow, budgets vs actuals, period close & lock, cost-centre allocation and multi-branch
 * consolidation. Pure functions: the screens and the sync layer pass rows in and store what comes out.
 */
import type { BoAccount, BudgetLine, Journal, JournalLine, PayrollDoc, Period, PurchaseDoc, Pt, SaleDoc, SaleTender, WasteDoc } from "@/data/backOfficeTypes";
import { ACC, EGYPT_RESTAURANT_COA, debitNormal } from "./chart";
import { allocate, pct, sumPt } from "./money";

export class PostingError extends Error {}

export interface PostingOptions {
  /** where the 12% service goes: income of the restaurant, or a liability shared out to staff */
  serviceTreatment: "revenue" | "liability";
  /** book cost of sales from the recipe roll-up with each sale (perpetual) or only at month-end count (periodic) */
  perpetualCogs: boolean;
  /** cost centre code per branch (defaults to the branch id) */
  costCentreOf?: (branchId: string) => string;
}
export const DEFAULT_POSTING: PostingOptions = { serviceTreatment: "revenue", perpetualCogs: true };

const L = (account: string, debit: Pt, credit: Pt, costCentre?: string, memo?: string): JournalLine => ({ account, debit, credit, ...(costCentre ? { costCentre } : {}), ...(memo ? { memo } : {}) });

export const totals = (lines: readonly JournalLine[]) => ({ debit: sumPt(lines.map((l) => l.debit)), credit: sumPt(lines.map((l) => l.credit)) });
export const isBalanced = (lines: readonly JournalLine[]) => {
  const t = totals(lines);
  return t.debit === t.credit && t.debit > 0;
};

/** drop zero lines, merge same account+centre, reject negatives and unbalanced entries */
export function tidy(lines: JournalLine[]): JournalLine[] {
  const m = new Map<string, JournalLine>();
  for (const l of lines) {
    if (l.debit < 0 || l.credit < 0) throw new PostingError(`negative line on ${l.account}`);
    if (!Number.isInteger(l.debit) || !Number.isInteger(l.credit)) throw new PostingError(`fractional piastres on ${l.account}`);
    if (l.debit === 0 && l.credit === 0) continue;
    const k = `${l.account}|${l.costCentre ?? ""}`;
    const prev = m.get(k);
    if (!prev) m.set(k, { ...l });
    else {
      const net = prev.debit - prev.credit + l.debit - l.credit;
      prev.debit = net > 0 ? net : 0;
      prev.credit = net < 0 ? -net : 0;
    }
  }
  const out = [...m.values()].filter((l) => l.debit || l.credit);
  if (!isBalanced(out)) {
    const t = totals(out);
    throw new PostingError(`unbalanced: debit ${t.debit} ≠ credit ${t.credit}`);
  }
  return out;
}

const PAY_ACCOUNT: Record<SaleDoc["payments"][number]["method"], string> = {
  cash: ACC.cashDrawers, card: ACC.cardClearing, wallet: ACC.walletClearing, instapay: ACC.walletClearing, aggregator: ACC.aggregatorReceivable, house: ACC.houseReceivable,
};

export const saleTotal = (s: Pick<SaleDoc, "net" | "discount" | "service" | "vat" | "tableTax" | "deliveryFee">) => s.net - s.discount + s.service + s.vat + (s.tableTax ?? 0) + (s.deliveryFee ?? 0);

/**
 * قيد المبيعات: Dr the payment accounts / Cr sales, service, VAT, table tax, delivery fee; Dr discounts.
 * A payment total that differs from the bill by ≤ 1 EGP goes to rounding; more than that refuses to post.
 */
/** the same POS payment fed twice (a retry, a resync) is one tender */
export function uniqueTenders(ps: readonly SaleTender[]): SaleTender[] {
  const seen = new Set<string>();
  return ps.filter((p) => !p.id || (!seen.has(p.id) && !!seen.add(p.id)));
}

/**
 * The lines one tender posts. Foreign cash goes to 1105 at its recorded EGP value and the EGP change leaves the drawer
 * (1101); cash rounding moves the drawer and 4203 together (a gain when the guest paid more, a loss when less).
 */
export function tenderLines(p: SaleTender, cc?: string): JournalLine[] {
  const memo = p.id ? `pay:${p.id}` : undefined;
  const out: JournalLine[] = [];
  if (p.method === "cash" && p.currency && p.fxAmount) {
    const egp = p.tendered ?? Math.floor(p.fxAmount * (p.fxRate ?? 0) * 100 + 1e-6);
    if (!(egp > 0) || !Number.isInteger(egp)) throw new PostingError(`foreign cash ${p.currency} has no EGP value`);
    if (egp < p.amount) throw new PostingError(`foreign cash ${p.currency} worth ${egp} cannot settle ${p.amount}`);
    out.push(L(ACC.fxCash, egp, 0, cc, `${memo ? memo + " " : ""}${p.currency} ${p.fxAmount} @ ${p.fxRate ?? ""}`.trim()), L(ACC.cashDrawers, 0, egp - p.amount, cc, memo));
  } else out.push(L(PAY_ACCOUNT[p.method], p.amount, 0, cc, memo));
  const r = p.method === "cash" ? Math.round(p.rounding ?? 0) : 0;
  if (r > 0) out.push(L(ACC.cashDrawers, r, 0, cc, memo), L(ACC.rounding, 0, r, cc, memo));
  if (r < 0) out.push(L(ACC.rounding, -r, 0, cc, memo), L(ACC.cashDrawers, 0, -r, cc, memo));
  return out;
}

/** POS payments (src/modules/pos, money in Units = 1/1000 piastre) as sale tenders in piastres */
export function tendersFromPos(ps: readonly { id?: string; method: string; amount: number; rounding?: number | null; currency?: string | null; fxAmount?: number | null; fxRate?: number | null; tendered?: number | null; status?: string }[]): SaleTender[] {
  const pt = (u: number) => Math.round(u / 1000);
  const METHOD: Record<string, SaleTender["method"]> = { cash: "cash", card: "card", wallet: "wallet", instapay: "instapay", online: "card", gift_card: "house", employee: "house", customer: "house" };
  return ps.filter((p) => !p.status || p.status === "captured").map((p) => {
    const fx = p.method === "cash" && p.currency && p.fxAmount;
    return {
      ...(p.id ? { id: p.id } : {}), method: METHOD[p.method] ?? "house", amount: pt(p.amount),
      ...(p.rounding ? { rounding: pt(p.rounding) } : {}),
      ...(fx ? { currency: p.currency, fxAmount: p.fxAmount, fxRate: p.fxRate ?? null, tendered: p.tendered != null ? pt(p.tendered) : null } : {}),
    };
  });
}

export function postSale(s: SaleDoc, o: PostingOptions = DEFAULT_POSTING): Journal {
  const cc = o.costCentreOf?.(s.branchId) ?? s.branchId;
  const total = saleTotal(s);
  const tenders = uniqueTenders(s.payments);
  const paid = sumPt(tenders.map((p) => p.amount));
  const diff = paid - total;
  if (Math.abs(diff) > 100) throw new PostingError(`payments ${paid} do not cover the bill ${total}`);
  const lines: JournalLine[] = [
    ...tenders.flatMap((p) => tenderLines(p, cc)),
    L(ACC.discounts, s.discount, 0, cc),
    L(ACC.salesFood, 0, s.net, cc),
    L(o.serviceTreatment === "revenue" ? ACC.serviceIncome : ACC.serviceStaff, 0, s.service, cc),
    L(ACC.vatOutput, 0, s.vat, cc),
    L(ACC.tableTax, 0, s.tableTax ?? 0, cc),
    L(ACC.deliveryIncome, 0, s.deliveryFee ?? 0, cc),
    diff > 0 ? L(ACC.rounding, 0, diff, cc) : L(ACC.rounding, -diff, 0, cc),
  ];
  if (o.perpetualCogs && s.cogs > 0) lines.push(L(ACC.foodCost, s.cogs, 0, cc), L(ACC.invFood, 0, s.cogs, cc));
  return { id: `je-sale-${s.id}`, orgId: s.orgId, branchId: s.branchId, date: s.date, source: "sale", ref: s.id, memo: "مبيعات", status: "posted", lines: tidy(lines) };
}

const PURCHASE_ACCOUNT: Record<PurchaseDoc["category"], string> = { food: ACC.invFood, beverage: ACC.invBeverage, packaging: ACC.invPackaging, cleaning: ACC.cleaning };

/** قيد المشتريات: Dr inventory (or cleaning expense) + VAT input / Cr suppliers; then the payment Dr suppliers / Cr cash or bank */
export function postPurchase(p: PurchaseDoc, o: PostingOptions = DEFAULT_POSTING): Journal {
  const cc = o.costCentreOf?.(p.branchId) ?? p.branchId;
  const gross = p.net + p.vat;
  if (p.paid > gross) throw new PostingError("paid more than the invoice");
  const lines = [L(PURCHASE_ACCOUNT[p.category], p.net, 0, cc), L(ACC.vatInput, p.vat, 0, cc), L(ACC.ap, 0, gross, cc)];
  if (p.paid > 0) lines.push(L(ACC.ap, p.paid, 0, cc), L(p.paidFrom === "bank" ? ACC.bank : ACC.safe, 0, p.paid, cc));
  return { id: `je-pur-${p.id}`, orgId: p.orgId, branchId: p.branchId, date: p.date, source: "purchase", ref: p.id, memo: `مشتريات ${p.supplierId}`, status: "posted", lines: tidy(lines) };
}

/** net pay = gross − employee insurance − income tax − advances recovered */
export const netPay = (p: PayrollDoc) => p.gross - p.employeeInsurance - p.incomeTax - p.advancesRecovered;

/** قيد الرواتب: Dr salaries + employer insurance / Cr insurance payable (both shares), payroll tax, advances, net salaries payable */
export function postPayroll(p: PayrollDoc, o: PostingOptions = DEFAULT_POSTING): Journal {
  const cc = o.costCentreOf?.(p.branchId) ?? p.branchId;
  const net = netPay(p);
  if (net < 0) throw new PostingError("deductions exceed gross pay");
  const lines = [
    L(ACC.salaries, p.gross, 0, cc), L(ACC.employerInsurance, p.employerInsurance, 0, cc),
    L(ACC.insurancePayable, 0, p.employeeInsurance + p.employerInsurance, cc), L(ACC.payrollTax, 0, p.incomeTax, cc),
    L(ACC.staffAdvances, 0, p.advancesRecovered, cc), L(ACC.salariesPayable, 0, net, cc),
  ];
  return { id: `je-pay-${p.id}`, orgId: p.orgId, branchId: p.branchId, date: `${p.month}-28`, source: "payroll", ref: p.id, memo: `رواتب ${p.month}`, status: "posted", lines: tidy(lines) };
}

/** قيد الهالك: Dr waste (staff meals for a staff meal) / Cr food inventory */
export function postWaste(w: WasteDoc, o: PostingOptions = DEFAULT_POSTING): Journal {
  const cc = o.costCentreOf?.(w.branchId) ?? w.branchId;
  const exp = w.reason === "staff_meal" ? ACC.staffMeals : ACC.waste;
  return { id: `je-wst-${w.id}`, orgId: w.orgId, branchId: w.branchId, date: w.date, source: "waste", ref: w.id, memo: `هالك: ${w.reason}`, status: "posted", lines: tidy([L(exp, w.value, 0, cc), L(ACC.invFood, 0, w.value, cc)]) };
}

/** فروق الكاشير: a shortage is an expense, an overage other income; the drawer account takes the other side */
export function postCashDifference(x: { id: string; orgId: string; branchId: string; date: string; diff: Pt; cashier: string }): Journal | null {
  if (x.diff === 0) return null;
  const lines = x.diff < 0 ? [L(ACC.cashShort, -x.diff, 0, x.branchId, x.cashier), L(ACC.cashDrawers, 0, -x.diff, x.branchId)] : [L(ACC.cashDrawers, x.diff, 0, x.branchId), L(ACC.cashOver, 0, x.diff, x.branchId, x.cashier)];
  return { id: `je-cash-${x.id}`, orgId: x.orgId, branchId: x.branchId, date: x.date, source: "cash", ref: x.id, memo: "فروق درج", status: "posted", lines: tidy(lines) };
}

/** A reversing entry (same lines, sides swapped) — the only way to undo a posted journal. */
export const reverse = (j: Journal, date: string): Journal => ({
  ...j, id: `${j.id}-rev`, date, memo: `عكس ${j.memo}`, ref: j.id, status: "posted", lines: j.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
});

// ───────────────────────────── trial balance & statements ─────────────────────────────
export interface TbRow { code: string; debit: Pt; credit: Pt; balance: Pt /* in the account's normal direction */ }

export function trialBalance(journals: readonly Journal[], chart: readonly BoAccount[] = EGYPT_RESTAURANT_COA, f: { from?: string; to?: string; branchId?: string } = {}): TbRow[] {
  const m = new Map<string, { d: Pt; c: Pt }>();
  for (const j of journals) {
    if (j.status !== "posted") continue;
    if (f.from && j.date < f.from) continue;
    if (f.to && j.date > f.to) continue;
    if (f.branchId && j.branchId !== f.branchId) continue;
    for (const l of j.lines) {
      const r = m.get(l.account) ?? { d: 0, c: 0 };
      r.d += l.debit;
      r.c += l.credit;
      m.set(l.account, r);
    }
  }
  return [...m.entries()]
    .map(([code, r]) => {
      const acc = chart.find((a) => a.code === code);
      const dn = acc ? debitNormal(acc.cls) : true;
      return { code, debit: r.d, credit: r.c, balance: dn ? r.d - r.c : r.c - r.d };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
}

export interface Pnl {
  sales: Pt; discounts: Pt; netSales: Pt; otherIncome: Pt;
  foodCost: Pt; beverageCost: Pt; packaging: Pt; waste: Pt; cogs: Pt; grossProfit: Pt;
  labour: Pt; occupancy: Pt; marketing: Pt; admin: Pt; depreciation: Pt; finance: Pt; opex: Pt;
  netProfit: Pt;
  foodCostPct: number; labourPct: number; primeCostPct: number; netMarginPct: number;
}

export function profitAndLoss(tb: readonly TbRow[], chart: readonly BoAccount[] = EGYPT_RESTAURANT_COA): Pnl {
  const g = (group: string) => sumPt(tb.filter((r) => chart.find((a) => a.code === r.code)?.group === group).map((r) => r.balance));
  const disc = -(tb.find((r) => r.code === ACC.discounts)?.balance ?? 0); // a debit on a revenue account: negative balance
  const salesAll = g("sales");
  const sales = salesAll + disc;
  const netSales = salesAll;
  const otherIncome = g("other_income");
  const foodCost = g("food_cost"), beverageCost = g("beverage_cost"), packaging = g("packaging"), waste = g("waste");
  const cogs = foodCost + beverageCost + packaging + waste;
  const labour = g("labour"), occupancy = g("occupancy"), marketing = g("marketing"), admin = g("admin"), depreciation = g("depreciation"), finance = g("finance");
  const opex = labour + occupancy + marketing + admin + depreciation + finance;
  const grossProfit = netSales - cogs;
  const netProfit = grossProfit + otherIncome - opex;
  return {
    sales, discounts: disc, netSales, otherIncome, foodCost, beverageCost, packaging, waste, cogs, grossProfit,
    labour, occupancy, marketing, admin, depreciation, finance, opex, netProfit,
    foodCostPct: pct(foodCost + beverageCost, netSales), labourPct: pct(labour, netSales), primeCostPct: pct(cogs + labour, netSales), netMarginPct: pct(netProfit, netSales),
  };
}

export interface BalanceSheet { assets: Pt; liabilities: Pt; equity: Pt; currentProfit: Pt; balanced: boolean; lines: { code: string; cls: string; balance: Pt }[] }

/** Assets = Liabilities + Equity + this period's profit (revenue − expenses not yet closed to retained earnings) */
export function balanceSheet(tb: readonly TbRow[], chart: readonly BoAccount[] = EGYPT_RESTAURANT_COA): BalanceSheet {
  const cls = (c: string) => chart.find((a) => a.code === c)?.cls ?? "asset";
  const sum = (k: string) => sumPt(tb.filter((r) => cls(r.code) === k).map((r) => r.balance));
  const assets = sum("asset"), liabilities = sum("liability"), equity = sum("equity");
  const currentProfit = sum("revenue") - sum("expense");
  return {
    assets, liabilities, equity, currentProfit, balanced: assets === liabilities + equity + currentProfit,
    lines: tb.filter((r) => ["asset", "liability", "equity"].includes(cls(r.code))).map((r) => ({ code: r.code, cls: cls(r.code), balance: r.balance })),
  };
}

export interface CashFlow { netProfit: Pt; nonCash: Pt; workingCapital: Pt; operating: Pt; investing: Pt; financing: Pt; netChange: Pt; cashOpen: Pt; cashClose: Pt; reconciles: boolean }

/**
 * قائمة التدفقات النقدية (indirect): profit, + non-cash (depreciation), − the growth of operating assets / + the growth of
 * operating liabilities, then investing and financing movements. Its net must equal the change in the cash accounts.
 */
export function cashFlow(opening: readonly TbRow[], closing: readonly TbRow[], chart: readonly BoAccount[] = EGYPT_RESTAURANT_COA): CashFlow {
  const acc = (c: string) => chart.find((a) => a.code === c);
  const bal = (tb: readonly TbRow[], c: string) => tb.find((r) => r.code === c)?.balance ?? 0;
  const codes = new Set([...opening, ...closing].map((r) => r.code));
  let cashOpen = 0, cashClose = 0, wc = 0, inv = 0, fin = 0, nonCash = 0;
  for (const c of codes) {
    const a = acc(c);
    if (!a || a.cls === "revenue" || a.cls === "expense") continue;
    const delta = bal(closing, c) - bal(opening, c);
    // an asset that grows uses cash; a liability or equity that grows brings cash in
    const effect = a.cls === "asset" ? -delta : delta;
    if (a.cf === "cash") { cashOpen += bal(opening, c); cashClose += bal(closing, c); }
    else if (a.cf === "operating") wc += effect;
    else if (a.cf === "investing") inv += effect;
    else if (a.cf === "financing") fin += effect;
    else if (a.cf === "noncash" && c === ACC.accumDep) nonCash += delta; // contra asset stored with asset sign: its growth is negative
  }
  // accumulated depreciation is a credit balance on an asset account: its balance falls as depreciation grows
  nonCash = -nonCash;
  const profitOf = (tb: readonly TbRow[]) => profitAndLoss(tb, chart).netProfit;
  const netProfit = profitOf(closing) - profitOf(opening);
  const operating = netProfit + nonCash + wc;
  const netChange = operating + inv + fin;
  return { netProfit, nonCash, workingCapital: wc, operating, investing: inv, financing: fin, netChange, cashOpen, cashClose, reconciles: netChange === cashClose - cashOpen };
}

// ───────────────────────────── budgets ─────────────────────────────
export interface BudgetRow { account: string; budget: Pt; actual: Pt; variance: Pt; variancePct: number; favourable: boolean; flagged: boolean }

/** Budget vs actual for a month/branch; flagged when the unfavourable variance passes `thresholdPct`. */
export function budgetVsActual(budget: readonly BudgetLine[], tb: readonly TbRow[], o: { month: string; branchId: string; thresholdPct: number; chart?: readonly BoAccount[] }): BudgetRow[] {
  const chart = o.chart ?? EGYPT_RESTAURANT_COA;
  return budget
    .filter((b) => b.month === o.month && b.branchId === o.branchId)
    .map((b) => {
      const actual = tb.find((r) => r.code === b.account)?.balance ?? 0;
      const variance = actual - b.amount;
      const isIncome = chart.find((a) => a.code === b.account)?.cls === "revenue";
      const favourable = isIncome ? variance >= 0 : variance <= 0;
      const variancePct = pct(variance, b.amount);
      return { account: b.account, budget: b.amount, actual, variance, variancePct, favourable, flagged: !favourable && Math.abs(variancePct) > o.thresholdPct };
    });
}

// ───────────────────────────── periods ─────────────────────────────
export type PostDecision = { ok: true } | { ok: false; reason: "locked" | "soft_closed" | "future" | "too_old" };

/**
 * May a journal dated `date` be posted now? Locked months refuse everyone; a soft-closed month only takes the
 * accountant/owner; back-dating more than `backdateDays` refuses; dates in the future refuse.
 */
export function canPost(date: string, branchId: string, periods: readonly Period[], o: { role: string; today: string; backdateDays: number }): PostDecision {
  if (date > o.today) return { ok: false, reason: "future" };
  const month = date.slice(0, 7);
  const p = periods.find((x) => x.month === month && x.branchId === branchId) ?? periods.find((x) => x.month === month && x.branchId === "all");
  if (p?.state === "locked") return { ok: false, reason: "locked" };
  if (p?.state === "soft_closed" && !["accountant", "owner"].includes(o.role)) return { ok: false, reason: "soft_closed" };
  const age = (Date.parse(o.today) - Date.parse(date)) / 86_400_000;
  if (age > o.backdateDays && !["accountant", "owner"].includes(o.role)) return { ok: false, reason: "too_old" };
  return { ok: true };
}

export interface CloseCheck { id: string; label: { ar: string; en: string }; ok: boolean; count: number; blocking: boolean }

/** قائمة إقفال الشهر: everything that must be clean before the month is locked */
export function closeChecklist(x: { drafts: number; pendingApprovals: number; openDrawers: number; unpostedCounts: number; unreconciledDeposits: number; unsettledCustody: number; trialBalanced: boolean; vatFiled: boolean }): CloseCheck[] {
  const c = (id: string, ar: string, en: string, count: number, blocking = true): CloseCheck => ({ id, label: { ar, en }, ok: count === 0, count, blocking });
  return [
    c("drafts", "قيود مسودة لم تُرحّل", "Draft journals", x.drafts),
    c("approvals", "قيود تنتظر الموافقة", "Journals awaiting approval", x.pendingApprovals),
    c("drawers", "أدراج كاشير مفتوحة", "Open cash drawers", x.openDrawers),
    c("counts", "جرد لم يُرحّل", "Stock counts not posted", x.unpostedCounts),
    c("deposits", "إيداعات بنكية لم تُطابق", "Unreconciled bank deposits", x.unreconciledDeposits, false),
    c("custody", "عهد لم تُسوّى", "Unsettled custody", x.unsettledCustody, false),
    c("tb", "ميزان المراجعة غير متوازن", "Trial balance out of balance", x.trialBalanced ? 0 : 1),
    c("vat", "إقرار القيمة المضافة لم يُقدّم", "VAT return not filed", x.vatFiled ? 0 : 1, false),
  ];
}
export const readyToLock = (checks: readonly CloseCheck[]) => checks.every((c) => c.ok || !c.blocking);

/** state machine of a period: open → soft_closed → locked; unlock (owner only, with an approval) goes back to soft_closed */
export function periodNext(p: Period, action: "soft_close" | "lock" | "unlock" | "reopen", role: string, at: string): Period {
  const allowed: Record<string, { from: Period["state"][]; to: Period["state"]; roles: string[] }> = {
    soft_close: { from: ["open"], to: "soft_closed", roles: ["accountant", "owner", "admin"] },
    lock: { from: ["soft_closed"], to: "locked", roles: ["accountant", "owner"] },
    unlock: { from: ["locked"], to: "soft_closed", roles: ["owner"] },
    reopen: { from: ["soft_closed"], to: "open", roles: ["owner", "accountant"] },
  };
  const r = allowed[action];
  if (!r.from.includes(p.state)) throw new PostingError(`cannot ${action} a ${p.state} period`);
  if (!r.roles.includes(role)) throw new PostingError(`${role} may not ${action}`);
  return { ...p, state: r.to, ...(r.to === "locked" ? { lockedBy: role, lockedAt: at } : {}) };
}

// ───────────────────────────── cost centres & consolidation ─────────────────────────────
export type Driver = "sales" | "headcount" | "area" | "equal";

/** Spread a shared cost (head-office rent, the accountant's salary …) over branches by a driver; parts sum exactly. */
export function allocateShared(amount: Pt, branches: readonly { id: string; sales: number; headcount: number; area: number }[], driver: Driver): Record<string, Pt> {
  const w = branches.map((b) => (driver === "equal" ? 1 : b[driver]));
  const parts = allocate(amount, w);
  return Object.fromEntries(branches.map((b, i) => [b.id, parts[i]]));
}

export interface Consolidated { tb: TbRow[]; eliminated: Pt; mismatch: Pt; branches: number }

/**
 * المجمّع: add the trial balances of all branches and drop the inter-branch current account (2190), which must net
 * to zero across the group. A non-zero net is reported as `mismatch` so the accountant can chase the missing leg.
 */
export function consolidate(byBranch: Record<string, readonly TbRow[]>): Consolidated {
  const m = new Map<string, TbRow>();
  let inter = 0, eliminated = 0;
  for (const tb of Object.values(byBranch))
    for (const r of tb) {
      if (r.code === ACC.interBranch) { inter += r.balance; eliminated += Math.abs(r.balance); continue; }
      const p = m.get(r.code) ?? { code: r.code, debit: 0, credit: 0, balance: 0 };
      p.debit += r.debit; p.credit += r.credit; p.balance += r.balance;
      m.set(r.code, p);
    }
  return { tb: [...m.values()].sort((a, b) => a.code.localeCompare(b.code)), eliminated, mismatch: inter, branches: Object.keys(byBranch).length };
}

/** a pair of journals for a transfer between branches: each branch books its side against 2190 */
export function interBranchTransfer(x: { id: string; orgId: string; from: string; to: string; date: string; value: Pt; account?: string }): [Journal, Journal] {
  const acc = x.account ?? ACC.invFood;
  return [
    { id: `je-ib-${x.id}-out`, orgId: x.orgId, branchId: x.from, date: x.date, source: "transfer", ref: x.id, memo: `تحويل إلى ${x.to}`, status: "posted", lines: tidy([L(ACC.interBranch, x.value, 0, x.from), L(acc, 0, x.value, x.from)]) },
    { id: `je-ib-${x.id}-in`, orgId: x.orgId, branchId: x.to, date: x.date, source: "transfer", ref: x.id, memo: `تحويل من ${x.from}`, status: "posted", lines: tidy([L(acc, x.value, 0, x.to), L(ACC.interBranch, 0, x.value, x.to)]) },
  ];
}
