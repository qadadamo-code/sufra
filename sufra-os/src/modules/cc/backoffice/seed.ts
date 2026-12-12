/**
 * Generic Egyptian demo data for the back office (no Westeros data): two branches (الزمالك، المعادي) and a central
 * store, a month of sales / purchases / payroll / waste books, drawers, custody, stock, recipes, printers, approvals,
 * audit and backups. Deterministic (seeded PRNG) so the tests and the screens always show the same figures.
 */
import type { ApprovalRule, AuditEntry, BackupRun, BankDeposit, Batch, BudgetLine, CustodyItem, DrawerSession, Journal, Period, Printer, PrintJob, PrintTemplate, PurchaseDoc, PurchaseOrder, Recipe, RouteRule, SafeMove, SaleDoc, StockMove, StoreItem, TempReading, Warehouse, WasteDoc, PayrollDoc, DenomCount } from "@/data/backOfficeTypes";
import { breakdown, expectedCash } from "./cash";
import { ACC } from "./chart";
import { postPayroll, postPurchase, postSale, postWaste, tidy } from "./finance";
import { addDays } from "./money";
import { computeBill } from "./vat";

export const DEMO_TODAY = "2026-12-12";
export const ORG = "org-demo";
export const BRANCHES = [
  { id: "br-zamalek", name: "فرع الزمالك", sales: 0, headcount: 18, area: 220 },
  { id: "br-maadi", name: "فرع المعادي", sales: 0, headcount: 14, area: 160 },
];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// ───────────────────────────── stores ─────────────────────────────
export const WAREHOUSES: Warehouse[] = [
  { id: "wh-central", orgId: ORG, branchId: null, name: "المخزن المركزي", central: true, zones: ["dry", "chilled", "frozen"] },
  { id: "wh-zamalek", orgId: ORG, branchId: "br-zamalek", name: "مخزن الزمالك", central: false, zones: ["dry", "chilled"] },
  { id: "wh-maadi", orgId: ORG, branchId: "br-maadi", name: "مخزن المعادي", central: false, zones: ["dry", "chilled", "frozen"] },
];

const kg = [{ unit: "kg", toBase: 1000 }];
const L = [{ unit: "L", toBase: 1000 }];
const I = (id: string, ar: string, en: string, baseUnit: StoreItem["baseUnit"], units: StoreItem["units"], storage: StoreItem["storage"], category: string, shelfDays: number, lastCost: number, yieldR: number, parZ: number, parM: number): StoreItem => ({
  id, name: { ar, en }, baseUnit, units, storage, category, shelfDays, lastCost, yield: yieldR, par: { "wh-zamalek": parZ, "wh-maadi": parM, "wh-central": (parZ + parM) * 2 },
});

export const ITEMS: StoreItem[] = [
  I("it-rice", "أرز مصري", "Egyptian rice", "g", [...kg, { unit: "شيكارة 25", toBase: 25000 }], "dry", "grains", 365, 4.2, 1, 40000, 30000),
  I("it-lentil", "عدس بجبة", "Brown lentils", "g", kg, "dry", "grains", 365, 6, 1, 15000, 12000),
  I("it-pasta", "مكرونة", "Pasta", "g", kg, "dry", "grains", 365, 3.5, 1, 20000, 15000),
  I("it-tomato", "طماطم", "Tomatoes", "g", [...kg, { unit: "قفص", toBase: 20000 }], "chilled", "veg", 7, 2, 0.9, 30000, 25000),
  I("it-onion", "بصل", "Onions", "g", [...kg, { unit: "شوال", toBase: 20000 }], "dry", "veg", 30, 1.5, 0.85, 25000, 20000),
  I("it-garlic", "ثوم", "Garlic", "g", kg, "dry", "veg", 60, 8, 0.8, 3000, 2000),
  I("it-lemon", "ليمون", "Lemons", "g", kg, "chilled", "veg", 14, 3, 0.5, 5000, 4000),
  I("it-potato", "بطاطس", "Potatoes", "g", kg, "dry", "veg", 21, 1.8, 0.8, 40000, 30000),
  I("it-oil", "زيت خليط", "Blended oil", "ml", [...L, { unit: "جركن 18", toBase: 18000 }], "dry", "oil", 180, 0.8, 1, 36000, 30000),
  I("it-cumin", "كمون", "Cumin", "g", kg, "dry", "spice", 365, 30, 1, 1000, 800),
  I("it-chicken", "فراخ مخلية", "Boneless chicken", "g", kg, "chilled", "protein", 3, 16, 0.92, 20000, 15000),
  I("it-beef", "لحم مفروم", "Minced beef", "g", kg, "chilled", "protein", 2, 45, 0.95, 10000, 8000),
  I("it-fava", "فول مدمس", "Cooked fava beans", "g", kg, "chilled", "legume", 2, 3, 1, 15000, 12000),
  I("it-tahini", "طحينة", "Tahini", "g", kg, "dry", "condiment", 180, 15, 1, 5000, 4000),
  I("it-feta", "جبنة بيضاء", "White cheese", "g", kg, "chilled", "dairy", 10, 12, 1, 6000, 5000),
  I("it-bread", "عيش بلدي", "Baladi bread", "pc", [{ unit: "ربطة 10", toBase: 10 }], "ambient", "bakery", 1, 150, 1, 300, 250),
  I("it-box", "علبة تيك أواي", "Takeaway box", "pc", [{ unit: "كرتونة 100", toBase: 100 }], "dry", "packaging", 999, 400, 1, 400, 300),
];
ITEMS.forEach((i) => (i.reorderPoint = Object.fromEntries(Object.entries(i.par).map(([w, p]) => [w, Math.round(p * 0.4)]))));

