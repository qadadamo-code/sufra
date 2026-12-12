/**
 * Demo rows for الفروع والصالة (Branches & Hall team): three more branches of the demo restaurant
 * (مدينة نصر، الشيخ زايد، الإسكندرية) beside الزمالك, two brands, branch profiles with hours / Ramadan / holidays,
 * org → brand → branch rules with HQ locks, staff assignments and loans, headcount targets, sources and sourcing rules,
 * inter-branch transfers, budgets and approval chains, a pushed policy, 6 weeks of daily stats (with two planted
 * anomalies), today's live snapshots, stock positions and a waitlist. Generic, fictional Egyptian data.
 * The branchDocs rows are local demo only (not in supabase/seed.sql, like ./floorSeed.ts); the three branch rows are.
 */
import { seedId } from "@/lib/id";
import { major } from "@/lib/money";
import type { Branch } from "./types";
import type {
  ApprovalChain, Brand, BranchBudget, BranchDayStat, BranchDoc, BranchDocKind, BranchLive, BranchProfile, HeadcountTarget, PolicyPush, RuleLayer,
  SourceNode, SourcingRule, StaffAssignment, StaffLoan, StockPos, TransferDoc, WaitlistEntry, WeeklyHours,
} from "./branchTypes";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";

const id = (k: string) => seedId(`sufra-zamalek:${k}`);
export const DEMO_BRANCHES = {
  zamalek: DEMO_BRANCH_ID,
  nasr: id("branch:nasr-city"),
  zayed: id("branch:sheikh-zayed"),
  alex: id("branch:alexandria"),
};

