/**
 * Demo rows for مستندات التشغيل (cc_docs, 0108) on "مطعم سُفرة – الزمالك", on top of ./ccSeed.ts (which must run first:
 * it brings the chart of accounts and the books):
 *
 *  - العهد النقدية: four custodies (open, overdue, waiting for approval, settled) with their claims, receipt photos,
 *    a cash return, and the member custody accounts under سلف وعهد الموظفين with the posted entries;
 *  - صندوق النثرية: the Zamalek box (2,000 imprest) with vouchers, one replenishment, one voucher waiting;
 *  - عهد الأصول: uniforms, waiter tablets, keys, radios, delivery helmets, chef knives handed to staff with signatures,
 *    one overdue return, one returned, one lost and charged;
 *  - المخازن: shelves/bins with their items, stocktake schedules, two receivings with a quality check;
 *  - الطباعة: the branch printers (receipt, grill with a backup, bar, stickers) and a day of print jobs, with a reprint.
 * Everything is fictional and deterministic (seedId). Not written to supabase/seed.sql (like the rest of the cc layer).
 */
import { seedId } from "@/lib/id";
import { major } from "@/lib/money";
import type { CcDoc } from "./ccDocTypes";
import type { FinAccount, FinEntry, FinLine } from "./financeTypes";
import type { PrintJob, PrintSetup } from "./types";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";
import { DEFAULT_KITCHEN } from "@/modules/cc/print/setup";
import { DEFAULT_RULES, MEMBER_CUSTODY_LINK, type AssetHandData, type AssetItemData, type ClaimData, type CustodyData, type FundData, type ReplenishData, type ReturnData } from "@/modules/cc/custody/model";
import type { BinData, CountPlanData, QcData, QcLine } from "@/modules/cc/stores/lots";
import type { ReprintData } from "@/modules/cc/print/log";

const id = (k: string) => seedId(`sufra-zamalek:${k}`);
const R = DEMO_RESTAURANT_ID;
const B = DEMO_BRANCH_ID;