const it = (id: string, qty: number) => ({ ref: { kind: "item" as const, id }, qty });
const rc = (id: string, qty: number) => ({ ref: { kind: "recipe" as const, id }, qty });
export const RECIPES: Recipe[] = [
  { id: "rc-sauce", name: { ar: "صلصة طماطم", en: "Tomato sauce" }, sub: true, yieldQty: 1000, lines: [it("it-tomato", 1100), it("it-onion", 150), it("it-garlic", 30), it("it-oil", 50), it("it-cumin", 5)] },
  { id: "rc-crispy", name: { ar: "تقلية بصل", en: "Crispy onions" }, sub: true, yieldQty: 300, lines: [it("it-onion", 1000), it("it-oil", 200)] },
  { id: "rc-tahini", name: { ar: "طحينة سلطة", en: "Tahini salad" }, sub: true, yieldQty: 500, lines: [it("it-tahini", 250), it("it-lemon", 60), it("it-garlic", 10), it("it-cumin", 3)] },
  { id: "rc-koshary", name: { ar: "كشري", en: "Koshary" }, sub: false, yieldQty: 1, price: 7500, packaging: { takeaway: 400, delivery: 400, aggregator: 400 }, lines: [it("it-rice", 120), it("it-lentil", 60), it("it-pasta", 80), rc("rc-sauce", 150), rc("rc-crispy", 30), it("it-oil", 10)] },
  { id: "rc-foul", name: { ar: "فول بالزيت", en: "Foul with oil" }, sub: false, yieldQty: 1, price: 3500, packaging: { takeaway: 400, delivery: 400 }, lines: [it("it-fava", 200), it("it-oil", 15), it("it-cumin", 2), it("it-bread", 2), it("it-lemon", 10)] },
  { id: "rc-shawarma", name: { ar: "شاورما فراخ", en: "Chicken shawarma" }, sub: false, yieldQty: 1, price: 11000, packaging: { takeaway: 400, delivery: 400, aggregator: 400 }, lines: [it("it-chicken", 180), it("it-garlic", 10), it("it-bread", 1), rc("rc-tahini", 40), it("it-oil", 10)] },
  { id: "rc-kofta", name: { ar: "كفتة مشوية", en: "Grilled kofta" }, sub: false, yieldQty: 1, price: 32000, packaging: { takeaway: 400, delivery: 400, aggregator: 400 }, lines: [it("it-beef", 200), it("it-onion", 40), it("it-potato", 150), it("it-oil", 30), rc("rc-tahini", 50)] },
  { id: "rc-fries", name: { ar: "بطاطس محمرة", en: "French fries" }, sub: false, yieldQty: 1, price: 4000, packaging: { takeaway: 300, delivery: 300 }, lines: [it("it-potato", 250), it("it-oil", 40)] },
  { id: "rc-mish", name: { ar: "جبنة بالطماطم", en: "Cheese with tomato" }, sub: false, yieldQty: 1, price: 4500, lines: [it("it-feta", 120), it("it-tomato", 80), it("it-oil", 10), it("it-bread", 1)] },
];

