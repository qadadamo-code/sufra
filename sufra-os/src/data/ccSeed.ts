/**
 * The Cost Control layer of the Sufra demo ("مطعم سُفرة – الزمالك"): what the cc screens (الكاشير، المنيو، الحسابات،
 * المخازن، المستخدمين، اعدادات التشغيل …) read on top of the base demo rows of ./seed.ts.
 *
 *  - ثوابت النظام (mfgSettings.lists): raw categories and units, user types for every Sufra role with their screens;
 *  - the raw materials get their card (فئة الخام، وحدة التخزين والتصنيع، آخر سعر شراء) and a warehouse type;
 *  - الحسابات: the ready chart of accounts, settings with pay methods tied to the till / card / wallet accounts,
 *    cost centres, the opening balances and 30 days of posted entries (sales, purchases, expenses, salaries);
 *  - المنتجات المصنعة: the preps of the kitchen with their formulas (recipes only; no batches);
 *  - قوائم فتح وقفل الوردية.
 * Everything is fictional and deterministic (seedId), so supabase/seed.sql stays in step (npm run gen:seed).
 */
import { seedId } from "@/lib/id";
import { major, type Units } from "@/lib/money";
import type { FinAccount, FinCentre, FinEntry, FinLine, FinSettings, PayMethodDef } from "./financeTypes";
import type { Localized, MfgCategoryDef, MfgProduct, MfgSettings, MfgUserType, StockCategory, StockRequestLine } from "./types";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";
import { DEMO_STAFF } from "./demoStaff";
import { DEFAULT_LISTS } from "@/modules/cc/lib";
import { DEFAULT_STORAGE_METHODS } from "@/lib/costing/defaults";
import { defaultRows } from "@/modules/checklists/defaults";
import { seedRows } from "@/modules/cc/finance/tree";
import { DEFAULT_SETTINGS } from "@/modules/cc/finance/ops";

const id = (k: string) => seedId(`sufra-zamalek:${k}`);

/** Sufra stock categories → فئة الخام (the constants) and the warehouse type it is kept in */
const RAW_CATEGORY: Record<StockCategory, { label: string; store: string }> = {
  produce: { label: "خضار وفاكهة", store: "cold" },
  meat: { label: "لحوم ودواجن", store: "freezer" },
  fish: { label: "أسماك", store: "freezer" },
  dairy: { label: "ألبان وأجبان", store: "cold" },
  dry: { label: "بقالة جافة", store: "dry" },
  spices: { label: "بهارات", store: "dry" },
  bakery: { label: "مخبوزات", store: "dry" },
  drinks: { label: "مشروبات", store: "dry" },
  packaging: { label: "تغليف", store: "supplies" },
  cleaning: { label: "منظفات", store: "supplies" },
  prep: { label: "تحضيرات", store: "cold" },
};

/**
 * أنواع المستخدمين for the Sufra roles. `role` is the database level the type works at; `screens` are the cc screens
 * its users open (the Sufra modules follow the role's own permissions).
 */
const USER_TYPES: (MfgUserType & { staff: string[] })[] = [
  { id: "admin", name: "إداري", role: "admin", from: 301, count: 100, seePrices: true, staff: ["admin"] },
  {
    id: "manager", name: "مدير الصالة", role: "manager", from: 201, count: 100, seePrices: true, staff: ["manager"],
    screens: ["cc-summary", "cc-stores", "cc-menu", "cc-pos", "cc-callcenter", "cc-orders", "cc-kitchen", "cc-opsset", "cc-waiter", "cc-host", "cc-services", "cc-dispatch", "cc-recipes", "cc-hr", "cc-custody", "cc-printing"],
  },
  { id: "accountant", name: "محاسب", role: "manager", from: 401, count: 100, seePrices: true, staff: ["accountant"], screens: ["cc-summary", "cc-finance", "cc-delivery", "cc-stores", "cc-recipes", "cc-hr", "cc-custody"] },
  { id: "cashier", name: "كاشير", role: "cashier", from: 501, count: 100, staff: ["cashier1", "cashier2"], screens: ["cc-pos", "cc-orders", "cc-kitchen", "cc-callcenter"] },
  { id: "waiter", name: "جرسون", role: "cashier", from: 601, count: 100, staff: ["waiter1", "waiter2", "waiter3"], screens: ["cc-waiter", "cc-host", "cc-services", "cc-orders"] },
  { id: "chef", name: "شيف", role: "chef", from: 1, count: 100, seePrices: true, staff: ["chef"], screens: ["cc-summary", "cc-kitchen", "cc-stores", "cc-recipes", "cc-menu", "cc-constants"] },
  { id: "kitchen", name: "مساعد مطبخ", role: "kitchen", from: 101, count: 100, staff: ["kitchen"], screens: ["cc-kitchen", "cc-stores"] },
  { id: "driver", name: "مندوب توصيل", role: "kitchen", from: 701, count: 100, staff: ["delivery", "delivery2", "delivery3"], screens: ["cc-driver"] },
];