/** a receipt photo: a small drawn slip (SVG), so the demo shows something without shipping pictures */
const receipt = (shop: string, total: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320"><rect width="240" height="320" fill="#fdfbf5"/><rect x="10" y="10" width="220" height="300" fill="none" stroke="#bbb" stroke-dasharray="4 3"/><text x="120" y="48" font-family="sans-serif" font-size="18" font-weight="700" text-anchor="middle" fill="#222">${shop}</text><text x="120" y="72" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#666">فاتورة نقدية</text>${[0, 1, 2, 3, 4].map((i) => `<rect x="28" y="${100 + i * 26}" width="${110 + ((i * 37) % 60)}" height="8" rx="3" fill="#ccc"/><rect x="176" y="${100 + i * 26}" width="36" height="8" rx="3" fill="#ccc"/>`).join("")}<line x1="24" y1="248" x2="216" y2="248" stroke="#999"/><text x="28" y="276" font-family="sans-serif" font-size="15" fill="#222">الإجمالي</text><text x="212" y="276" font-family="sans-serif" font-size="15" font-weight="700" text-anchor="end" fill="#222">${total}</text></svg>`)}`;
/** a signature drawn on the pad */
const signature = (seed: number) => {
  const pts = Array.from({ length: 9 }, (_, i) => `${20 + i * 30},${60 + Math.round(Math.sin(i * 1.7 + seed) * 22)}`).join(" ");
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120"><rect width="300" height="120" fill="#fff"/><polyline points="${pts}" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`)}`;
};

export function addCustodyDemo(data: SeedData, now: Date) {
  if (!data.finAccounts.some((a) => a.restaurantId === R)) return; // the books come first (ccSeed)
  const created = new Date(now.getTime() - 40 * 86_400_000).toISOString();
  const dayOf = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const atOf = (daysAgo: number, h = 11) => `${dayOf(daysAgo)}T${String(h).padStart(2, "0")}:15:00.000Z`;
  const base = (k: string, daysAgo = 0) => ({ id: id(k), restaurantId: R, createdAt: atOf(daysAgo), updatedAt: atOf(daysAgo) });
  const M = (pounds: number) => major(pounds);
  const memberName = (key: string) => data.memberships.find((m) => m.id === staffId(key))?.name ?? key;
  const accountant = { id: staffId("accountant"), name: memberName("accountant") };

  /* ── accounts: a custody account per member under 1108, the petty box under خزائن الفروع ── */
  const byCode = new Map(data.finAccounts.filter((a) => a.restaurantId === R).map((a) => [a.code, a]));
  const need = (c: string) => { const a = byCode.get(c); if (!a) throw new Error(`custody demo: no account ${c}`); return a; };
  const advances = need("1108");
  advances.postable = false;
  const tills = need("110102");
  const accounts: FinAccount[] = [];
  const child = (code: string, parent: FinAccount, name: string, extra: Partial<FinAccount>): FinAccount => {
    const a: FinAccount = { ...parent, ...base(`fin:acc:${code}`), id: id(`fin:acc:${code}`), code, parentCode: parent.code, name: { ar: name, en: "" }, postable: true, system: null, alertMin: null, alertMax: null, note: "", ...extra };
    accounts.push(a);
    return a;
  };
  const holders = ["manager", "chef", "cashier1", "delivery3"] as const;
  const custodyAcc = Object.fromEntries(holders.map((k, i) => [k, child(`1108${String(i + 1).padStart(2, "0")}`, advances, `عهدة ${memberName(k)}`, { kind: "employee", branchId: null, linkType: MEMBER_CUSTODY_LINK, linkId: staffId(k) })])) as Record<(typeof holders)[number], FinAccount>;
  const pettyAcc = child("11010202", tills, "صندوق نثرية الزمالك", { kind: "cash", branchId: B, linkType: null, linkId: null, alertMin: 0, note: "صندوق نثرية (مستديم)" });
  const safe = need("110101").id, maint = need("6205").id, clean = need("6206").id, sundry = need("6405").id, internet = need("6401").id;

  /* ── entries ── */
  const entries: FinEntry[] = [];
  const counters = new Map<number, number>();
  for (const e of data.finEntries) if (e.restaurantId === R) counters.set(e.year, Math.max(counters.get(e.year) ?? 0, e.no));
  const vno = new Map<string, number>();
  const post = (k: string, daysAgo: number, kind: FinEntry["kind"], memo: string, lines: FinLine[], meta: Record<string, unknown> = {}, attachments: FinEntry["attachments"] = []): FinEntry => {
    const date = dayOf(daysAgo);
    const year = Number(date.slice(0, 4));
    const no = (counters.get(year) ?? 0) + 1;
    counters.set(year, no);
    const v = (vno.get(`${kind}${year}`) ?? 900) + 1;
    vno.set(`${kind}${year}`, v);
    const at = atOf(daysAgo, 13);
    const e: FinEntry = {
      ...base(`fin:entry:custody:${k}`, daysAgo), createdAt: at, updatedAt: at, no, year, date, kind, status: "posted", memo, lines: lines.map((l) => ({ branchId: B, ...l })), branchId: B,
      sourceType: "voucher", sourceId: `${kind}:${year}:${v}`, reverses: null, reversedBy: null, attachments, createdBy: accountant.id, createdByName: accountant.name,
      approvedBy: accountant.id, postedAt: at, reason: "", meta: { voucherNo: v, ...meta },
    };
    if (e.lines.reduce((s, l) => s + l.debit - l.credit, 0) !== 0) throw new Error(`custody demo: "${memo}" does not balance`);
    entries.push(e);
    return e;
  };
  const dr = (account: string, p: number, memo?: string): FinLine => ({ account, debit: M(p), credit: 0, ...(memo ? { memo } : {}) });
  const cr = (account: string, p: number): FinLine => ({ account, debit: 0, credit: M(p) });

  const docs: CcDoc[] = [];
  const doc = (k: string, daysAgo: number, f: Omit<CcDoc, "id" | "createdAt" | "updatedAt" | "restaurantId" | "createdBy"> & { createdBy?: string | null }): CcDoc => {
    const d: CcDoc = { ...base(`ccdoc:${k}`, daysAgo), createdBy: f.createdBy ?? accountant.id, ...f };
    docs.push(d);
    return d;
  };
  const hist = (daysAgo: number, by: string, action: string) => ({ at: atOf(daysAgo), by, action });

  docs.push({ ...base("ccdoc:custody-rules", 30), kind: "custody-rules", code: "", name: "قواعد العهد", branchId: null, memberId: null, status: "active", date: null, amount: 0, data: { ...DEFAULT_RULES } as unknown as Record<string, unknown>, createdBy: staffId("owner") });

  /* 1) تامر (مدير الصالة): 3,000 for the hall, part settled with receipts, one claim waiting */
  const e1 = post("c1", 5, "payment", "صرف عهدة 1: تامر فؤاد — صيانة وتوريدات الصالة", [dr(custodyAcc.manager.id, 3000), cr(safe, 3000)], { party: memberName("manager"), memberId: staffId("manager") });
  const c1 = doc("c1", 5, { kind: "custody", code: "1", name: memberName("manager"), branchId: B, memberId: staffId("manager"), status: "issued", date: dayOf(5), amount: M(3000), data: { purpose: "صيانة وتوريدات الصالة", moneyId: safe, dueDate: dayOf(-2), entryId: e1.id, requestedByName: memberName("manager"), approvedByName: accountant.name, history: [hist(5, memberName("manager"), "طلب"), hist(5, accountant.name, "صرف")] } satisfies CustodyData as unknown as Record<string, unknown> });
  const p1 = [receipt("التكييف الحديث", "1,250.00"), receipt("مكتبة النور", "340.00")];
  const e1b = post("c1-claim", 2, "expense", "تسوية عهدة تامر فؤاد (1)", [dr(maint, 1250, "تصليح تكييف الصالة · التكييف الحديث"), dr(clean, 340, "منظفات وفوط · مكتبة النور"), cr(custodyAcc.manager.id, 1590)], { party: memberName("manager"), memberId: staffId("manager") }, p1.map((url, i) => ({ name: `فاتورة ${i + 1}`, url })));
  doc("c1-claim", 2, { kind: "custody-claim", code: "1", name: memberName("manager"), branchId: B, memberId: staffId("manager"), status: "posted", date: dayOf(2), amount: M(1590), data: { custodyId: c1.id, lines: [{ accountId: maint, amount: M(1250), memo: "تصليح تكييف الصالة", vendor: "التكييف الحديث", invoiceNo: "A-2231" }, { accountId: clean, amount: M(340), memo: "منظفات وفوط", vendor: "مكتبة النور" }], photos: p1, entryId: e1b.id, submittedByName: memberName("manager"), decidedByName: accountant.name, decidedAt: atOf(2, 15) } satisfies ClaimData as unknown as Record<string, unknown> });
  doc("c1-claim2", 0, { kind: "custody-claim", code: "2", name: memberName("manager"), branchId: B, memberId: staffId("manager"), status: "pending", date: dayOf(0), amount: M(420), createdBy: staffId("manager"), data: { custodyId: c1.id, lines: [{ accountId: sundry, amount: M(420), memo: "شنط ورق وأكياس تيك أواي", vendor: "مصنع الأمل", invoiceNo: "7781" }], photos: [receipt("مصنع الأمل", "420.00")], entryId: null, submittedByName: memberName("manager") } satisfies ClaimData as unknown as Record<string, unknown> });

  /* 2) الشيف صابر: 1,500 for the market, overdue */
  const e2 = post("c2", 12, "payment", "صرف عهدة 2: الشيف صابر — شراء خضار وفاكهة من السوق", [dr(custodyAcc.chef.id, 1500), cr(safe, 1500)], { party: memberName("chef"), memberId: staffId("chef") });
  const c2 = doc("c2", 12, { kind: "custody", code: "2", name: memberName("chef"), branchId: B, memberId: staffId("chef"), status: "issued", date: dayOf(12), amount: M(1500), data: { purpose: "شراء خضار وفاكهة من السوق", moneyId: safe, dueDate: dayOf(9), entryId: e2.id, requestedByName: memberName("chef"), approvedByName: accountant.name, history: [hist(12, memberName("chef"), "طلب"), hist(12, accountant.name, "صرف")] } satisfies CustodyData as unknown as Record<string, unknown> });
  const p2 = [receipt("سوق العبور", "900.00")];
  const e2b = post("c2-claim", 11, "expense", "تسوية عهدة الشيف صابر (3)", [dr(sundry, 900, "خضار وفاكهة · سوق العبور"), cr(custodyAcc.chef.id, 900)], { party: memberName("chef"), memberId: staffId("chef") }, p2.map((url, i) => ({ name: `فاتورة ${i + 1}`, url })));
  doc("c2-claim", 11, { kind: "custody-claim", code: "3", name: memberName("chef"), branchId: B, memberId: staffId("chef"), status: "posted", date: dayOf(11), amount: M(900), data: { custodyId: c2.id, lines: [{ accountId: sundry, amount: M(900), memo: "خضار وفاكهة", vendor: "سوق العبور" }], photos: p2, entryId: e2b.id, submittedByName: memberName("chef"), decidedByName: accountant.name, decidedAt: atOf(11, 15) } satisfies ClaimData as unknown as Record<string, unknown> });

  /* 3) إسلام (مندوب): asks for 2,500 for the bikes' fuel — above the limit, waits */
  doc("c3", 0, { kind: "custody", code: "3", name: memberName("delivery"), branchId: B, memberId: staffId("delivery"), status: "requested", date: dayOf(0), amount: M(2500), createdBy: staffId("manager"), data: { purpose: "بنزين وصيانة موتوسيكلات التوصيل للأسبوع", moneyId: safe, dueDate: null, entryId: null, requestedByName: memberName("manager"), history: [hist(0, memberName("manager"), "طلب")] } satisfies CustodyData as unknown as Record<string, unknown> });

  /* 4) سارة (كاشير): 500, settled — 380 receipts + 120 back */
  const e4 = post("c4", 20, "payment", "صرف عهدة 4: سارة حسني — كروت شحن وإنترنت", [dr(custodyAcc.cashier1.id, 500), cr(safe, 500)], { party: memberName("cashier1"), memberId: staffId("cashier1") });
  const c4 = doc("c4", 20, { kind: "custody", code: "4", name: memberName("cashier1"), branchId: B, memberId: staffId("cashier1"), status: "settled", date: dayOf(20), amount: M(500), data: { purpose: "كروت شحن وإنترنت للكاشير", moneyId: safe, dueDate: dayOf(15), entryId: e4.id, requestedByName: memberName("cashier1"), approvedByName: accountant.name, settledAt: atOf(18), history: [hist(20, memberName("cashier1"), "طلب"), hist(20, accountant.name, "صرف"), hist(18, accountant.name, "تسوية")] } satisfies CustodyData as unknown as Record<string, unknown> });
  const p4 = [receipt("فودافون", "380.00")];
  const e4b = post("c4-claim", 19, "expense", "تسوية عهدة سارة حسني (4)", [dr(internet, 380, "باقة إنترنت الكاشير · فودافون"), cr(custodyAcc.cashier1.id, 380)], { party: memberName("cashier1") }, p4.map((url) => ({ name: "فاتورة 1", url })));
  doc("c4-claim", 19, { kind: "custody-claim", code: "4", name: memberName("cashier1"), branchId: B, memberId: staffId("cashier1"), status: "posted", date: dayOf(19), amount: M(380), data: { custodyId: c4.id, lines: [{ accountId: internet, amount: M(380), memo: "باقة إنترنت الكاشير", vendor: "فودافون" }], photos: p4, entryId: e4b.id, submittedByName: memberName("cashier1"), decidedByName: accountant.name, decidedAt: atOf(19, 15) } satisfies ClaimData as unknown as Record<string, unknown> });
  const e4c = post("c4-return", 18, "receipt", "رد عهدة: سارة حسني", [dr(safe, 120), cr(custodyAcc.cashier1.id, 120)], { party: memberName("cashier1") });
  doc("c4-return", 18, { kind: "custody-return", code: "1", name: memberName("cashier1"), branchId: B, memberId: staffId("cashier1"), status: "posted", date: dayOf(18), amount: M(120), data: { moneyId: safe, custodyId: c4.id, entryId: e4c.id, byName: accountant.name, note: "تسوية نهائية" } satisfies ReturnData as unknown as Record<string, unknown> });

  /* ── صندوق النثرية ── */
  post("petty-open", 25, "transfer", "تمويل صندوق نثرية الزمالك", [dr(pettyAcc.id, 2000), cr(safe, 2000)]);
  const fund = doc("petty-fund", 25, { kind: "petty-fund", code: "1", name: "صندوق نثرية الزمالك", branchId: B, memberId: staffId("manager"), status: "active", date: dayOf(25), amount: M(2000), data: { accountId: pettyAcc.id, ceiling: M(2000), minBalance: M(400), custodianName: memberName("manager") } satisfies FundData as unknown as Record<string, unknown> });
  const vouchers: [string, number, string, number, string, string, boolean][] = [
    ["v1", 22, clean, 150, "منظفات وكلور", "محل البركة", true],
    ["v2", 20, maint, 220, "تصليح حنفية الحمام", "عم حسن السباك", true],
    ["v3", 9, sundry, 95, "مياه معدنية وكوبايات للضيوف", "ماركت الزمالك", false],
    ["v4", 4, maint, 180, "تغيير لمبات الصالة", "كهربائي الشارع", false],
  ];
  const vIds: string[] = [];
  for (const [k, ago, acc, amount, memo, payee, replenished] of vouchers) {
    const photo = receipt(payee, `${amount}.00`);
    const e = post(`petty-${k}`, ago, "expense", `سند نثرية — صندوق نثرية الزمالك: ${payee}`, [dr(acc, amount, memo), cr(pettyAcc.id, amount)], { party: payee, fundId: fund.id }, [{ name: "فاتورة 1", url: photo }]);
    const d = doc(`petty-${k}`, ago, { kind: "petty-voucher", code: k.slice(1), name: payee, branchId: B, memberId: staffId("manager"), status: "posted", date: dayOf(ago), amount: M(amount), createdBy: staffId("manager"), data: { fundId: fund.id, lines: [{ accountId: acc, amount: M(amount), memo, vendor: payee }], photos: [photo], entryId: e.id, submittedByName: memberName("manager"), decidedByName: memberName("manager"), decidedAt: atOf(ago), payee, replenishId: replenished ? id("ccdoc:petty-rep1") : null } satisfies ClaimData as unknown as Record<string, unknown> });
    if (replenished) vIds.push(d.id);
  }
  const er = post("petty-rep1", 15, "transfer", "تعويض صندوق نثرية الزمالك (2 سند)", [dr(pettyAcc.id, 370), cr(safe, 370)], { fundId: fund.id });
  doc("petty-rep1", 15, { kind: "petty-replenish", code: "1", name: "صندوق نثرية الزمالك", branchId: B, memberId: null, status: "posted", date: dayOf(15), amount: M(370), data: { fundId: fund.id, moneyId: safe, voucherIds: vIds, entryId: er.id, byName: accountant.name } satisfies ReplenishData as unknown as Record<string, unknown> });
  doc("petty-v5", 0, { kind: "petty-voucher", code: "5", name: "ورشة الألوميتال", branchId: B, memberId: staffId("manager"), status: "pending", date: dayOf(0), amount: M(650), createdBy: staffId("manager"), data: { fundId: fund.id, lines: [{ accountId: maint, amount: M(650), memo: "تصليح باب الثلاجة الكبيرة", vendor: "ورشة الألوميتال" }], photos: [receipt("ورشة الألوميتال", "650.00")], entryId: null, submittedByName: memberName("manager"), payee: "ورشة الألوميتال" } satisfies ClaimData as unknown as Record<string, unknown> });

  /* ── عهد الأصول والمعدات ── */
  const item = (k: string, name: string, data: AssetItemData) => doc(`asset:${k}`, 35, { kind: "asset-item", code: String(docs.filter((d) => d.kind === "asset-item").length + 1), name, branchId: B, memberId: null, status: "active", date: dayOf(35), amount: data.value, data: data as unknown as Record<string, unknown> });
  const uniW = item("uni-w", "يونيفورم ويتر (قميص + مريلة)", { category: "uniform", serial: "UW", value: M(450), qty: 12, photo: null, note: "مقاسات M و L و XL" });
  const uniK = item("uni-k", "يونيفورم مطبخ (جاكيت + طاقية)", { category: "uniform", serial: "UK", value: M(380), qty: 8, photo: null, note: "" });
  const tab1 = item("tab1", "تابلت ويتر Samsung Tab A9", { category: "device", serial: "TB-01", value: M(6500), qty: 1, photo: null, note: "عليه تطبيق الويتر" });
  const tab2 = item("tab2", "تابلت ويتر Samsung Tab A9", { category: "device", serial: "TB-02", value: M(6500), qty: 1, photo: null, note: "عليه تطبيق الويتر" });
  const key = item("key", "مفتاح المخزن الرئيسي", { category: "key", serial: "K-STORE", value: M(150), qty: 3, photo: null, note: "نسخة مع الشيف ونسخة مع المدير" });
  const radio = item("radio", "لاسلكي Motorola T82", { category: "device", serial: "RD", value: M(2200), qty: 6, photo: null, note: "" });
  const helmet = item("helmet", "خوذة وشنطة توصيل حرارية", { category: "tool", serial: "DLV", value: M(900), qty: 5, photo: null, note: "" });
  const knives = item("knives", "طقم سكاكين شيف Victorinox", { category: "tool", serial: "KN-01", value: M(3200), qty: 2, photo: null, note: "" });
  const hand = (k: string, daysAgo: number, it: CcDoc, member: string, qty: number, extra: Partial<AssetHandData> & { status?: string } = {}) => {
    const { status = "out", ...rest } = extra;
    const data: AssetHandData = { itemId: it.id, qty, condition: "new", photos: [], signature: signature(k.length + daysAgo), pinConfirmed: false, handedByName: memberName("manager"), dueBack: null, note: "", ...rest };
    return doc(`hand:${k}`, daysAgo, { kind: "asset-hand", code: String(docs.filter((d) => d.kind === "asset-hand").length + 1), name: `${it.name} ← ${memberName(member)}`, branchId: B, memberId: staffId(member), status, date: dayOf(daysAgo), amount: (it.data as unknown as AssetItemData).value * qty, data: data as unknown as Record<string, unknown>, createdBy: staffId("manager") });
  };
  hand("w1-uni", 30, uniW, "waiter1", 2);
  hand("w1-tab", 30, tab1, "waiter1", 1, { pinConfirmed: true, signature: null, condition: "good" });
  hand("w2-uni", 28, uniW, "waiter2", 2);
  hand("w3-uni", 26, uniW, "waiter3", 2);
  hand("w3-tab", 26, tab2, "waiter3", 1, { status: "returned", condition: "good", returnedAt: dayOf(6), returnCondition: "good", receivedByName: memberName("manager"), returnSignature: signature(3) });
  hand("chef-knives", 33, knives, "chef", 1, { condition: "good" });
  hand("chef-uni", 33, uniK, "chef", 2);
  hand("chef-key", 33, key, "chef", 1);
  hand("mgr-key", 33, key, "manager", 1);
  hand("k-uni", 31, uniK, "kitchen", 2);
  hand("d1-helmet", 29, helmet, "delivery", 1);
  hand("d1-radio", 29, radio, "delivery", 1);
  hand("d2-helmet", 27, helmet, "delivery2", 1, { dueBack: dayOf(3), note: "سلفة لحد ما خوذته تتصلح" });
  // عمر خالد lost a radio: charged 1,100 on his custody account
  const eLost = post("lost-radio", 7, "adjust", "تحميل لاسلكي Motorola T82 على عمر خالد (فقد)", [{ account: custodyAcc.delivery3.id, debit: M(1100), credit: 0 }, { account: sundry, debit: 0, credit: M(1100) }], { party: memberName("delivery3"), memberId: staffId("delivery3") });
  eLost.sourceType = "asset-lost";
  hand("d3-radio", 29, radio, "delivery3", 1, { status: "lost", returnedAt: dayOf(7), receivedByName: memberName("manager"), charge: M(1100), chargeEntryId: eLost.id, note: "وقع منه في الطريق — اتحمّل نص قيمته" });
  hand("d3-helmet", 29, helmet, "delivery3", 1);

  /* ── المخازن: أماكن التخزين، جدولة الجرد، الاستلام بالفحص ── */
  const loc = (k: string) => id(`location:${k}`);
  const stock = (k: string) => id(`stock:${k}`);
  const has = new Set(data.stockItems.filter((i) => i.restaurantId === R).map((i) => i.id));
  const items = (ks: string[]) => ks.map(stock).filter((x) => has.has(x));
  const bin = (code: string, name: string, l: string, zone: string, temp: string, ks: string[]) => doc(`bin:${code}`, 30, { kind: "bin", code, name, branchId: B, memberId: null, status: "active", date: null, amount: 0, data: { locationId: loc(l), zone, temp, itemIds: items(ks), note: "" } satisfies BinData as unknown as Record<string, unknown> });
  bin("C-01", "رف اللحوم الحمرا", "fridge", "غرفة التبريد", "0–2°", ["lamb", "lamb-chops", "lamb-mince", "beef-mince", "veal", "beef-shank"]);
  bin("C-02", "رف الدواجن", "fridge", "غرفة التبريد", "0–2°", ["chicken", "chicken-breast", "pigeon"]);
  bin("C-03", "رف الألبان والأجبان", "fridge", "غرفة التبريد", "2–4°", ["milk", "butter", "cream", "cooking-cream", "yogurt", "white-cheese", "roumi", "eggs"]);
  bin("F-01", "فريزر المجمدات", "fridge", "الفريزر", "−18°", ["okra", "molokhia", "vine-leaves"]);
  bin("A-01", "رف الأرز والمكرونة", "store", "الممر 1", "", ["rice", "vermicelli", "pasta", "orzo", "freekeh"]);
  bin("A-02", "رف الزيوت والسمن", "store", "الممر 1", "", ["oil", "olive-oil", "veg-ghee", "ghee"]);
  bin("A-03", "رف الدقيق والسكر", "store", "الممر 2", "", ["flour", "semolina", "sugar", "salt"]);
  bin("B-01", "صناديق البصل والبطاطس", "store", "الأرضية", "", ["onion", "potato"]);
  const plan = (k: string, name: string, d: CountPlanData, daysAgo = 30) => doc(`plan:${k}`, daysAgo, { kind: "count-plan", code: String(docs.filter((x) => x.kind === "count-plan").length + 1), name, branchId: B, memberId: null, status: "active", date: dayOf(daysAgo), amount: 0, data: d as unknown as Record<string, unknown> });
  plan("meat", "جرد يومي للحوم والدواجن", { locationId: loc("fridge"), every: "daily", weekday: 0, monthDay: 1, scope: "category", category: "لحوم ودواجن", topN: 0, thresholdPct: 3, thresholdValue: M(300), blind: true });
  plan("cold", "جرد أسبوعي للتلاجة والفريزر (السبت)", { locationId: loc("fridge"), every: "weekly", weekday: 6, monthDay: 1, scope: "all", category: "", topN: 0, thresholdPct: 5, thresholdValue: M(500), blind: true });
  plan("full", "جرد شهري كامل للمخزن الرئيسي", { locationId: loc("store"), every: "monthly", weekday: 0, monthDay: 1, scope: "all", category: "", topN: 0, thresholdPct: 5, thresholdValue: M(500), blind: true });
  const sup = data.suppliers.filter((s) => s.restaurantId === R);
  const qcLine = (k: string, name: string, qty: number, lot: string, expires: number | null, kind: QcLine["kind"], temp: number | null, accepted: boolean, reasons: string[] = []): QcLine => ({ itemId: stock(k), name, qty, unit: "g", lot, expiresOn: expires == null ? null : dayOf(-expires), temp, kind, look: reasons.some((r) => r.includes("الشكل")) ? "bad" : "ok", accepted, reasons });
  doc("qc1", 3, { kind: "qc-receipt", code: "1", name: sup[0]?.name.ar ?? "جزارة الحاج محمود", branchId: B, memberId: staffId("chef"), status: "partial", date: dayOf(3), amount: 0, createdBy: staffId("chef"), data: {
    supplierId: sup[0]?.id ?? null, supplierName: sup[0]?.name.ar ?? "جزارة الحاج محمود", locationId: loc("fridge"), vehicleTemp: 3, inspectorName: memberName("chef"), photos: [], note: "الفراخ رجعت مع المندوب — الحرارة 9°", batchIds: [],
    lines: [qcLine("lamb", "لحم ضاني", 12_000, "BT-2207", 5, "chilled", 2, true), qcLine("beef-mince", "لحم بقري مفروم", 6_000, "BT-2208", 3, "chilled", 3, true), qcLine("chicken", "فراخ بلدي", 10_000, "PL-0912", 4, "chilled", 9, false, ["الحرارة 9° أعلى من 5°"])],
  } satisfies QcData as unknown as Record<string, unknown> });
  doc("qc2", 1, { kind: "qc-receipt", code: "2", name: sup[1]?.name.ar ?? "ألبان المراعي", branchId: B, memberId: staffId("chef"), status: "done", date: dayOf(1), amount: 0, createdBy: staffId("chef"), data: {
    supplierId: sup[1]?.id ?? null, supplierName: sup[1]?.name.ar ?? "ألبان المراعي", locationId: loc("fridge"), vehicleTemp: 4, inspectorName: memberName("chef"), photos: [], note: "", batchIds: [],
    lines: [qcLine("milk", "لبن كامل الدسم", 24_000, "MK-1128", 6, "chilled", 4, true), qcLine("white-cheese", "جبنة بيضا", 5_000, "WC-311", 20, "chilled", 4, true), qcLine("okra", "بامية زيرو مجمدة", 8_000, "OK-77", 180, "frozen", -19, true)],
  } satisfies QcData as unknown as Record<string, unknown> });

  /* ── الطباعة: printers of the branch and a day of jobs ── */
  const settings = data.mfgSettings.find((s) => s.restaurantId === R || s.id === R);
  const cats = data.menuCategories.filter((c) => c.restaurantId === R);
  const catId = (k: string) => id(`cat:${k}`);
  const printers = [
    { id: "pr-receipt", name: "الكاشير · Epson TM-T20III", paper: "80" as const, ip: "192.168.1.50", kind: "receipt" as const, backupId: null },
    { id: "pr-grill", name: "المطبخ · Xprinter XP-Q200", paper: "80" as const, ip: "192.168.1.51", kind: "kitchen" as const, backupId: "pr-bar", backupAfterSec: 30 },
    { id: "pr-bar", name: "البار · Xprinter XP-Q200", paper: "80" as const, ip: "192.168.1.52", kind: "kitchen" as const, backupId: "pr-grill", backupAfterSec: 30 },
    { id: "pr-label", name: "الستيكرات · Xprinter XP-365B", paper: "58" as const, ip: "192.168.1.53", kind: "label" as const, backupId: null },
  ];
  if (settings) {
    const kitchenCats = ["grills", "tagines", "mahshi", "salads", "starters", "desserts"].map(catId).filter((c) => cats.some((x) => x.id === c));
    const barCats = ["hot-drinks", "cold-drinks"].map(catId).filter((c) => cats.some((x) => x.id === c));
    const printing: PrintSetup = {
      printers, receiptPrinterId: "pr-receipt", kitchenPrint: false, kitchenDefaultPrinterId: "pr-grill", stickerPrinterId: "pr-label", stationOn: false, kitchen: DEFAULT_KITCHEN,
      categoryPrinters: Object.fromEntries([...kitchenCats.map((c) => [c, ["pr-grill"]]), ...barCats.map((c) => [c, ["pr-bar"]])]),
    };
    const lists = (settings.lists ?? {}) as NonNullable<typeof settings.lists>;
    settings.lists = { ...lists, printingByBranch: { ...(lists.printingByBranch ?? {}), [B]: { ...printing, ...(lists.printingByBranch?.[B] ?? {}) } } } as typeof settings.lists;
  }
  const jobs: PrintJob[] = [];
  const job = (k: string, minutesAgo: number, printerId: string, kind: PrintJob["kind"], status: PrintJob["status"], extra: Partial<PrintJob> = {}, tookSec = 4) => {
    const c = new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const u = new Date(now.getTime() - minutesAgo * 60_000 + tookSec * 1000).toISOString();
    jobs.push({ id: id(`printjob:${k}`), restaurantId: R, createdAt: c, updatedAt: u, printerId, kind, payload: {}, copies: 1, status, error: null, createdBy: staffId(kind === "receipt" ? "cashier1" : "waiter1"), branchId: B, data: null, dedupe: null, ...extra });
  };
  for (let i = 0; i < 18; i++) job(`r${i}`, 30 + i * 37, "pr-receipt", "receipt", "done", {}, 2 + (i % 3));
  for (let i = 0; i < 26; i++) job(`k${i}`, 20 + i * 26, "pr-grill", "kitchen", "done", {}, 3 + (i % 4));
  for (let i = 0; i < 14; i++) job(`b${i}`, 25 + i * 48, "pr-bar", "kitchen", "done", {}, 3 + (i % 2));
  job("k-fail1", 95, "pr-grill", "kitchen", "failed", { error: "[Errno 113] No route to host 192.168.1.51" }, 30);
  job("k-fail2", 94, "pr-grill", "kitchen", "failed", { error: "[Errno 113] No route to host 192.168.1.51" }, 30);
  job("k-reroute", 94, "pr-bar", "kitchen", "done", { payload: { fallbackFrom: "pr-grill" } }, 34);
  job("l1", 180, "pr-label", "sticker", "done", { copies: 6 }, 9);
  job("t1", 600, "pr-grill", "test", "done", {}, 3);
  job("r-again", 50, "pr-receipt", "receipt", "done", { payload: { reprintOf: id("printjob:r1") }, createdBy: staffId("cashier1") }, 3);
  doc("reprint1", 0, { kind: "reprint", code: "", name: "فاتورة", branchId: B, memberId: staffId("cashier1"), status: "done", date: dayOf(0), amount: 0, createdBy: staffId("cashier1"), data: { jobId: id("printjob:r1"), printerId: "pr-receipt", kind: "receipt", reason: "الزبون طلب نسخة", byName: memberName("cashier1"), newJobId: id("printjob:r-again"), copies: 1 } satisfies ReprintData as unknown as Record<string, unknown> });

  data.finAccounts = [...data.finAccounts, ...accounts];
  data.finEntries = [...data.finEntries, ...entries];
  data.ccDocs = [...(data.ccDocs ?? []), ...docs];
  data.printJobs = [...(data.printJobs ?? []), ...jobs];
  void created;
  return data;
}