export const BATCHES: Batch[] = (() => {
  const out: Batch[] = [];
  let n = 0;
  const b = (itemId: string, wh: string, qty: number, cost: number, recv: number, exp: number | null) => out.push({ id: `bt-${++n}`, itemId, warehouseId: wh, qty, unitCost: cost, receivedAt: addDays(DEMO_TODAY, -recv), expiresAt: exp === null ? null : addDays(DEMO_TODAY, exp), lot: `L${2600 + n}` });
  b("it-chicken", "wh-zamalek", 6000, 16, 2, 1); b("it-chicken", "wh-zamalek", 10000, 16.5, 0, 3);
  b("it-beef", "wh-zamalek", 4000, 45, 1, 1); b("it-beef", "wh-maadi", 3000, 44, 2, 0);
  b("it-fava", "wh-maadi", 8000, 3, 1, 1); b("it-tomato", "wh-zamalek", 18000, 2, 3, 4);
  b("it-feta", "wh-maadi", 2500, 12, 8, 2); b("it-lemon", "wh-zamalek", 3000, 3, 5, 9);
  b("it-rice", "wh-central", 100000, 4.1, 20, 300); b("it-rice", "wh-zamalek", 25000, 4.2, 3, 340);
  b("it-tomato", "wh-maadi", 6000, 2.1, 9, -1); b("it-bread", "wh-zamalek", 200, 150, 0, 1);
  return out;
})();

/** two weeks of daily stock movement: enough history for the par suggestions (they need ≥ 7 days) */
const DAYS = 14;
export const STOCK_MOVES: StockMove[] = (() => {
  const r = rng(7);
  const out: StockMove[] = [];
  let n = 0;
  for (const item of ITEMS) for (const wh of ["wh-zamalek", "wh-maadi"]) {
    let cost = item.lastCost * 0.95;
    out.push({ id: `mv-${++n}`, itemId: item.id, warehouseId: wh, kind: "receive", qty: item.par[wh] * 1.2, unitCost: cost, at: `${addDays(DEMO_TODAY, -DAYS)}T08:00:00Z` });
    for (let d = DAYS - 1; d >= 0; d--) {
      const use = Math.round((item.par[wh] / 5) * (0.7 + r() * 0.6));
      out.push({ id: `mv-${++n}`, itemId: item.id, warehouseId: wh, kind: "issue", qty: -use, unitCost: 0, at: `${addDays(DEMO_TODAY, -d)}T20:00:00Z` });
      if (d % 4 === 0) {
        cost = cost * (1 + (r() - 0.3) * 0.04);
        out.push({ id: `mv-${++n}`, itemId: item.id, warehouseId: wh, kind: "receive", qty: Math.round(item.par[wh] * 0.85), unitCost: cost, at: `${addDays(DEMO_TODAY, -d)}T07:00:00Z` });
      }
    }
  }
  return out;
})();

export const TEMP_READINGS: TempReading[] = (() => {
  const out: TempReading[] = [];
  let n = 0;
  const day = addDays(DEMO_TODAY, -1);
  for (let h = 0; h < 24; h += 2) {
    const t = `${day}T${String(h).padStart(2, "0")}:00:00Z`;
    // the Zamalek chiller fails from 10:00 to 14:00
    out.push({ id: `tp-${++n}`, warehouseId: "wh-zamalek", zone: "chilled", at: t, celsius: h >= 10 && h <= 14 ? 8 + (h - 10) / 2 : 3.5, by: "kitchen-1" });
    out.push({ id: `tp-${++n}`, warehouseId: "wh-maadi", zone: "frozen", at: t, celsius: -19.5, by: "kitchen-2" });
    out.push({ id: `tp-${++n}`, warehouseId: "wh-central", zone: "chilled", at: t, celsius: 2.8, by: "store-1" });
  }
  return out;
})();

export const PURCHASE_ORDERS: PurchaseOrder[] = [
  { id: "po-101", supplierId: "sup-elnour", warehouseId: "wh-zamalek", state: "sent", lines: [{ itemId: "it-chicken", qty: 20000, unitPrice: 16 }, { itemId: "it-tomato", qty: 20000, unitPrice: 2 }, { itemId: "it-onion", qty: 20000, unitPrice: 1.5 }] },
  { id: "po-102", supplierId: "sup-delta", warehouseId: "wh-maadi", state: "sent", marketGrnId: "grn-mkt-55", lines: [{ itemId: "it-rice", qty: 50000, unitPrice: 4.2 }, { itemId: "it-oil", qty: 36000, unitPrice: 0.8 }] },
];