/** mulberry32: the same "random" numbers every build */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cairoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function addBranchDemo(data: SeedData, now: Date) {
  const R = DEMO_RESTAURANT_ID;
  if (!data.restaurants.some((r) => r.id === R)) return;
  const B = DEMO_BRANCHES;
  const created = new Date(now.getTime() - 120 * 86_400_000).toISOString();
  const today = cairoDay(now);
  const month = today.slice(0, 7);
  const L = (ar: string, en: string) => ({ ar, en });

  /* ── the three new branches ── */
  // codes and ETA branch codes continue after the branches other demos added (market: المعادي، المطبخ المركزي)
  const others = data.branches.filter((b) => b.restaurantId === R && !Object.values(B).slice(1).includes(b.id));
  const code0 = Math.max(1, ...others.map((b) => b.code ?? 1));
  const eta0 = Math.max(0, ...others.map((b) => Number(b.etaBranchCode) || 0));
  const branch = (key: keyof typeof B, n: number, ar: string, en: string, slug: string, addrAr: string, addrEn: string, phone: string, mapUrl: string): Branch => ({
    id: B[key], restaurantId: R, createdAt: created, updatedAt: created, name: L(ar, en), slug, address: L(addrAr, addrEn), phone, isDefault: false, etaBranchCode: String(eta0 + n),
    openingHours: { open: "12:00", close: "01:00" }, isCentral: false, code: code0 + n, mapUrl, managerId: null,
  });
  const fresh = [
    branch("nasr", 1, "فرع مدينة نصر", "Nasr City", "nasr-city", "شارع عباس العقاد، مدينة نصر، القاهرة", "Abbas El Akkad St, Nasr City, Cairo", "0222700100", "https://maps.google.com/?q=30.0566,31.3301"),
    branch("zayed", 2, "فرع الشيخ زايد", "Sheikh Zayed", "sheikh-zayed", "الحي السادس عشر، الشيخ زايد، الجيزة", "District 16, Sheikh Zayed, Giza", "0238500200", "https://maps.google.com/?q=30.0179,30.9726"),
    branch("alex", 3, "فرع الإسكندرية", "Alexandria", "alexandria", "شارع فوزي معاذ، سموحة، الإسكندرية", "Fawzy Moaz St, Smouha, Alexandria", "034250300", "https://maps.google.com/?q=31.2156,29.9553"),
  ];
  const central = data.branches.find((b) => b.restaurantId === R && b.isCentral) ?? null;
  data.branches = [...data.branches.filter((b) => !fresh.some((f) => f.id === b.id)), ...fresh];

  /* ── docs ── */
  const docs: BranchDoc[] = [];
  const doc = (kind: BranchDocKind, key: string, branchId: string | null, payload: object, extra: Partial<Pick<BranchDoc, "status" | "date" | "amount" | "name" | "code">> = {}) =>
    docs.push({ id: id(`bdoc:${kind}:${key}`), restaurantId: R, createdAt: created, updatedAt: created, kind, branchId, code: extra.code ?? key, name: extra.name ?? "", status: extra.status ?? "active", date: extra.date ?? null, amount: extra.amount ?? 0, data: payload as Record<string, unknown>, createdBy: staffId("owner") });

  doc("settings", "settings", null, {}, { name: "إعدادات الفروع والصالة" });

  const brands: Brand[] = [
    { id: id("brand:sufra"), name: L("سُفرة", "Sufra"), color: "#0d5a53", logo: null, cuisine: "مصري معاصر", active: true },
    { id: id("brand:sufra-express"), name: L("سُفرة إكسبريس", "Sufra Express"), color: "#b4531f", logo: null, cuisine: "سريع وتيك أواي", active: true },
  ];
  for (const b of brands) doc("brand", `brand:${b.id}`, null, b, { name: b.name.ar });

  const day = [{ open: "12:00", close: "01:00" }];
  const weekend = [{ open: "12:00", close: "02:00" }];
  const hours = (fri = weekend): WeeklyHours => ({ 0: day, 1: day, 2: day, 3: day, 4: weekend, 5: fri, 6: day });
  const ramadan = { enabled: true, from: "2027-02-08", to: "2027-03-09", intervals: [{ open: "17:30", close: "03:00" }] };
  const holidays = [
    { date: "2027-01-07", label: "عيد الميلاد المجيد", closed: false, intervals: [{ open: "14:00", close: "01:00" }] },
    { date: "2027-03-10", label: "أول يوم العيد", closed: true, intervals: [] },
  ];
  const profile = (branchId: string, brandId: string, p: Partial<BranchProfile>): BranchProfile => ({
    branchId, brandId, status: "active", city: "القاهرة", area: "", address: L("", ""), geo: null, phone: "", whatsapp: "", email: "", taxRegNo: "", commercialRegNo: "", etaBranchCode: "0",
    currency: "EGP", vatMode: "exclusive", vatBp: 1400, serviceBp: { dineIn: 1200, takeaway: 0, delivery: 0 }, receiptHeader: [], receiptFooter: ["شكراً لزيارتكم — نتمنى نشوفكم تاني"],
    hours: hours(), specialDays: holidays, ramadan, seats: 0, managerId: null, openedOn: "2023-05-01", ...p,
  });
  const profiles: BranchProfile[] = [
    profile(B.zamalek, brands[0].id, { area: "الزمالك", address: L("شارع البرازيل، الزمالك، القاهرة", "Brazil St, Zamalek, Cairo"), geo: { lat: 30.0626, lng: 31.2197 }, phone: "0227350000", whatsapp: "01005550100", email: "zamalek@sufra.demo", taxRegNo: "512345678", commercialRegNo: "145236", etaBranchCode: "0", managerId: staffId("manager"), openedOn: "2021-09-15", receiptHeader: ["الفرع الرئيسي"] }),
    profile(B.nasr, brands[0].id, { area: "مدينة نصر", address: fresh[0].address, geo: { lat: 30.0566, lng: 31.3301 }, phone: "0222700100", whatsapp: "01005550200", email: "nasr@sufra.demo", taxRegNo: "512345678", commercialRegNo: "145237", etaBranchCode: fresh[0].etaBranchCode, seats: 96, openedOn: "2023-02-01" }),
    profile(B.zayed, brands[0].id, { area: "الشيخ زايد", city: "الجيزة", address: fresh[1].address, geo: { lat: 30.0179, lng: 30.9726 }, phone: "0238500200", whatsapp: "01005550300", email: "zayed@sufra.demo", taxRegNo: "512345678", commercialRegNo: "145238", etaBranchCode: fresh[1].etaBranchCode, seats: 120, openedOn: "2024-04-10", serviceBp: { dineIn: 1200, takeaway: 0, delivery: 500 } }),
    profile(B.alex, brands[1].id, { area: "سموحة", city: "الإسكندرية", address: fresh[2].address, geo: { lat: 31.2156, lng: 29.9553 }, phone: "034250300", whatsapp: "01005550400", email: "alex@sufra.demo", taxRegNo: "512345678", commercialRegNo: "145239", etaBranchCode: fresh[2].etaBranchCode, seats: 60, openedOn: "2025-06-20", vatMode: "inclusive", serviceBp: { dineIn: 1000, takeaway: 0, delivery: 0 }, hours: hours([{ open: "13:00", close: "02:00" }]) }),
  ];
  // the branches other demos added get a plain profile (the central kitchen works daytime, no service charge)
  for (const b of others.filter((x) => x.id !== B.zamalek))
    profiles.push(profile(b.id, brands[0].id, { address: b.address, phone: b.phone ?? "", etaBranchCode: b.etaBranchCode, taxRegNo: "512345678", ...(b.isCentral ? { area: "العبور", geo: { lat: 30.2283, lng: 31.4794 }, serviceBp: { dineIn: 0, takeaway: 0, delivery: 0 }, hours: { 0: [{ open: "06:00", close: "18:00" }], 1: [{ open: "06:00", close: "18:00" }], 2: [{ open: "06:00", close: "18:00" }], 3: [{ open: "06:00", close: "18:00" }], 4: [{ open: "06:00", close: "18:00" }], 5: [], 6: [{ open: "06:00", close: "18:00" }] } } : { area: "المعادي", geo: { lat: 29.9602, lng: 31.2569 } }) }));
  for (const p of profiles) doc("profile", `profile:${p.branchId}`, p.branchId, p, { status: p.status });

  /* ── rules: org (with HQ locks) → brand → branch ── */
  const layers: RuleLayer[] = [
    { scope: "org", scopeId: R, values: { "discount.maxBp": 1500, "void.maxWithoutApproval": major(200), "cash.drawerMax": major(25000), "cash.safeDropAt": major(15000), "tip.mode": "pooled" }, locked: ["discount.maxBp", "void.maxWithoutApproval", "cash.drawerMax"], effectiveFrom: null, note: "سياسة الإدارة العامة" },
    { scope: "brand", scopeId: brands[1].id, values: { "reservation.maxParty": 8, "delivery.radiusKm": 5, "tip.allowed": true }, locked: [], effectiveFrom: null, note: "سُفرة إكسبريس: حجوزات صغيرة وتوصيل قريب" },
    { scope: "branch", scopeId: B.zamalek, values: { "reservation.depositAboveParty": 6, "menu.hiddenItems": [] }, locked: [], effectiveFrom: null, note: "" },
    { scope: "branch", scopeId: B.nasr, values: { "tip.mode": "individual", "delivery.radiusKm": 8, "delivery.minOrder": major(120) }, locked: [], effectiveFrom: null, note: "منطقة سكنية كبيرة" },
    { scope: "branch", scopeId: B.zayed, values: { "price.adjustBp": 500, "price.roundTo": 5, "delivery.fee": major(35), "discount.maxBp": 3000 }, locked: [], effectiveFrom: null, note: "أسعار زايد أعلى ٥٪ (الإيجار)" },
    { scope: "branch", scopeId: B.alex, values: { "delivery.radiusKm": 4, "cash.safeDropAt": major(10000), "reservation.leadMin": 30 }, locked: [], effectiveFrom: null, note: "" },
    { scope: "branch", scopeId: B.alex, values: { "price.adjustBp": -300 }, locked: [], effectiveFrom: plusDays(today, 10), note: "عرض الصيف يبدأ بعد ١٠ أيام" },
  ];
  layers.forEach((l, i) => doc("rules", `rules:${l.scope}:${l.scopeId}:${l.effectiveFrom ?? "now"}`, l.scope === "branch" ? l.scopeId : null, l, { name: l.note || l.scope, code: `rules:${i}` }));

  /* ── staff ── */
  const asg = (key: string, branchId: string, role: StaffAssignment["role"], home: boolean, extra: Partial<StaffAssignment> = {}): StaffAssignment => ({ memberId: staffId(key), branchId, role, home, grant: [], deny: [], from: "2025-01-01", to: null, ...extra });
  const assignments: StaffAssignment[] = [
    asg("manager", B.zamalek, "manager", true), asg("manager", B.nasr, "supervisor", false, { deny: ["pos.void"] }),
    asg("admin", B.zamalek, "manager", true), asg("admin", B.zayed, "manager", false), asg("admin", B.alex, "manager", false),
    asg("cashier1", B.zamalek, "cashier", true), asg("cashier2", B.nasr, "cashier", true), asg("cashier2", B.zamalek, "cashier", false),
    asg("waiter1", B.zamalek, "waiter", true), asg("waiter2", B.zamalek, "waiter", true), asg("waiter2", B.zayed, "host", false, { grant: ["hall.manage"] }), asg("waiter3", B.zamalek, "waiter", true),
    asg("chef", B.zamalek, "chef", true), asg("chef", B.nasr, "chef", false), asg("kitchen", B.zamalek, "kitchen", true),
    asg("delivery", B.nasr, "delivery", true), asg("delivery2", B.zayed, "delivery", true), asg("delivery3", B.alex, "delivery", true),
    asg("accountant", B.zamalek, "accountant", true), asg("accountant", B.nasr, "accountant", false), asg("accountant", B.zayed, "accountant", false), asg("accountant", B.alex, "accountant", false),
  ];
  assignments.forEach((a, i) => doc("assignment", `asg:${i}`, a.branchId, a, { status: "active" }));
  const loans: StaffLoan[] = [
    { memberId: staffId("waiter1"), kind: "loan", fromBranchId: B.zamalek, toBranchId: B.nasr, from: plusDays(today, 1), to: plusDays(today, 5), reason: "عجز ويترز في نهاية الأسبوع", role: "waiter", requestedBy: staffId("admin"), approvals: [{ by: staffId("admin"), side: "to", decision: "approve", at: created, note: "" }] },
    { memberId: staffId("cashier2"), kind: "transfer", fromBranchId: B.nasr, toBranchId: B.alex, from: plusDays(today, 14), to: null, reason: "انتقال سكن للإسكندرية", role: "cashier", requestedBy: staffId("cashier2"), approvals: [{ by: staffId("manager"), side: "from", decision: "approve", at: created, note: "" }, { by: staffId("admin"), side: "to", decision: "approve", at: created, note: "" }] },
  ];
  loans.forEach((l, i) => doc("loan", `LN-${String(i + 1).padStart(4, "0")}`, l.toBranchId, l, { status: i ? "approved" : "requested" }));
  const targets: HeadcountTarget[] = [];
  const tgt = (branchId: string, role: HeadcountTarget["role"], target: number, min: number) => targets.push({ branchId, role, target, min });
  for (const b of Object.values(B)) {
    tgt(b, "manager", 1, 1);
    tgt(b, "waiter", b === B.alex ? 4 : 6, b === B.alex ? 2 : 3);
    tgt(b, "cashier", 2, 1);
    tgt(b, "chef", 1, 1);
    tgt(b, "delivery", b === B.zamalek ? 3 : 2, 1);
  }
  targets.forEach((t, i) => doc("headcount", `hc:${i}`, t.branchId, t));

  /* ── sourcing ── */
  const sources: SourceNode[] = [
    { id: id("src:ck-obour"), kind: "central_kitchen", name: central ? central.name.ar : "المطبخ المركزي — العبور", branchId: central?.id ?? null, supplierId: null, geo: { lat: 30.2283, lng: 31.4794 }, categories: ["prep", "sauces", "dough", "meat"], radiusKm: 260, leadHours: 12, cutoff: "16:00", days: [0, 1, 2, 3, 4, 6], minOrder: 0, active: true },
    { id: id("src:wh-nasr"), kind: "warehouse", name: "مخزن مدينة نصر الرئيسي", branchId: B.nasr, supplierId: null, geo: { lat: 30.0601, lng: 31.3362 }, categories: ["dry", "packaging", "beverages"], radiusKm: 60, leadHours: 6, cutoff: "18:00", days: [0, 1, 2, 3, 4, 5, 6], minOrder: 0, active: true },
    { id: id("src:sup-obour-veg"), kind: "supplier", name: "سوق العبور للخضار والفاكهة", branchId: null, supplierId: null, geo: { lat: 30.2235, lng: 31.4612 }, categories: ["produce"], radiusKm: 70, leadHours: 10, cutoff: "20:00", days: [0, 1, 2, 3, 4, 6], minOrder: major(500), active: true },
    { id: id("src:sup-nile-meat"), kind: "supplier", name: "شركة النيل للحوم", branchId: null, supplierId: null, geo: { lat: 29.9792, lng: 31.1342 }, categories: ["meat", "poultry"], radiusKm: 80, leadHours: 24, cutoff: "14:00", days: [0, 2, 4], minOrder: major(2000), active: true },
    { id: id("src:sup-alex-bakery"), kind: "supplier", name: "مخبز الساحل", branchId: null, supplierId: null, geo: { lat: 31.2001, lng: 29.9187 }, categories: ["bakery"], radiusKm: 25, leadHours: 4, cutoff: "22:00", days: [0, 1, 2, 3, 4, 5, 6], minOrder: 0, active: true },
    { id: id("src:sup-delta-dairy"), kind: "supplier", name: "ألبان الدلتا", branchId: null, supplierId: null, geo: { lat: 30.7865, lng: 31.0004 }, categories: ["dairy"], radiusKm: 250, leadHours: 24, cutoff: "12:00", days: [1, 3, 5], minOrder: major(1000), active: true },
    { id: id("src:sup-alex-fish"), kind: "supplier", name: "حلقة سمك الأنفوشي", branchId: null, supplierId: null, geo: { lat: 31.2050, lng: 29.8820 }, categories: ["seafood"], radiusKm: 40, leadHours: 6, cutoff: "10:00", days: [0, 1, 2, 3, 4, 5, 6], minOrder: 0, active: true },
  ];
  for (const s of sources) doc("source", `src:${s.id}`, s.branchId, s, { name: s.name });
  const sourcing: SourcingRule[] = [
    { branchId: B.alex, category: "bakery", mode: "fixed", primary: id("src:sup-alex-bakery"), fallbacks: [] },
    { branchId: B.zayed, category: "meat", mode: "fixed", primary: id("src:ck-obour"), fallbacks: [id("src:sup-nile-meat")] },
    { branchId: B.zamalek, category: "*", mode: "nearest", primary: null, fallbacks: [] },
  ];
  sourcing.forEach((r, i) => doc("sourcing", `sr:${i}`, r.branchId, r));

  const items = data.stockItems.filter((i) => i.restaurantId === R && i.kind === "raw").slice(0, 6);
  const it = (n: number) => items[n] ?? { id: id(`demo-item:${n}`), name: L(["طماطم", "بصل", "فراخ", "رز مصري", "زيت عباد", "علب تيك أواي"][n] ?? "صنف", "Item"), baseUnit: "kg" };
  const line = (n: number, qty: number, cost: number, sent: number | null = null, recv: number | null = null) => {
    const x = it(n);
    return { itemId: x.id, name: x.name.ar, unit: String((x as { baseUnit?: string }).baseUnit ?? "kg"), qty, sentQty: sent, receivedQty: recv, unitCost: major(cost) };
  };
  const ev = (daysAgo: number, by: string, action: TransferDoc["status"], note = "") => ({ at: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), by: staffId(by), action, note });
  const transfers: TransferDoc[] = [
    { number: "TR-0001", fromBranchId: B.nasr, toBranchId: B.zamalek, fromLocationId: null, toLocationId: null, lines: [line(0, 20, 18, 20, 20), line(1, 15, 12, 15, 14)], status: "partial", reason: "نقص طماطم وبصل قبل الويك إند", needBy: plusDays(today, -3), history: [ev(4, "manager", "requested"), ev(4, "admin", "approved"), ev(3, "chef", "dispatched"), ev(3, "manager", "partial", "كيس بصل ناقص")] },
    { number: "TR-0002", fromBranchId: B.nasr, toBranchId: B.zayed, fromLocationId: null, toLocationId: null, lines: [line(3, 50, 32, 50, null), line(4, 20, 75, 20, null)], status: "dispatched", reason: "تحويل رز وزيت من المخزن", needBy: today, history: [ev(1, "admin", "requested"), ev(1, "admin", "approved"), ev(0.2, "cashier2", "dispatched")] },
    { number: "TR-0003", fromBranchId: B.zamalek, toBranchId: B.alex, fromLocationId: null, toLocationId: null, lines: [line(2, 120, 95)], status: "requested", reason: "فراخ زيادة في الزمالك وناقصة في إسكندرية", needBy: plusDays(today, 1), history: [ev(0.1, "admin", "requested")] },
    { number: "TR-0004", fromBranchId: B.zayed, toBranchId: B.nasr, fromLocationId: null, toLocationId: null, lines: [line(5, 300, 2.5)], status: "draft", reason: "علب تيك أواي", needBy: null, history: [] },
  ];
  for (const t of transfers) doc("transfer", t.number, t.toBranchId, t, { status: t.status, amount: t.lines.reduce((s, l) => s + l.qty * l.unitCost, 0), name: t.reason });

  const budgets: BranchBudget[] = [
    { branchId: B.zamalek, month, category: "*", amount: major(450000), spent: major(312000) },
    { branchId: B.zamalek, month, category: "meat", amount: major(150000), spent: major(141000) },
    { branchId: B.nasr, month, category: "*", amount: major(380000), spent: major(205000) },
    { branchId: B.zayed, month, category: "*", amount: major(420000), spent: major(436000) },
    { branchId: B.alex, month, category: "*", amount: major(220000), spent: major(98000) },
  ];
  budgets.forEach((b, i) => doc("budget", `bud:${month}:${i}`, b.branchId, b, { amount: b.amount }));
  const chains: ApprovalChain[] = [
    { branchId: null, kind: "purchase", tiers: [{ above: major(2000), role: "manager" }, { above: major(15000), role: "admin" }, { above: major(50000), role: "owner" }] },
    { branchId: null, kind: "transfer", tiers: [{ above: 0, role: "manager" }, { above: major(5000), role: "admin" }] },
    { branchId: null, kind: "expense", tiers: [{ above: major(1000), role: "manager" }, { above: major(10000), role: "owner" }] },
    { branchId: B.alex, kind: "purchase", tiers: [{ above: major(1000), role: "manager" }, { above: major(8000), role: "admin" }] },
  ];
  chains.forEach((c, i) => doc("chain", `chain:${i}`, c.branchId, c));

  const policy: PolicyPush = { title: "حد الخصم الموحد ١٥٪", values: { "discount.maxBp": 1500 }, lock: true, branchIds: [], note: "بعد مراجعة خصومات الشهر اللي فات", pushedAt: new Date(now.getTime() - 30 * 3600_000).toISOString(), acks: { [B.zamalek]: { at: created, by: staffId("manager") }, [B.nasr]: { at: created, by: staffId("manager") } } };
  doc("policy", "POL-0001", null, policy, { status: "pushed", name: policy.title });

  /* ── 6 weeks of daily stats (+ planted anomalies) ── */
  const rand = rng(20261212);
  const profileOf: Record<string, { covers: number; check: number; labour: number; food: number; rating: number }> = {
    [B.zamalek]: { covers: 260, check: 420, labour: 0.24, food: 0.31, rating: 46 },
    [B.nasr]: { covers: 310, check: 360, labour: 0.22, food: 0.33, rating: 44 },
    [B.zayed]: { covers: 240, check: 470, labour: 0.27, food: 0.30, rating: 45 },
    [B.alex]: { covers: 170, check: 300, labour: 0.29, food: 0.34, rating: 42 },
  };
  for (const [branchId, p] of Object.entries(profileOf))
    for (let i = 42; i >= 1; i--) {
      const date = plusDays(today, -i);
      const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
      const weekend = wd === 4 || wd === 5 ? 1.35 : 1;
      let covers = Math.round(p.covers * weekend * (0.9 + rand() * 0.2));
      let sales = major(Math.round(covers * p.check * (0.95 + rand() * 0.1)));
      let voids = Math.round(sales * (0.004 + rand() * 0.004));
      if (branchId === B.nasr && i === 1) {
        covers = Math.round(covers * 0.55);
        sales = Math.round(sales * 0.5);
      }
      if (branchId === B.alex && i === 1) voids = Math.round(sales * 0.045);
      const stat: BranchDayStat = {
        branchId, date, sales, covers, orders: Math.round(covers / 2.6), labourCost: Math.round(sales * p.labour), foodCost: Math.round(sales * p.food), voids,
        discounts: Math.round(sales * (0.02 + rand() * 0.02)), avgTurnMin: Math.round(62 + rand() * 25), complaints: rand() < 0.25 ? 1 + Math.floor(rand() * 2) : 0, rating: p.rating + Math.round(rand() * 4 - 2),
      };
      doc("day-stat", `stat:${branchId}:${date}`, branchId, stat, { date, amount: sales });
    }

  /* ── today's live snapshots for the branches without live rows here ── */
  const at = now.toISOString();
  const live = (branchId: string, x: Omit<BranchLive, "branchId" | "at">) => doc("live", `live:${branchId}`, branchId, { branchId, at, ...x }, { amount: x.sales });
  live(B.nasr, { sales: major(48250), covers: 131, orders: 52, openTables: 17, tables: 24, kitchenLate: 3, avgTicketMin: 24, staffOnShift: 11, staffPlanned: 14, cash: major(23100), voids: major(610), discounts: major(2100), waiting: 7 });
  live(B.zayed, { sales: major(61800), covers: 118, orders: 44, openTables: 19, tables: 30, kitchenLate: 0, avgTicketMin: 14, staffOnShift: 15, staffPlanned: 15, cash: major(9800), voids: major(180), discounts: major(6900), waiting: 2 });
  live(B.alex, { sales: major(19400), covers: 66, orders: 31, openTables: 8, tables: 15, kitchenLate: 1, avgTicketMin: 18, staffOnShift: 7, staffPlanned: 8, cash: major(11200), voids: major(890), discounts: major(450), waiting: 0 });

  /* ── stock positions (last count + average daily use) ── */
  const pos = (branchId: string, n: number, qty: number, daily: number, cost: number) => {
    const x = it(n);
    const s: StockPos = { branchId, itemId: x.id, name: x.name.ar, unit: String((x as { baseUnit?: string }).baseUnit ?? "kg"), qty, daily, unitCost: major(cost) };
    doc("stock-pos", `pos:${branchId}:${n}`, branchId, s);
  };
  pos(B.zamalek, 2, 260, 18, 95);
  pos(B.nasr, 2, 70, 20, 95);
  pos(B.alex, 2, 12, 11, 95);
  pos(B.zayed, 2, 45, 15, 95);
  pos(B.zamalek, 0, 25, 14, 18);
  pos(B.nasr, 0, 190, 12, 18);
  pos(B.zayed, 0, 30, 13, 18);
  pos(B.alex, 3, 8, 6, 32);
  pos(B.nasr, 3, 160, 9, 32);

  /* ── tonight's waitlist at Zamalek ── */
  const wait = (k: string, e: Partial<WaitlistEntry> & Pick<WaitlistEntry, "name" | "phone" | "party">, minsAgo: number) =>
    doc("waitlist", `wl:${k}`, B.zamalek, { prefs: [], quotedMin: 20, status: "waiting", notifiedAt: null, channel: "whatsapp", tableIds: [], note: "", ...e, joinedAt: new Date(now.getTime() - minsAgo * 60_000).toISOString() } satisfies WaitlistEntry, { status: e.status ?? "waiting", name: e.name });
  wait("1", { name: "عائلة المصري", phone: "01005551301", party: 5, prefs: ["kids"], quotedMin: 25 }, 18);
  wait("2", { name: "رنا وصحابها", phone: "01005551302", party: 3, prefs: ["window"], quotedMin: 15 }, 9);
  wait("3", { name: "أستاذ حازم", phone: "01005551303", party: 2, prefs: ["quiet"], quotedMin: 10, status: "notified", notifiedAt: new Date(now.getTime() - 4 * 60_000).toISOString() }, 22);

  data.branchDocs = [...(data.branchDocs ?? []).filter((d) => !docs.some((x) => x.id === d.id)), ...docs];

  /* the demo roles open the new screens (management types keep their saved lists) */
  for (const s of data.mfgSettings) {
    const types = s.lists?.userTypes;
    if (!types) continue;
    for (const t of types) {
      if (!t.screens) continue;
      const add = t.id === "manager" ? ["cc-branches", "cc-hallmgr"] : t.id === "waiter" ? ["cc-hallmgr"] : [];
      t.screens = [...new Set([...t.screens, ...add])];
    }
  }
}
