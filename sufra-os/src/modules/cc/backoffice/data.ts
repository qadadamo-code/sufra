/**
 * What the back-office screens show: the demo books and registers run through the pure rules once (memoised), plus
 * the setting overrides the viewer saved on this device. Until the bo_* tables (migration 0115) are wired into the
 * sync layer, the screens read this demo set; the rules are the same ones the live data will go through.
 */
import type { SettingValue } from "@/data/backOfficeTypes";
import { overShortByCashier, safeBalance, pettyStatus, depositsInTransitTooLong } from "./cash";
import { ageing, custodyAlerts } from "./custody";
import { backupStatus, ownerSetup } from "./control";
import { balanceSheet, budgetVsActual, cashFlow, closeChecklist, consolidate, profitAndLoss, trialBalance } from "./finance";
import { indexItems, indexRecipes, portionCost, rollUp, suggestPrice } from "./recipes";
import * as seed from "./seed";
import { cashAnomalies, expiryPush, foodCostDrift, smartAlerts, suggestPar, voidThenShort } from "./smart";
import { excursions, onHand, reorderNeed, value } from "./stores";
import { etaReadiness, vatReturns } from "./vat";
import { addDays } from "./money";

let cache: ReturnType<typeof build> | null = null;
export const backOffice = () => (cache ??= build());