// ───────────────────────────── books ─────────────────────────────
const CHANNELS: SaleDoc["channel"][] = ["dine_in", "dine_in", "takeaway", "delivery", "aggregator"];
export function demoSales(): SaleDoc[] {
  const r = rng(42);
  const out: SaleDoc[] = [];
  for (let d = 29; d >= 0; d--) {
    const date = addDays(DEMO_TODAY, -d);
    for (const b of BRANCHES) {
      const weekend = [4, 5].includes(new Date(`${date}T12:00:00Z`).getUTCDay());
      const base = (b.id === "br-zamalek" ? 9_000_000 : 6_500_000) * (weekend ? 1.3 : 1) * (0.85 + r() * 0.3);
      const channel = CHANNELS[Math.floor(r() * CHANNELS.length)];
      const subtotal = Math.round(base / 100) * 100;
      const bill = computeBill({ subtotal, discount: Math.round(subtotal * 0.02), serviceRate: channel === "dine_in" ? 0.12 : 0, vatRate: 0.14, pricesIncludeVat: true, vatOnService: true });
      const total = bill.total;
      const cash = Math.round(total * 0.45), card = Math.round(total * 0.3), wallet = Math.round(total * 0.1);
      out.push({
        id: `s-${b.id}-${date}`, orgId: ORG, branchId: b.id, date, channel,
        net: bill.net, discount: bill.discount, service: bill.service, vat: bill.vat,
        payments: [{ method: "cash", amount: cash }, { method: "card", amount: card }, { method: "wallet", amount: wallet }, { method: "aggregator", amount: total - cash - card - wallet }],
        cogs: Math.round(bill.net * (0.29 + r() * 0.04)),
      });
    }
  }
  return out;
}

export function demoJournals(): Journal[] {
  const out: Journal[] = [];
  const open = addDays(DEMO_TODAY, -31);
  // opening position: capital in the bank, equipment, inventory
  for (const b of BRANCHES) {
    out.push({ id: `je-open-${b.id}`, orgId: ORG, branchId: b.id, date: open, source: "manual", ref: "opening", memo: "أرصدة افتتاحية", status: "posted", lines: tidy([
      { account: ACC.bank, debit: 150_000_000, credit: 0 }, { account: ACC.equipment, debit: 120_000_000, credit: 0 }, { account: ACC.furniture, debit: 60_000_000, credit: 0 },
      { account: ACC.invFood, debit: 15_000_000, credit: 0 }, { account: ACC.safe, debit: 2_000_000, credit: 0 }, { account: ACC.capital, debit: 0, credit: 347_000_000 },
    ]) });
  }
  for (const s of demoSales()) out.push(postSale(s));
  const r = rng(9);
  const purchases: PurchaseDoc[] = [];
  for (let d = 28; d >= 0; d -= 3) for (const b of BRANCHES) {
    const net = Math.round((b.id === "br-zamalek" ? 7_500_000 : 5_200_000) * (0.9 + r() * 0.2));
    purchases.push({ id: `p-${b.id}-${d}`, orgId: ORG, branchId: b.id, date: addDays(DEMO_TODAY, -d), supplierId: "sup-elnour", net, vat: Math.round(net * 0.14 * 0.3), paid: d % 2 ? net : 0, paidFrom: "bank", category: "food" });
  }
  for (const p of purchases) out.push(postPurchase(p));
  for (const b of BRANCHES) {
    const pay: PayrollDoc = { id: `pr-${b.id}-2026-11`, orgId: ORG, branchId: b.id, month: "2026-11", gross: b.headcount * 900_000, employeeInsurance: b.headcount * 99_000, employerInsurance: b.headcount * 168_750, incomeTax: b.headcount * 25_000, advancesRecovered: 150_000 };
    out.push(postPayroll(pay));
    out.push({ id: `je-rent-${b.id}`, orgId: ORG, branchId: b.id, date: addDays(DEMO_TODAY, -12), source: "manual", ref: "rent-11", memo: "إيجار نوفمبر", status: "posted", lines: tidy([{ account: ACC.rent, debit: b.area * 250_000, credit: 0 }, { account: ACC.bank, debit: 0, credit: b.area * 250_000 }]) });
    out.push({ id: `je-dep-${b.id}`, orgId: ORG, branchId: b.id, date: addDays(DEMO_TODAY, -12), source: "depreciation", ref: "dep-11", memo: "إهلاك نوفمبر", status: "posted", lines: tidy([{ account: ACC.depreciation, debit: 2_500_000, credit: 0 }, { account: ACC.accumDep, debit: 0, credit: 2_500_000 }]) });
    const ws: WasteDoc[] = [{ id: `w-${b.id}-1`, orgId: ORG, branchId: b.id, date: addDays(DEMO_TODAY, -5), value: 180_000, reason: "expired" }, { id: `w-${b.id}-2`, orgId: ORG, branchId: b.id, date: addDays(DEMO_TODAY, -2), value: 95_000, reason: "staff_meal" }];
    for (const w of ws) out.push(postWaste(w));
  }
  out.push({ id: "je-draft-1", orgId: ORG, branchId: "br-maadi", date: addDays(DEMO_TODAY, -1), source: "manual", ref: "adj", memo: "تسوية مقترحة", status: "draft", lines: [{ account: ACC.admin, debit: 120_000, credit: 0 }, { account: ACC.safe, debit: 0, credit: 120_000 }] });
  return out;
}

