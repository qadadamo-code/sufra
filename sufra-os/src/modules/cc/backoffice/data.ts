/**
 * What the back-office screens show: the restaurant's stored back office (`BoSet`, see ./store.ts) run through the pure
 * rules once per change. `build` is pure; `BoProvider` (./live.tsx) feeds it the live rows.
 */
import { overShortByCashier, safeBalance, pettyStatus, depositsInTransitTooLong } from "./cash";
import { ageing, custodyAlerts } from "./custody";
import { backupStatus, ownerSetup, resolveSetting } from "./control";
import { balanceSheet, budgetVsActual, cashFlow, closeChecklist, consolidate, profitAndLoss, trialBalance } from "./finance";
import { indexItems, indexRecipes, portionCost, rollUp, suggestPrice } from "./recipes";
import { cashAnomalies, expiryPush, foodCostDrift, smartAlerts, suggestPar, voidThenShort } from "./smart";
import { excursions, onHand, reorderNeed, value } from "./stores";
import { etaReadiness, vatReturns } from "./vat";
import { addDays, monthOf } from "./money";
import { EGYPT_RESTAURANT_COA } from "./chart";
import type { BoSet } from "./store";

/** today in Cairo, YYYY-MM-DD */
export const cairoToday = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

export type BackOffice = ReturnType<typeof build>;