/** فئات الأصناف المصنعة of an Egyptian kitchen (the constants start from these; the restaurant edits them) */
const SUFRA_CATEGORIES: MfgCategoryDef[] = [
  { id: "cold_sauce", name: { ar: "صوصات وسلطات باردة", en: "Cold sauces & dips" }, code: 1, burger: null },
  { id: "hot_sauce", name: { ar: "صوصات ساخنة", en: "Hot sauces" }, code: 2, burger: null },
  { id: "marinade", name: { ar: "تتبيلات وخلطات", en: "Marinades & mixes" }, code: 3, burger: null },
  { id: "rice", name: { ar: "رز ونشويات", en: "Rice & starches" }, code: 4, burger: null },
  { id: "dough", name: { ar: "عجائن", en: "Doughs" }, code: 5, burger: null },
  { id: "other", name: { ar: "أخرى", en: "Other" }, code: 6, burger: null },
];

/** a posted entry of the demo books */
interface EntryDraft { key: string; date: string; kind: FinEntry["kind"]; memo: string; lines: FinLine[]; source?: string }

export function addCostControl(data: SeedData, now: Date) {
  const R = DEMO_RESTAURANT_ID;
  const B = DEMO_BRANCH_ID;
  const created = new Date(now.getTime() - 90 * 86_400_000).toISOString();
  const base = (k: string) => ({ id: id(k), restaurantId: R, createdAt: created, updatedAt: created });
  const L = (ar: string, en: string): Localized => ({ ar, en });
  const dayOf = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);

  /* ── raw materials: their card for المخازن / أصناف البيع ── */
  const usedCategories = new Set<string>();
  data.stockItems = data.stockItems.map((it) => {
    if (it.restaurantId !== R || it.spec) return it;
    const c = RAW_CATEGORY[it.category] ?? RAW_CATEGORY.dry;
    const buy = it.packs[0] ?? null;
    const unit = it.baseUnit === "g" ? "كيلو" : it.baseUnit === "ml" ? "لتر" : "قطعة";
    const unitFactor = it.baseUnit === "pc" ? 1 : 1000;
    const factor = buy?.factor ?? unitFactor;
    if (it.kind === "raw") usedCategories.add(c.label);
    return {
      ...it, mfg: it.kind === "raw",
      spec: {
        image: null, category: c.label, storageUnit: buy?.name.ar ?? unit, mfgUnit: unit, perStorage: Math.round((factor / unitFactor) * 1000) / 1000,
        lastPrice: Math.round(it.lastCost * factor), lastPurchaseDate: created.slice(0, 10), expiryDate: null, storeType: c.store,
      },
    };
  });
  const storeTypeOf: Record<string, string> = { fridge: "cold", freezer: "freezer", store: "dry", kitchen: "cold", bar: "dry", central: "dry" };
  data.storageLocations = data.storageLocations.map((l, i) => (l.restaurantId === R ? { ...l, code: l.code ?? i + 1, type: l.type ?? storeTypeOf[l.kind] ?? "dry", keeperId: l.keeperId ?? staffId("chef") } : l));
  data.branches = data.branches.map((b) => (b.id === B ? { ...b, code: b.code ?? 1, managerId: b.managerId ?? staffId("manager"), isCentral: false } : b));

  /* ── المنتجات المصنعة: the kitchen's own preps with their formulas (no batches: Sufra ships no manufacturing screens) ── */
  const PREP_CATEGORY: Record<string, string> = {
    "صوص طحينة": "cold_sauce", "ثومية": "cold_sauce", "صلصة طماطم مطبوخة": "hot_sauce", "صوص بشاميل": "hot_sauce",
    "خلطة كفتة": "marinade", "خلطة محشي": "marinade", "رز بالشعرية (مطبوخ)": "rice", "عجينة طعمية": "dough",
  };
  const prepRecipe = new Map(data.recipes.filter((r) => r.restaurantId === R && r.ownerType === "prep").map((r) => [r.ownerId, r]));
  const preps = data.stockItems.filter((i) => i.restaurantId === R && i.kind === "prep");
  const perCategory: Record<string, number> = {};
  data.mfgProducts = [
    ...data.mfgProducts,
    ...preps.map((it, i): MfgProduct => {
      const category = PREP_CATEGORY[it.name.ar] ?? "other";
      const cat = SUFRA_CATEGORIES.find((c) => c.id === category)!;
      const n = (perCategory[category] = (perCategory[category] ?? 0) + 1);
      const r = prepRecipe.get(it.id);
      // the formula for one kilo of the prep (the inventory recipe is written for its own yield)
      const per = r && r.yieldQty > 0 ? 1000 / r.yieldQty : 1;
      const lines = (r?.lines ?? []).filter((l) => l.qty > 0).map((l) => ({ itemId: l.itemId, qty: Math.round(l.qty * per * 10) / 10 }));
      return {
        ...base(`mfg:product:${it.id}`), code: String((cat.code - 1) * 100 + n), name: it.name, category, categoryCode: cat.code, method: "weight", chickenMode: null,
        recipeDefined: lines.length > 0, recipeType: category === "marinade" ? "marinade" : "main", unit: "kg", portionGrams: null, storageMethod: "GN 1/2",
        storageTemp: "chilled", shelfLifeDays: it.shelfLifeDays ?? 3, ingredientsText: "", lines, packaging: [], stockItemId: it.id, active: true, sort: i + 1,
      };
    }),
  ];

  /* ── طلبات الشراء: the chef asks for what runs low; one is in progress, one was received last week ── */
  const raw = data.stockItems.filter((i) => i.restaurantId === R && i.kind === "raw");
  const reqLine = (it: (typeof raw)[number], qty: number, extra: Partial<StockRequestLine> = {}): StockRequestLine => ({ itemId: it.id, name: it.name, qty, unit: it.spec?.storageUnit ?? it.packs[0]?.name.ar ?? "قطعة", kind: "raw", ...extra });
  const pick = (cat: StockCategory, n: number) => raw.filter((i) => i.category === cat).slice(0, n);
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const chef = { id: staffId("chef"), name: "الشيف صابر" };
  const reqBase = (k: string, h: number) => ({ ...base(`request:${k}`), createdAt: at(h), updatedAt: at(h) });
  const meat = pick("meat", 3), produce = pick("produce", 4), dairy = pick("dairy", 2), dry = pick("dry", 3);
  data.stockRequests = [
    ...data.stockRequests,
    {
      ...reqBase("p1", 3), kind: "purchase", number: 1, at: at(3), dueDate: dayOf(-1), branchLocationId: null, branchId: B, lines: [...meat.map((i, n) => reqLine(i, 10 + n * 5)), ...produce.map((i) => reqLine(i, 2))],
      keeperId: chef.id, keeperName: chef.name, status: "new", note: "للويك إند: لحمة وفراخ وخضار", toLocationId: id("location:fridge"), history: [{ at: at(3), by: chef.id, name: chef.name, action: "new" }],
    },
    {
      ...reqBase("p2", 28), kind: "purchase", number: 2, at: at(28), dueDate: dayOf(0), branchLocationId: null, branchId: B, lines: [...dairy.map((i) => reqLine(i, 6)), ...dry.map((i) => reqLine(i, 3))],
      keeperId: chef.id, keeperName: chef.name, status: "in_progress", note: "", toLocationId: id("location:store"),
      history: [{ at: at(28), by: chef.id, name: chef.name, action: "new" }, { at: at(20), by: staffId("manager"), name: "تامر فؤاد", action: "in_progress", note: "اتطلب من المورد" }],
    },
    {
      ...reqBase("p3", 24 * 6), kind: "purchase", number: 3, at: at(24 * 6), dueDate: dayOf(5), branchLocationId: null, branchId: B, lines: produce.slice(0, 3).map((i) => reqLine(i, 4, { receivedQty: 4 })),
      keeperId: chef.id, keeperName: chef.name, status: "done", note: "", toLocationId: id("location:fridge"), receivedAt: at(24 * 5),
      history: [{ at: at(24 * 6), by: chef.id, name: chef.name, action: "new" }, { at: at(24 * 5), by: chef.id, name: chef.name, action: "received" }],
    },
  ];

  /* ── ثوابت النظام + أنواع المستخدمين ── */
  const userTypeOf: Record<string, string> = {};
  for (const t of USER_TYPES) for (const k of t.staff) userTypeOf[staffId(k)] = t.id;
  const chefs = DEMO_STAFF.filter((s) => s.role === "chef" || s.role === "kitchen");
  const settings: MfgSettings = {
    ...base("mfg-settings"), id: R,
    chefCodes: Object.fromEntries(chefs.map((s, i) => [staffId(s.key), i + 1])),
    productCategories: SUFRA_CATEGORIES,
    meatTypes: [],
    storageMethods: DEFAULT_STORAGE_METHODS,
    chickenItemId: null,
    rawFatItemId: null,
    mincedChickenItemId: null,
    productLocationId: id("location:fridge"),
    lists: {
      ...DEFAULT_LISTS,
      rawCategories: [...new Set([...usedCategories, ...DEFAULT_LISTS.rawCategories])],
      storageUnits: [...new Set([...DEFAULT_LISTS.storageUnits, ...data.stockItems.filter((s) => s.restaurantId === R).map((s) => s.spec?.storageUnit ?? "").filter(Boolean)])],
      userTypes: USER_TYPES.map(({ staff: _staff, ...t }) => t),
      userTypeOf,
      callCenterOn: true,
      menuCostWarnPct: 38,
    },
  };
  data.mfgSettings = [...data.mfgSettings.filter((s) => s.restaurantId !== R), settings];

  /* ── قوائم فتح وقفل الوردية ── */
  data.checklistTemplates = [...data.checklistTemplates, ...defaultRows().map((d) => ({ ...base(`checklist:${d.k}`), ...d.row }))];

  /* ── الحسابات: the chart ── */
  const accountId = (code: string) => id(`fin:acc:${code}`);
  const accounts: FinAccount[] = seedRows(new Set()).map((r) => ({ ...base(`fin:acc:${r.code}`), id: accountId(r.code), ...r }));
  // a till of its own for the Zamalek branch under خزائن الفروع
  const tillCode = "11010201";
  const tillParent = accounts.find((a) => a.code === "110102");
  if (tillParent) {
    tillParent.postable = false;
    accounts.push({ ...tillParent, ...base(`fin:acc:${tillCode}`), id: accountId(tillCode), code: tillCode, parentCode: "110102", name: L("خزينة فرع الزمالك", "Zamalek till"), postable: true, system: null, branchId: B, linkType: "branch", linkId: B });
  }
  const has = new Set(accounts.map((a) => a.code));
  // journal lines point at the account row (its id), like every entry the app posts
  const code = (c: string) => {
    if (!has.has(c)) throw new Error(`demo books: no account ${c}`);
    return accountId(c);
  };

  const pay = (k: string, name: string, b: PayMethodDef["base"], acc: string, extra: Partial<PayMethodDef> = {}): PayMethodDef => ({ id: id(`fin:pay:${k}`), name, base: b, accountId: accountId(acc), active: true, ...extra });
  const finSettings: FinSettings = {
    ...base("fin:settings"),
    data: {
      ...DEFAULT_SETTINGS,
      // the stock moves of the demo before today are already in the books below (purchases, cost of sales), so the
      // automatic stock entries start today
      startDate: now.toISOString().slice(0, 10),
      denominations: [0.5, 1, 5, 10, 20, 50, 100, 200],
      payMethods: {
        sales: [
          pay("cash", "كاش", "cash", tillCode),
          pay("card", "فيزا", "card", "110301"),
          pay("instapay", "انستاباي", "instapay", "110302"),
          pay("vodafone", "فودافون كاش", "wallet", "110303"),
        ],
        buying: [pay("buy-safe", "من الخزينة الرئيسية", undefined, "110101"), pay("buy-bank", "تحويل بنكي", undefined, "1102")],
      },
    },
  };
  const centres: FinCentre[] = [
    { ...base("fin:centre:zm"), code: "1", name: L("فرع الزمالك", "Zamalek branch"), parentId: null, branchId: B, active: true },
    { ...base("fin:centre:kitchen"), code: "101", name: L("المطبخ", "Kitchen"), parentId: id("fin:centre:zm"), branchId: B, active: true },
    { ...base("fin:centre:hall"), code: "102", name: L("الصالة", "Dining hall"), parentId: id("fin:centre:zm"), branchId: B, active: true },
    { ...base("fin:centre:delivery"), code: "103", name: L("التوصيل", "Delivery"), parentId: id("fin:centre:zm"), branchId: B, active: true },
  ];

  /* ── the books: opening balances + 30 days ── */
  const M = (pounds: number): Units => major(pounds);
  const dr = (account: string, pounds: number, memo?: string): FinLine => ({ account: code(account), debit: M(pounds), credit: 0, branchId: B, ...(memo ? { memo } : {}) });
  const cr = (account: string, pounds: number, memo?: string): FinLine => ({ account: code(account), debit: 0, credit: M(pounds), branchId: B, ...(memo ? { memo } : {}) });
  const drafts: EntryDraft[] = [
    {
      key: "opening", date: created.slice(0, 10), kind: "opening", memo: "الأرصدة الافتتاحية",
      lines: [
        dr("110101", 60_000), dr(tillCode, 5_000), dr("1102", 250_000), dr("110601", 85_000), dr("110603", 12_000),
        dr("1201", 420_000), dr("1202", 300_000), dr("1203", 65_000),
        cr("2101", 48_000), cr("3101", 1_000_000), cr("3203", 149_000),
      ],
    },
  ];
  // a steady week: quieter Sunday–Wednesday, busy Thursday–Saturday
  const WEEK = [1.0, 0.85, 0.8, 0.85, 1.25, 1.45, 1.35];
  const round = (n: number) => Math.round(n / 5) * 5;
  for (let d = 30; d >= 1; d--) {
    const date = dayOf(d);
    const f = WEEK[new Date(`${date}T12:00:00Z`).getUTCDay()] * (1 + ((d * 7) % 11) / 100);
    const dine = round(24_000 * f), take = round(6_500 * f), del = round(9_800 * f), fees = round(450 * f), disc = round(600 * f);
    const net = dine + take + del + fees - disc;
    const vat = Math.round(net * 0.14);
    const total = net + vat;
    const card = round(total * 0.34), insta = round(total * 0.08), wallet = round(total * 0.05);
    drafts.push({
      key: `sales:${d}`, date, kind: "auto", memo: `مبيعات اليوم ${date}`, source: "demo-sales",
      lines: [
        dr(tillCode, total - card - insta - wallet), dr("110301", card), dr("110302", insta), dr("110303", wallet), dr("419001", disc),
        cr("4101", dine), cr("4102", take), cr("4103", del), cr("4105", fees), cr("2103", vat),
      ],
    });
    const cogs = round((dine + take + del) * 0.31);
    drafts.push({ key: `cogs:${d}`, date, kind: "auto", memo: `تكلفة مبيعات ${date}`, source: "demo-cogs", lines: [dr("5101", cogs), dr("5102", round(cogs * 0.06)), cr("110601", cogs), cr("110603", round(cogs * 0.06))] });
    // the till goes to the main safe every evening
    const deposit = round((total - card - insta - wallet) * 0.95);
    drafts.push({ key: `deposit:${d}`, date, kind: "transfer", memo: "توريد الدرج للخزينة الرئيسية", lines: [dr("110101", deposit), cr(tillCode, deposit)] });
    if (d % 3 === 0) {
      const buy = round(32_000 + ((d * 13) % 9) * 1_500);
      drafts.push({ key: `purchase:${d}`, date, kind: "auto", memo: "فاتورة مشتريات خامات — موردين الزمالك", source: "demo-purchase", lines: [dr("110601", buy), dr("1110", Math.round(buy * 0.14)), cr("2101", buy + Math.round(buy * 0.14))] });
    }
    if (d % 7 === 2) {
      const paid = round(70_000 + d * 900);
      drafts.push({ key: `supplier-pay:${d}`, date, kind: "payment", memo: "سداد موردين بتحويل بنكي", lines: [dr("2101", paid), cr("1102", paid)] });
    }
    if (d % 7 === 4) {
      const settled = round(card * 6.75), fee = round(card * 0.15);
      drafts.push({ key: `card-settle:${d}`, date, kind: "receipt", memo: "تسوية الفيزا من البنك", lines: [dr("1102", settled - fee), dr("6303", fee), cr("110301", settled)] });
    }
  }
  // the month's fixed costs, about a month back (so the last full month shows a whole P&L)
  const month = (d: number) => dayOf(d);
  drafts.push(
    { key: "rent", date: month(33), kind: "expense", memo: "إيجار الفرع — الشهر", lines: [dr("6201", 85_000), cr("1102", 85_000)] },
    { key: "electricity", date: month(20), kind: "expense", memo: "فاتورة الكهرباء", lines: [dr("6202", 18_400), cr("110101", 18_400)] },
    { key: "gas", date: month(19), kind: "expense", memo: "فاتورة الغاز", lines: [dr("6203", 6_200), cr("110101", 6_200)] },
    { key: "water", date: month(18), kind: "expense", memo: "فاتورة المياه", lines: [dr("6204", 1_900), cr("110101", 1_900)] },
    { key: "internet", date: month(15), kind: "expense", memo: "إنترنت وخطوط", lines: [dr("6401", 2_300), cr("110101", 2_300)] },
    { key: "maintenance", date: month(13), kind: "expense", memo: "صيانة الشواية والتكييف", lines: [dr("6205", 7_800), cr("110101", 7_800)] },
    { key: "marketing", date: month(16), kind: "expense", memo: "إعلانات فيسبوك وإنستجرام", lines: [dr("6302", 12_000), cr("1102", 12_000)] },
    { key: "salaries", date: month(12), kind: "auto", memo: "رواتب الشهر", source: "demo-payroll", lines: [dr("6101", 226_000), cr("210201", 226_000)] },
    { key: "salaries-paid", date: month(10), kind: "payment", memo: "صرف الرواتب", lines: [dr("210201", 226_000), cr("1102", 226_000)] },
    { key: "depreciation", date: month(9), kind: "auto", memo: "إهلاك الشهر", source: "demo-depreciation", lines: [dr("6501", 9_850), cr("1290", 9_850)] },
  );
  const accountant = staffId("accountant");
  const counters = new Map<number, number>();
  const entries: FinEntry[] = drafts
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => {
      const year = Number(e.date.slice(0, 4));
      const no = (counters.get(year) ?? 0) + 1;
      counters.set(year, no);
      const at = `${e.date}T21:00:00.000Z`;
      return {
        ...base(`fin:entry:${e.key}`), createdAt: at, updatedAt: at, no, year, date: e.date, kind: e.kind, status: "posted" as const, memo: e.memo, lines: e.lines, branchId: B,
        sourceType: e.source ?? null, sourceId: e.source ? id(`fin:src:${e.key}`) : null, reverses: null, reversedBy: null, attachments: [], createdBy: accountant, createdByName: "هالة منصور",
        approvedBy: accountant, postedAt: at, reason: "", meta: {},
      };
    });
  for (const e of entries) {
    const d = e.lines.reduce((a, l) => a + l.debit, 0);
    const c = e.lines.reduce((a, l) => a + l.credit, 0);
    if (d !== c) throw new Error(`demo books: entry "${e.memo}" does not balance (${d} ≠ ${c})`);
  }

  data.finAccounts = [...data.finAccounts, ...accounts];
  data.finSettings = [...data.finSettings, finSettings];
  data.finCentres = [...data.finCentres, ...centres];
  data.finEntries = [...data.finEntries, ...entries];
  return data;
}