export const BUDGET: BudgetLine[] = BRANCHES.flatMap((b) => {
  const m = DEMO_TODAY.slice(0, 7);
  const k = b.id === "br-zamalek" ? 1 : 0.72;
  return [
    { account: ACC.salesFood, month: m, branchId: b.id, amount: Math.round(230_000_000 * k) },
    { account: ACC.foodCost, month: m, branchId: b.id, amount: Math.round(68_000_000 * k) },
    { account: ACC.waste, month: m, branchId: b.id, amount: 150_000 },
    { account: ACC.salaries, month: m, branchId: b.id, amount: Math.round(16_000_000 * k) },
    { account: ACC.rent, month: m, branchId: b.id, amount: b.area * 250_000 },
  ];
});

export const PERIODS: Period[] = [
  { month: "2026-10", branchId: "all", state: "locked", lockedBy: "accountant", lockedAt: "2026-11-06T10:00:00Z" },
  { month: "2026-11", branchId: "all", state: "soft_closed" },
  { month: "2026-12", branchId: "all", state: "open" },
];

// ───────────────────────────── cash ─────────────────────────────
const CASHIERS = ["cashier-mona", "cashier-hassan", "cashier-youssef", "cashier-nada"];
export const CASHIER_NAMES: Record<string, string> = { "cashier-mona": "منى", "cashier-hassan": "حسن", "cashier-youssef": "يوسف", "cashier-nada": "ندى" };

export const DRAWERS: DrawerSession[] = (() => {
  const r = rng(11);
  const out: DrawerSession[] = [];
  let n = 0;
  for (let d = 9; d >= 0; d--) for (const [i, cashierId] of CASHIERS.entries()) {
    const day = addDays(DEMO_TODAY, -d);
    const branchId = i < 2 ? "br-zamalek" : "br-maadi";
    const sales = Math.round((1_500_000 + r() * 2_500_000) / 100) * 100;
    const s: DrawerSession = {
      id: `dr-${++n}`, orgId: ORG, branchId, deviceId: `pos-${branchId}-${(i % 2) + 1}`, cashierId, openedAt: `${day}T09:00:00Z`, closedAt: `${day}T17:00:00Z`, state: d === 0 && i === 0 ? "open" : "counted", float: 100_000,
      voids: cashierId === "cashier-youssef" && d % 3 === 0 ? 4 : Math.floor(r() * 2),
      moves: [
        { id: `m${n}a`, kind: "sale", amount: sales, at: `${day}T13:00:00Z`, by: cashierId },
        { id: `m${n}b`, kind: "drop", amount: 1_000_000, at: `${day}T14:00:00Z`, by: cashierId, approvedBy: "manager" },
        { id: `m${n}c`, kind: "pay_out", amount: 15_000, at: `${day}T15:00:00Z`, by: cashierId, reason: "supplier" },
      ],
    };
    if (s.state !== "open") {
      let diff = Math.round((r() - 0.5) * 1200);
      if (cashierId === "cashier-youssef" && d % 3 === 0) diff = -(8_000 + Math.round(r() * 6000));
      if (cashierId === "cashier-nada" && d === 4) diff = 25_000;
      diff = Math.round(diff / 25) * 25;
      s.counted = breakdown(expectedCash(s) + diff).count as DenomCount;
    }
    out.push(s);
  }
  return out;
})();