export function build(set: BoSet, today: string, branchId?: string) {
  const seed = { BRANCHES: set.branches, BUDGET: set.budget, DRAWERS: set.drawers, DEPOSITS: set.deposits, CUSTODY: set.custody, SAFE_MOVES: set.safeMoves, PETTY: set.petty, LEAVING: set.leaving, EMPLOYEES: set.employees, ITEMS: set.items, RECIPES: set.recipes, STOCK_MOVES: set.stockMoves, TEMP_READINGS: set.tempReadings, BATCHES: set.batches, BACKUPS: set.backups };
  const S = <T,>(key: string) => resolveSetting<T>(key, { orgId: set.org, branchId }, set.settings).value;
  const chart = [...EGYPT_RESTAURANT_COA, ...set.accounts.filter((a) => !EGYPT_RESTAURANT_COA.some((x) => x.code === a.code))];
  const journals = set.journals;
  const vatRate = S<number>("fin.vatRate") / 100;
  const tb = trialBalance(journals, chart);
  const monthTb = trialBalance(journals, chart, { from: `${today.slice(0, 7)}-01` });
  const byBranch = Object.fromEntries(seed.BRANCHES.map((b) => [b.id, trialBalance(journals, chart, { branchId: b.id })]));
  const pnl = profitAndLoss(tb, chart);
  const pnlByBranch = Object.fromEntries(seed.BRANCHES.map((b) => [b.id, profitAndLoss(byBranch[b.id], chart)]));
  const bs = balanceSheet(tb, chart);
  const cf = cashFlow(trialBalance(journals, chart, { to: addDays(today, -31) }), tb);
  const budget = seed.BRANCHES.flatMap((b) => budgetVsActual(seed.BUDGET, trialBalance(journals, chart, { from: `${today.slice(0, 7)}-01`, branchId: b.id }), { month: today.slice(0, 7), branchId: b.id, thresholdPct: S<number>("fin.budgetFlagPct") }).map((r) => ({ ...r, branchId: b.id })));
  const consolidated = consolidate(byBranch);
  const outputVat = (m: string) => journals.filter((j) => j.status === "posted" && j.date.startsWith(m)).flatMap((j) => j.lines).filter((l) => l.account === "2110").reduce((a, l) => a + l.credit - l.debit, 0);
  const inputVat = (m: string) => journals.filter((j) => j.status === "posted" && j.date.startsWith(m)).flatMap((j) => j.lines).filter((l) => l.account === "1150").reduce((a, l) => a + l.debit - l.credit, 0);
  const vat = vatReturns([monthOf(addDays(`${today.slice(0, 7)}-01`, -1)), today.slice(0, 7)].map((m) => ({ month: m, output: outputVat(m), input: inputVat(m) })));
  const eta = etaReadiness({ rin: "312456789", companyName: "شركة سفرة للمطاعم", activityCode: "5610", branchCode: "0", address: { governate: "القاهرة", regionCity: "الزمالك", street: "26 يوليو", buildingNumber: "12" }, posSerial: "SUNMI-T2-0091", posOsVersion: "Android 13", envPresent: { ETA_CLIENT_ID: false, ETA_CLIENT_SECRET: false }, itemsTotal: seed.RECIPES.filter((r) => !r.sub).length, itemsCoded: Math.min(4, seed.RECIPES.filter((r) => !r.sub).length), environment: S<"preprod" | "prod">("fin.etaEnvironment"), lastSubmitOk: null });
  const close = closeChecklist({ drafts: journals.filter((j) => j.status === "draft").length, pendingApprovals: 0, openDrawers: seed.DRAWERS.filter((d) => d.state === "open").length, unpostedCounts: 1, unreconciledDeposits: seed.DEPOSITS.filter((d) => d.state !== "banked").length, unsettledCustody: seed.CUSTODY.filter((c) => c.state === "handed" || c.state === "partially_settled").length, trialBalanced: bs.balanced, vatFiled: false });

  // cash
  const cashiers = overShortByCashier(seed.DRAWERS);
  const safe = safeBalance(seed.SAFE_MOVES, seed.SAFE_MOVES.length ? 1_000_000 : 0);
  const petty = pettyStatus(seed.PETTY.limit, seed.PETTY.vouchers, seed.PETTY.cashOnHand);
  const lateDeposits = depositsInTransitTooLong(seed.DEPOSITS, today, S<number>("cash.depositTransitDays"));

  // custody
  const custodyAge = ageing(seed.CUSTODY, today);
  const custodyAlertList = custodyAlerts(seed.CUSTODY, { today, leaving: seed.LEAVING, maxOpenPerEmployee: S<number>("cust.maxOpenPerEmployee"), graceDays: S<number>("cust.graceDays") });

  // stores
  const items = indexItems(seed.ITEMS), recipes = indexRecipes(seed.RECIPES);
  const stores = set.warehouses.filter((w) => !w.central).map((w) => w.id);
  const home = stores[0] ?? set.warehouses[0]?.id ?? "";
  const stock = seed.ITEMS.flatMap((it) => stores.map((wh) => {
    const ms = seed.STOCK_MOVES.filter((m) => m.itemId === it.id && m.warehouseId === wh);
    const fifo = value(ms, "fifo"), wac = value(ms, "wac");
    const qty = onHand(seed.STOCK_MOVES, it.id, wh);
    return { item: it, warehouseId: wh, qty, fifo, wac, need: reorderNeed(it, wh, qty) };
  }));
  const temps = excursions(seed.TEMP_READINGS, undefined, S<number>("stk.tempCriticalMinutes"));
  const parSuggestions = seed.ITEMS.slice(0, 12).map((it) => {
    const daily = seed.STOCK_MOVES.filter((m) => m.itemId === it.id && m.warehouseId === home && m.kind === "issue").map((m) => -m.qty);
    const s = suggestPar(daily, { leadDays: S<number>("ai.parLeadDays"), coverDays: S<number>("ai.parCoverDays"), serviceLevel: S<"90" | "95" | "98">("ai.serviceLevel") });
    const current = it.par[home] ?? 0;
    return { item: it, current, suggested: s?.par ?? current, rop: s?.reorderPoint ?? 0 };
  });

  // recipes
  const dishes = seed.RECIPES.filter((r) => !r.sub).map((r) => {
    const cost = portionCost(r.id, items, recipes);
    const s = suggestPrice(cost, { targetPct: S<number>("rcp.targetFoodCostPct"), vatRate, pricesIncludeVat: S<boolean>("fin.pricesIncludeVat"), stepPt: S<number>("rcp.priceStep") });
    return { recipe: r, cost, takeaway: portionCost(r.id, items, recipes, "takeaway"), price: r.price ?? 0, fc: r.price ? (cost / (r.price / (1 + vatRate))) * 100 : 0, suggested: s };
  });
  // a month ago chicken and beef were 8% cheaper: the drift the smart layer sees
  const before = new Map(items);
  for (const id of ["it-chicken", "it-beef"]) if (items.has(id)) before.set(id, { ...items.get(id)!, lastCost: items.get(id)!.lastCost / 1.08 });
  const drift = foodCostDrift(dishes.map((d) => ({ recipeId: d.recipe.id, before: portionCost(d.recipe.id, before, recipes), after: d.cost, price: d.price })), S<number>("rcp.driftAlertPct"), vatRate);
  const onionWhatIf = items.has("it-onion") ? rollUp("it-onion", 2.5, items, recipes) : [];

  // smart
  const cashA = cashAnomalies(seed.DRAWERS, S<number>("ai.cashZ"), S<number>("cash.tolerance"));
  const fraud = voidThenShort(seed.DRAWERS, { voids: S<number>("ai.fraudVoids"), repeats: S<number>("ai.fraudRepeats") });
  const expiry = expiryPush(seed.BATCHES, seed.ITEMS, seed.RECIPES, today, S<number>("ai.expiryPushDays"));
  const backup = backupStatus(seed.BACKUPS, `${today}T09:00:00Z`, S<number>("ctl.backupRpoHours"));
  const setup = ownerSetup(new Set());
  const bn = (id: string) => set.branches.find((b) => b.id === id)?.name ?? id;
  const wn = (id: string) => set.warehouses.find((w) => w.id === id)?.name ?? id;
  const smartOn = S<boolean>("ai.enabled");
  const alerts = !smartOn ? [] : smartAlerts({
    cash: cashA, fraud, drift, expiry,
    par: parSuggestions.filter((p) => p.current > 0 && Math.abs(p.suggested - p.current) / p.current > 0.2).slice(0, 4).map((p) => ({ itemId: p.item.id, name: p.item.name.ar, current: p.current, suggested: p.suggested })),
    extra: [
      ...temps.filter((t) => t.critical).map((t) => ({ id: `tmp-${t.warehouseId}`, kind: "temperature" as const, severity: "critical" as const, title: { ar: "خروج عن درجة الحرارة", en: "Temperature excursion" }, detail: `${wn(t.warehouseId)} ${t.zone}: ${t.worst}° لمدة ${t.minutes} دقيقة`, ref: t.warehouseId })),
      ...custodyAlertList.filter((a) => a.kind === "overdue" || a.kind === "exit_open").map((a) => ({ id: `cu-${a.id}`, kind: "custody_overdue" as const, severity: "warn" as const, title: { ar: a.kind === "exit_open" ? "موظف مغادر بعهدة مفتوحة" : "عهدة متأخرة", en: "Custody" }, detail: `${seed.EMPLOYEES[a.employeeId] ?? a.employeeId}: ${(a.amount / 100).toFixed(2)} ج.م${a.days ? ` — ${a.days} يوم` : ""}` })),
      ...budget.filter((b) => b.flagged).map((b) => ({ id: `bg-${b.branchId}-${b.account}`, kind: "budget_overrun" as const, severity: "warn" as const, title: { ar: "تجاوز الموازنة", en: "Budget overrun" }, detail: `${bn(b.branchId)} ${b.account}: ${b.variancePct.toFixed(0)}%` })),
      ...(backup.state !== "ok" ? [{ id: "backup", kind: "backup_stale" as const, severity: "warn" as const, title: { ar: "النسخة الاحتياطية", en: "Backup" }, detail: `آخر نسخة ناجحة منذ ${Math.round(backup.ageHours ?? 0)} ساعة، وفشلت آخر محاولة` }] : []),
      ...(!eta.ready ? [{ id: "eta", kind: "eta_not_ready" as const, severity: "info" as const, title: { ar: "الفاتورة الإلكترونية غير جاهزة", en: "ETA not ready" }, detail: `الجاهزية ${eta.score}%` }] : []),
    ],
  });

  return { set, chart, S, today, bn, wn, home, stores, journals, tb, monthTb, byBranch, pnl, pnlByBranch, bs, cf, budget, consolidated, vat, eta, close, cashiers, safe, petty, lateDeposits, custodyAge, custodyAlertList, stock, temps, parSuggestions, dishes, drift, onionWhatIf, cashA, fraud, expiry, backup, setup, alerts };
}