function build() {
  const today = seed.DEMO_TODAY;
  const journals = seed.demoJournals();
  const tb = trialBalance(journals);
  const monthTb = trialBalance(journals, undefined, { from: `${today.slice(0, 7)}-01` });
  const byBranch = Object.fromEntries(seed.BRANCHES.map((b) => [b.id, trialBalance(journals, undefined, { branchId: b.id })]));
  const pnl = profitAndLoss(tb);
  const pnlByBranch = Object.fromEntries(seed.BRANCHES.map((b) => [b.id, profitAndLoss(byBranch[b.id])]));
  const bs = balanceSheet(tb);
  const cf = cashFlow(trialBalance(journals, undefined, { to: addDays(today, -31) }), tb);
  const budget = seed.BRANCHES.flatMap((b) => budgetVsActual(seed.BUDGET, trialBalance(journals, undefined, { from: `${today.slice(0, 7)}-01`, branchId: b.id }), { month: today.slice(0, 7), branchId: b.id, thresholdPct: 10 }).map((r) => ({ ...r, branchId: b.id })));
  const consolidated = consolidate(byBranch);
  const outputVat = (m: string) => journals.filter((j) => j.status === "posted" && j.date.startsWith(m)).flatMap((j) => j.lines).filter((l) => l.account === "2110").reduce((a, l) => a + l.credit - l.debit, 0);
  const inputVat = (m: string) => journals.filter((j) => j.status === "posted" && j.date.startsWith(m)).flatMap((j) => j.lines).filter((l) => l.account === "1150").reduce((a, l) => a + l.debit - l.credit, 0);
  const vat = vatReturns(["2026-11", "2026-12"].map((m) => ({ month: m, output: outputVat(m), input: inputVat(m) })));
  const eta = etaReadiness({ rin: "312456789", companyName: "شركة سفرة للمطاعم", activityCode: "5610", branchCode: "0", address: { governate: "القاهرة", regionCity: "الزمالك", street: "26 يوليو", buildingNumber: "12" }, posSerial: "SUNMI-T2-0091", posOsVersion: "Android 13", envPresent: { ETA_CLIENT_ID: false, ETA_CLIENT_SECRET: false }, itemsTotal: seed.RECIPES.filter((r) => !r.sub).length, itemsCoded: 4, environment: "preprod", lastSubmitOk: null });
  const close = closeChecklist({ drafts: journals.filter((j) => j.status === "draft").length, pendingApprovals: 0, openDrawers: seed.DRAWERS.filter((d) => d.state === "open").length, unpostedCounts: 1, unreconciledDeposits: seed.DEPOSITS.filter((d) => d.state !== "banked").length, unsettledCustody: seed.CUSTODY.filter((c) => c.state === "handed" || c.state === "partially_settled").length, trialBalanced: bs.balanced, vatFiled: false });

  // cash
  const cashiers = overShortByCashier(seed.DRAWERS);
  const safe = safeBalance(seed.SAFE_MOVES, 1_000_000);
  const petty = pettyStatus(seed.PETTY.limit, seed.PETTY.vouchers, seed.PETTY.cashOnHand);
  const lateDeposits = depositsInTransitTooLong(seed.DEPOSITS, today, 2);

  // custody
  const custodyAge = ageing(seed.CUSTODY, today);
  const custodyAlertList = custodyAlerts(seed.CUSTODY, { today, leaving: seed.LEAVING, maxOpenPerEmployee: 500_000, graceDays: 2 });

  // stores
  const items = indexItems(seed.ITEMS), recipes = indexRecipes(seed.RECIPES);
  const stock = seed.ITEMS.flatMap((it) => ["wh-zamalek", "wh-maadi"].map((wh) => {
    const ms = seed.STOCK_MOVES.filter((m) => m.itemId === it.id && m.warehouseId === wh);
    const fifo = value(ms, "fifo"), wac = value(ms, "wac");
    const qty = onHand(seed.STOCK_MOVES, it.id, wh);
    return { item: it, warehouseId: wh, qty, fifo, wac, need: reorderNeed(it, wh, qty) };
  }));
  const temps = excursions(seed.TEMP_READINGS);
  const parSuggestions = seed.ITEMS.slice(0, 12).map((it) => {
    const daily = seed.STOCK_MOVES.filter((m) => m.itemId === it.id && m.warehouseId === "wh-zamalek" && m.kind === "issue").map((m) => -m.qty);
    const s = suggestPar(daily, { leadDays: 2, coverDays: 3, serviceLevel: "95" });
    return { item: it, current: it.par["wh-zamalek"], suggested: s?.par ?? it.par["wh-zamalek"], rop: s?.reorderPoint ?? 0 };
  });

  // recipes
  const dishes = seed.RECIPES.filter((r) => !r.sub).map((r) => {
    const cost = portionCost(r.id, items, recipes);
    const s = suggestPrice(cost, { targetPct: 30, vatRate: 0.14, pricesIncludeVat: true, stepPt: 500 });
    return { recipe: r, cost, takeaway: portionCost(r.id, items, recipes, "takeaway"), price: r.price ?? 0, fc: r.price ? (cost / (r.price / 1.14)) * 100 : 0, suggested: s };
  });
  // a month ago chicken and beef were 8% cheaper: the drift the smart layer sees
  const before = new Map(items);
  for (const id of ["it-chicken", "it-beef"]) before.set(id, { ...items.get(id)!, lastCost: items.get(id)!.lastCost / 1.08 });
  const drift = foodCostDrift(dishes.map((d) => ({ recipeId: d.recipe.id, before: portionCost(d.recipe.id, before, recipes), after: d.cost, price: d.price })), 5, 0.14);
  const onionWhatIf = rollUp("it-onion", 2.5, items, recipes);

  // smart
  const cashA = cashAnomalies(seed.DRAWERS, 2);
  const fraud = voidThenShort(seed.DRAWERS, { voids: 3, repeats: 2 });
  const expiry = expiryPush(seed.BATCHES, seed.ITEMS, seed.RECIPES, today, 2);
  const backup = backupStatus(seed.BACKUPS, `${today}T09:00:00Z`, 24);
  const setup = ownerSetup(new Set());
  const alerts = smartAlerts({
    cash: cashA, fraud, drift, expiry,
    par: parSuggestions.filter((p) => Math.abs(p.suggested - p.current) / p.current > 0.2).slice(0, 4).map((p) => ({ itemId: p.item.id, name: p.item.name.ar, current: p.current, suggested: p.suggested })),
    extra: [
      ...temps.filter((t) => t.critical).map((t) => ({ id: `tmp-${t.warehouseId}`, kind: "temperature" as const, severity: "critical" as const, title: { ar: "خروج عن درجة الحرارة", en: "Temperature excursion" }, detail: `${t.warehouseId} ${t.zone}: ${t.worst}° لمدة ${t.minutes} دقيقة`, ref: t.warehouseId })),
      ...custodyAlertList.filter((a) => a.kind === "overdue" || a.kind === "exit_open").map((a) => ({ id: `cu-${a.id}`, kind: "custody_overdue" as const, severity: "warn" as const, title: { ar: a.kind === "exit_open" ? "موظف مغادر بعهدة مفتوحة" : "عهدة متأخرة", en: "Custody" }, detail: `${seed.EMPLOYEES[a.employeeId] ?? a.employeeId}: ${(a.amount / 100).toFixed(2)} ج.م${a.days ? ` — ${a.days} يوم` : ""}` })),
      ...budget.filter((b) => b.flagged).map((b) => ({ id: `bg-${b.branchId}-${b.account}`, kind: "budget_overrun" as const, severity: "warn" as const, title: { ar: "تجاوز الموازنة", en: "Budget overrun" }, detail: `${b.branchId} ${b.account}: ${b.variancePct.toFixed(0)}%` })),
      ...(backup.state !== "ok" ? [{ id: "backup", kind: "backup_stale" as const, severity: "warn" as const, title: { ar: "النسخة الاحتياطية", en: "Backup" }, detail: `آخر نسخة ناجحة منذ ${Math.round(backup.ageHours ?? 0)} ساعة، وفشلت آخر محاولة` }] : []),
      ...(!eta.ready ? [{ id: "eta", kind: "eta_not_ready" as const, severity: "info" as const, title: { ar: "الفاتورة الإلكترونية غير جاهزة", en: "ETA not ready" }, detail: `الجاهزية ${eta.score}%` }] : []),
    ],
  });

  return { today, journals, tb, monthTb, byBranch, pnl, pnlByBranch, bs, cf, budget, consolidated, vat, eta, close, cashiers, safe, petty, lateDeposits, custodyAge, custodyAlertList, stock, temps, parSuggestions, dishes, drift, onionWhatIf, cashA, fraud, expiry, backup, setup, alerts };
}

// ───────────────────────────── per-device setting overrides ─────────────────────────────
const KEY = "sufra.bo.settings";
export function loadOverrides(): SettingValue[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return raw ? (JSON.parse(raw) as SettingValue[]) : [];
  } catch {
    return [];
  }
}
export function saveOverrides(v: SettingValue[]) {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(v));
  } catch {
    /* private mode: the change lives until reload */
  }
}