export const SAFE_MOVES: SafeMove[] = [
  { id: "sf-1", branchId: "br-zamalek", at: `${addDays(DEMO_TODAY, -2)}T14:10:00Z`, kind: "drop_in", amount: 2_000_000, by: "manager", witness: "accountant" },
  { id: "sf-2", branchId: "br-zamalek", at: `${addDays(DEMO_TODAY, -1)}T14:10:00Z`, kind: "drop_in", amount: 2_200_000, by: "manager", witness: "accountant" },
  { id: "sf-3", branchId: "br-zamalek", at: `${addDays(DEMO_TODAY, -1)}T18:00:00Z`, kind: "deposit_out", amount: 3_000_000, by: "accountant", witness: "manager", ref: "dep-1" },
  { id: "sf-4", branchId: "br-zamalek", at: `${DEMO_TODAY}T08:30:00Z`, kind: "float_out", amount: 200_000, by: "manager" },
  { id: "sf-5", branchId: "br-zamalek", at: `${DEMO_TODAY}T10:00:00Z`, kind: "petty_out", amount: 150_000, by: "manager" },
];
export const DEPOSITS: BankDeposit[] = [
  { id: "dep-1", branchId: "br-zamalek", slip: "BM-77120", amount: 3_000_000, preparedAt: `${addDays(DEMO_TODAY, -1)}T18:00:00Z`, state: "in_transit" },
  { id: "dep-0", branchId: "br-maadi", slip: "CIB-55012", amount: 2_400_000, preparedAt: `${addDays(DEMO_TODAY, -5)}T18:00:00Z`, state: "in_transit" },
  { id: "dep-x", branchId: "br-maadi", slip: "CIB-54990", amount: 1_900_000, preparedAt: `${addDays(DEMO_TODAY, -8)}T18:00:00Z`, state: "banked", bankedAmount: 1_900_000, bankedAt: `${addDays(DEMO_TODAY, -7)}T11:00:00Z` },
];
export const PETTY = { limit: 300_000, cashOnHand: 118_000, vouchers: [
  { id: "pv-1", amount: 45_000, category: "صيانة", at: `${addDays(DEMO_TODAY, -3)}T11:00:00Z`, receipt: true },
  { id: "pv-2", amount: 22_000, category: "مواصلات", at: `${addDays(DEMO_TODAY, -2)}T11:00:00Z`, receipt: false },
  { id: "pv-3", amount: 115_000, category: "غاز", at: `${addDays(DEMO_TODAY, -1)}T11:00:00Z`, receipt: true },
] };

// ───────────────────────────── custody ─────────────────────────────
export const EMPLOYEES: Record<string, string> = { "emp-ahmed": "أحمد سعيد (مشتريات)", "emp-sara": "سارة علي (مديرة فرع)", "emp-khaled": "خالد محمود (شيف)", "emp-omar": "عمر فتحي (دليفري)" };
export const CUSTODY: CustodyItem[] = [
  { id: "cu-1", orgId: ORG, branchId: "br-zamalek", employeeId: "emp-ahmed", kind: "cash", title: "مشتريات سوق العبور", amount: 300_000, issuedAt: addDays(DEMO_TODAY, -3), dueAt: addDays(DEMO_TODAY, 2), state: "partially_settled", returned: 0, handover: { signedBy: "emp-ahmed", at: addDays(DEMO_TODAY, -3) }, receipts: [{ id: "rc-1", amount: 180_000, date: addDays(DEMO_TODAY, -2), vendor: "خضار العبور", category: "خضار", photo: true, approved: true }] },
  { id: "cu-2", orgId: ORG, branchId: "br-maadi", employeeId: "emp-ahmed", kind: "cash", title: "صيانة التكييف", amount: 250_000, issuedAt: addDays(DEMO_TODAY, -40), dueAt: addDays(DEMO_TODAY, -33), state: "handed", returned: 0, handover: { signedBy: "emp-ahmed", at: addDays(DEMO_TODAY, -40) }, receipts: [] },
  { id: "cu-3", orgId: ORG, branchId: "br-zamalek", employeeId: "emp-sara", kind: "asset", title: "تابلت ويتر Samsung A9", amount: 900_000, issuedAt: addDays(DEMO_TODAY, -120), dueAt: addDays(DEMO_TODAY, 245), state: "handed", returned: 0, handover: { signedBy: "emp-sara", at: addDays(DEMO_TODAY, -120), condition: "new" }, receipts: [] },
  { id: "cu-4", orgId: ORG, branchId: "br-zamalek", employeeId: "emp-khaled", kind: "asset", title: "طقم سكاكين شيف", amount: 350_000, issuedAt: addDays(DEMO_TODAY, -200), dueAt: addDays(DEMO_TODAY, 165), state: "handed", returned: 0, handover: { signedBy: "emp-khaled", at: addDays(DEMO_TODAY, -200), condition: "good" }, receipts: [] },
  { id: "cu-5", orgId: ORG, branchId: "br-maadi", employeeId: "emp-omar", kind: "cash", title: "فكة دليفري", amount: 50_000, issuedAt: addDays(DEMO_TODAY, -15), dueAt: addDays(DEMO_TODAY, -8), state: "handed", returned: 0, receipts: [] },
  { id: "cu-6", orgId: ORG, branchId: "br-maadi", employeeId: "emp-khaled", kind: "cash", title: "شراء بهارات", amount: 80_000, issuedAt: addDays(DEMO_TODAY, -1), dueAt: addDays(DEMO_TODAY, 6), state: "requested", returned: 0, receipts: [] },
];
export const LEAVING = ["emp-omar"];

// ───────────────────────────── printing ─────────────────────────────
export const PRINTERS: Printer[] = [
  { id: "pr-z-cash", branchId: "br-zamalek", name: "كاشير الزمالك", kind: "receipt", connection: "lan", address: "192.168.1.50", width: 80, online: true, copies: 1, codepage: "raster" },
  { id: "pr-z-hot", branchId: "br-zamalek", name: "مطبخ ساخن", kind: "kitchen", station: "hot", connection: "lan", address: "192.168.1.51", width: 80, online: false, failoverId: "pr-z-cold", copies: 1, codepage: "cp864" },
  { id: "pr-z-cold", branchId: "br-zamalek", name: "مطبخ بارد وسلطات", kind: "kitchen", station: "cold", connection: "lan", address: "192.168.1.52", width: 80, online: true, failoverId: "pr-z-cash", copies: 1, codepage: "cp864" },
  { id: "pr-z-bar", branchId: "br-zamalek", name: "البار", kind: "kitchen", station: "bar", connection: "bluetooth", address: "BT:5C:21", width: 58, online: true, copies: 1, codepage: "raster" },
  { id: "pr-z-label", branchId: "br-zamalek", name: "ملصقات المخزن", kind: "label", connection: "usb", address: "usb://zebra", width: 58, online: true, copies: 1, codepage: "raster" },
  { id: "pr-m-cash", branchId: "br-maadi", name: "كاشير المعادي", kind: "receipt", connection: "lan", address: "10.0.0.20", width: 80, online: true, copies: 1, codepage: "raster" },
  { id: "pr-m-kit", branchId: "br-maadi", name: "مطبخ المعادي", kind: "kitchen", station: "hot", connection: "cloud", address: "cloud://m-kit", width: 80, online: true, failoverId: "pr-m-cash", copies: 2, codepage: "raster" },
];
export const ROUTES: RouteRule[] = [
  { id: "rt-1", branchId: "br-zamalek", category: "grill", station: "hot", printerId: "pr-z-hot", priority: 1 },
  { id: "rt-2", branchId: "br-zamalek", category: "koshary", station: "hot", printerId: "pr-z-hot", priority: 1 },
  { id: "rt-3", branchId: "br-zamalek", category: "salads", station: "cold", printerId: "pr-z-cold", priority: 1 },
  { id: "rt-4", branchId: "br-zamalek", category: "drinks", station: "bar", printerId: "pr-z-bar", priority: 1 },
  { id: "rt-5", branchId: "br-zamalek", channel: "delivery", station: "pack", printerId: "pr-z-cash", priority: 0 },
  { id: "rt-6", branchId: "br-maadi", station: "hot", printerId: "pr-m-kit", priority: 0 },
];
export const PRINT_JOBS: PrintJob[] = [
  { id: "pj-1", printerId: "pr-z-cash", kind: "receipt", ref: "chk-1201", createdAt: `${DEMO_TODAY}T12:00:00Z`, state: "printed", attempts: 1 },
  { id: "pj-2", printerId: "pr-z-hot", kind: "kitchen", ref: "ord-881", createdAt: `${DEMO_TODAY}T12:01:00Z`, state: "failed", attempts: 2 },
  { id: "pj-3", printerId: "pr-z-hot", kind: "kitchen", ref: "ord-882", createdAt: `${DEMO_TODAY}T12:02:00Z`, state: "sending", attempts: 1 },
  { id: "pj-4", printerId: "pr-m-kit", kind: "kitchen", ref: "ord-450", createdAt: `${DEMO_TODAY}T12:03:00Z`, state: "printed", attempts: 1 },
  { id: "pj-5", printerId: "pr-z-bar", kind: "kitchen", ref: "ord-883", createdAt: `${DEMO_TODAY}T12:04:00Z`, state: "failed", attempts: 5 },
  { id: "pj-6", printerId: "pr-z-cash", kind: "receipt", ref: "chk-1201", createdAt: `${DEMO_TODAY}T12:10:00Z`, state: "printed", attempts: 1, reprintOf: "pj-1", reason: "الزبون طلب نسخة", by: "manager" },
];
export const TEMPLATES: PrintTemplate[] = [
  { id: "tp-receipt", kind: "receipt", name: "فاتورة الكاشير", width: 80, blocks: [{ t: "logo" }, { t: "text", text: "{branch}", align: "center", bold: true }, { t: "field", label: "رقم الفاتورة", field: "number" }, { t: "field", label: "التاريخ", field: "date" }, { t: "line" }, { t: "items" }, { t: "line" }, { t: "totals" }, { t: "qr", field: "eta" }, { t: "text", text: "شكراً لزيارتكم", align: "center" }] },
  { id: "tp-kitchen", kind: "kitchen", name: "طلبية المطبخ", width: 80, blocks: [{ t: "text", text: "{station}", align: "center", bold: true, size: 2 }, { t: "field", label: "طلب", field: "order" }, { t: "field", label: "ترابيزة", field: "table" }, { t: "line" }, { t: "items" }] },
  { id: "tp-label", kind: "label", name: "ملصق دفعة", width: 58, blocks: [{ t: "text", text: "{item}", bold: true }, { t: "field", label: "الدفعة", field: "lot" }, { t: "field", label: "الإنتاج", field: "made" }, { t: "field", label: "الصلاحية", field: "expiresAt" }, { t: "barcode", field: "lot" }, { t: "items" }] },
];

// ───────────────────────────── control panel ─────────────────────────────
export const APPROVAL_RULES: ApprovalRule[] = [
  { id: "ap-1", action: "pay_out", minAmount: 20_000, chain: ["manager"], expiresMin: 15 },
  { id: "ap-2", action: "pay_out", minAmount: 200_000, chain: ["manager", "owner"], expiresMin: 60 },
  { id: "ap-3", action: "adjustment", minAmount: 20_000, chain: ["manager"], expiresMin: 120 },
  { id: "ap-4", action: "manual_journal", minAmount: 500_000, chain: ["accountant", "owner"], expiresMin: 1440 },
  { id: "ap-5", action: "custody_issue", minAmount: 0, chain: ["manager"], expiresMin: 720 },
  { id: "ap-6", action: "custody_writeoff", minAmount: 0, chain: ["accountant", "owner"], expiresMin: 1440 },
  { id: "ap-7", action: "period_unlock", minAmount: 0, chain: ["owner"], expiresMin: 60 },
  { id: "ap-8", action: "waste", minAmount: 50_000, chain: ["manager"], expiresMin: 240 },
  { id: "ap-9", action: "reprint", minAmount: 0, chain: ["manager"], expiresMin: 10 },
  { id: "ap-10", action: "pay_out", minAmount: 10_000, chain: ["manager"], expiresMin: 15, branchId: "br-maadi" },
];
export const AUDIT: AuditEntry[] = [
  { id: "au-1", at: `${DEMO_TODAY}T12:10:00Z`, actor: "تامر فؤاد", role: "manager", action: "print.reprint", entity: "print_job", entityId: "pj-1", branchId: "br-zamalek", device: "pos-br-zamalek-1", after: { reason: "الزبون طلب نسخة" } },
  { id: "au-2", at: `${DEMO_TODAY}T09:05:00Z`, actor: "هالة منصور", role: "accountant", action: "settings.update", entity: "setting", entityId: "cash.tolerance", before: { value: 500 }, after: { value: 1000 } },
  { id: "au-3", at: `${addDays(DEMO_TODAY, -1)}T22:40:00Z`, actor: "يوسف", role: "cashier", action: "drawer.close", entity: "drawer", entityId: "dr-35", branchId: "br-maadi", after: { diff: -12000 } },
  { id: "au-4", at: `${addDays(DEMO_TODAY, -1)}T18:00:00Z`, actor: "هالة منصور", role: "accountant", action: "cash.deposit", entity: "deposit", entityId: "dep-1", branchId: "br-zamalek", after: { amount: 3_000_000 } },
  { id: "au-5", at: `${addDays(DEMO_TODAY, -2)}T10:00:00Z`, actor: "كريم الشريف", role: "owner", action: "perm.grant", entity: "role", entityId: "accountant", after: { permission: "purchasing.manage" } },
  { id: "au-6", at: `${addDays(DEMO_TODAY, -3)}T16:20:00Z`, actor: "خالد محمود", role: "chef", action: "stock.waste", entity: "waste", entityId: "w-br-zamalek-1", branchId: "br-zamalek", after: { value: 180_000, reason: "expired" } },
  { id: "au-7", at: `${addDays(DEMO_TODAY, -6)}T11:00:00Z`, actor: "هالة منصور", role: "accountant", action: "period.lock", entity: "period", entityId: "2026-10", before: { state: "soft_closed" }, after: { state: "locked" } },
];
export const BACKUPS: BackupRun[] = [
  { id: "bk-1", at: `${addDays(DEMO_TODAY, -2)}T02:00:00Z`, kind: "auto", ok: true, sizeMb: 412, tables: 96 },
  { id: "bk-2", at: `${addDays(DEMO_TODAY, -1)}T02:00:00Z`, kind: "auto", ok: true, sizeMb: 415, tables: 96 },
  { id: "bk-3", at: `${DEMO_TODAY}T02:00:00Z`, kind: "auto", ok: false, sizeMb: 0, tables: 0 },
];
