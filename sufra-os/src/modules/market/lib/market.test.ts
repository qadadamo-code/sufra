import { describe, expect, it } from "vitest";
import type { MarketBid, MarketOrder, MarketOrderLine, MarketProduct, MarketRfq, MarketSupplier } from "@/data/marketTypes";
import { AREAS, haversineKm, supplierCovers, zoneCovers } from "./geo";
import { cairoIso, cairoParts, deliverySlots, deliversToday, firstDeliveryDay } from "./eta";
import { commission, egp, invoiceTotals, lineTotals, monthlyStatement, orderTotals, packPrice, payoutFor, vatByRate } from "./pricing";
import { expandQuery, productScore, searchMarket } from "./search";
import { allowedFor, consolidate, rankForBranch, splitToBranches } from "./branch";
import { centralBranchFor, internalSources, purchaseApproval, purchaseBudget, transferIdeasFor } from "./sourcing";
import { readState } from "@/modules/cc/branches/api";
import { allocationProblems, allToOne, autoAllocate, bidProblem, counterSuggestion, gradeScore, meetsMinimums, rankBids, rankOf, rfqMatches, scoreBids, trustedRating, visibleBids, winProbability } from "./rfq";
import { actionsFor, canDo, fillRate, nextStatus, OrderTransitionError, performance, progress } from "./orders";
import { lastPaid, packsFor, priceAnomaly, priceIndex, reorderList } from "./smart";
import { applyTrust, creditProblem, OPEN_TRUST, tierBonus, trustProblem } from "./trust";
import { creditCheck, openCredit, splitCart } from "./cart";
import { pref, SETTINGS, settingsPerHeadline } from "../settings";

const P = (k: string) => AREAS.find((a) => a.id === k)!.point;
const T0 = "2026-12-10T00:00:00.000Z";
const sup = (id: string, x: Partial<MarketSupplier> = {}): MarketSupplier => ({
  id, createdAt: T0, updatedAt: T0, name: { ar: id, en: id }, slug: id, categories: ["produce"], phone: "", email: "", crNo: "", taxId: "", status: "verified",
  verification: { crDoc: null, taxDoc: null, reviewedBy: null, reviewedAt: null, note: "" }, depot: P("obour"), area: "obour", address: { ar: "", en: "" },
  zone: { areas: [], radiusKm: 0, governorates: ["cairo", "giza"] }, deliveryDays: [0, 1, 2, 3, 4, 6], cutoff: "14:00", leadDays: 0, slots: [{ from: "09:00", to: "12:00" }, { from: "16:00", to: "18:00" }],
  minOrder: 0, minLines: 1, credit: { offered: true, days: 14, defaultLimit: egp(20000) }, ownFleet: true, plan: "growth",
  rating: { avg: 4.5, count: 20, price: 4.5, speed: 4.5, quality: 4.5, packaging: 4.5, communication: 4.5 }, perf: { orders: 0, onTimePct: 0, fillRatePct: 0 }, certified: [], featured: false, bio: { ar: "", en: "" }, color: "#000",
  prefs: {}, capacity: {}, zonePricing: {}, ...x,
});
const prod = (id: string, supplierId: string, key: string, price: number, x: Partial<MarketProduct> = {}): MarketProduct => ({
  id, createdAt: T0, updatedAt: T0, supplierId, category: "produce", key, name: { ar: key === "tomato" ? "طماطم" : key, en: key }, synonyms: [], brand: "", grade: "", origin: "", colour: "", photo: null, baseUnit: "g",
  packs: [{ id: "crate", label: { ar: "قفص 20 كجم", en: "20 kg crate" }, base: 20000, price: egp(price), tiers: [] }], stock: 100, minQty: 1, vatBp: 0, certified: false, active: true, promo: null, ...x,
});

describe("geo — zones ∩ branch location", () => {
  it("measures Cairo distances", () => {
    expect(haversineKm(P("zamalek"), P("maadi"))).toBeGreaterThan(10);
    expect(haversineKm(P("zamalek"), P("maadi"))).toBeLessThan(14);
  });
  it("covers by area, governorate or radius", () => {
    const z = { areas: ["maadi"], radiusKm: 5, governorates: ["giza"] };
    expect(zoneCovers(z, P("zamalek"), P("maadi"), "maadi")).toBe(true);
    expect(zoneCovers(z, P("zamalek"), P("dokki"), "dokki")).toBe(true); // giza
    expect(zoneCovers(z, P("zamalek"), P("downtown"), "downtown")).toBe(true); // radius
    expect(zoneCovers(z, P("zamalek"), P("new-cairo"), "new-cairo")).toBe(false);
    expect(supplierCovers(sup("a", { zone: { areas: [], radiusKm: 0, governorates: ["giza"] } }), P("zamalek"), "zamalek")).toBe(false);
  });
});

describe("eta — lead time & cut-off", () => {
  const s = sup("a");
  it("reads Cairo time", () => {
    const p = cairoParts(new Date("2026-12-12T08:00:00Z")); // Saturday 10:00 Cairo (UTC+2 in winter)
    expect(p).toEqual({ day: "2026-12-12", minutes: 600, dow: 6 });
    expect(cairoIso("2026-12-12", "16:00")).toBe("2026-12-12T14:00:00.000Z");
  });
  it("same day before the cut-off, next delivery day after it", () => {
    expect(firstDeliveryDay(s, new Date("2026-12-12T08:00:00Z"))).toBe("2026-12-12");
    // Saturday 15:00 → after 14:00 cut-off → Sunday
    expect(firstDeliveryDay(s, new Date("2026-12-12T13:00:00Z"))).toBe("2026-12-13");
    // Thursday after cut-off → Friday is not a delivery day → Saturday
    expect(firstDeliveryDay(s, new Date("2026-12-10T13:00:00Z"))).toBe("2026-12-12");
  });
  it("lead days push the first day", () => {
    expect(firstDeliveryDay(sup("b", { leadDays: 2 }), new Date("2026-12-12T08:00:00Z"))).toBe("2026-12-14");
  });
  it("offers ASAP and the slots still reachable today", () => {
    const slots = deliverySlots(s, P("zamalek"), new Date("2026-12-12T08:00:00Z"));
    expect(slots[0].kind).toBe("asap");
    expect(slots.some((x) => x.kind === "today" && x.label === "16:00–18:00")).toBe(true);
    expect(slots.some((x) => x.kind === "today" && x.label === "09:00–12:00")).toBe(false); // already past
    expect(slots.some((x) => x.kind === "tomorrow")).toBe(true);
    expect(deliversToday(s, P("zamalek"), new Date("2026-12-12T08:00:00Z"))).toBe(true);
    expect(deliversToday(s, P("zamalek"), new Date("2026-12-12T13:00:00Z"))).toBe(false);
  });
});

describe("pricing — tiers, VAT, commission, payout", () => {
  const p = prod("p", "a", "tomato", 340, { packs: [{ id: "crate", label: { ar: "", en: "" }, base: 20000, price: egp(340), tiers: [{ minQty: 10, price: egp(320) }] }] });
  it("applies quantity tiers, price lists and promos", () => {
    expect(packPrice(p, p.packs[0], 1)).toBe(egp(340));
    expect(packPrice(p, p.packs[0], 10)).toBe(egp(320));
    expect(packPrice(p, p.packs[0], 1, { discountBp: 500, overrides: [], active: true })).toBe(egp(323));
    expect(packPrice(p, p.packs[0], 1, { discountBp: 0, overrides: [{ productId: "p", packId: "crate", price: egp(300) }], active: true })).toBe(egp(300));
    expect(packPrice({ ...p, promo: { pct: 10, until: "2099-01-01", label: { ar: "", en: "" } } }, p.packs[0], 1)).toBe(egp(306));
  });
  it("VAT per line: exempt produce 0, processed 14%", () => {
    expect(lineTotals({ qty: 2, price: egp(100), vatBp: 1400 })).toEqual({ net: egp(200), vat: egp(28), total: egp(228) });
    const lines = [line({ qty: 2, price: egp(100), vatBp: 0 }), line({ qty: 1, price: egp(50), vatBp: 1400, acceptedQty: 1 })];
    expect(orderTotals(lines)).toEqual({ net: egp(250), vat: egp(7), total: egp(257) });
    expect(vatByRate(lines).map((r) => r.bp)).toEqual([0, 1400]);
  });
  it("invoices only what was accepted at QC", () => {
    const lines = [line({ qty: 10, price: egp(100), vatBp: 1400, deliveredQty: 9, acceptedQty: 8 })];
    expect(invoiceTotals(lines)).toEqual({ net: egp(800), vat: egp(112), total: egp(912) });
  });
  it("commission follows the website plans (min, cap) and overrides", () => {
    expect(commission("starter", egp(100))).toBe(egp(15)); // 6% = 6 < min 15
    expect(commission("starter", egp(1000))).toBe(egp(60));
    expect(commission("growth", egp(100000))).toBe(egp(1500)); // 3.5% = 3500 capped at 1500
    expect(commission("distributor", egp(10000))).toBe(egp(200));
    expect(commission("growth", 0)).toBe(0);
    expect(commission("growth", egp(1000), 250)).toBe(egp(25));
  });
  it("payout: Sufra collects online and pays net; otherwise the supplier owes the fees", () => {
    const o = { lines: [line({ qty: 10, price: egp(100), vatBp: 0, acceptedQty: 10 })], status: "received" as const, payment: { terms: "online" as const, status: "paid" as const, paid: egp(1000), dueDate: null, intentId: null } };
    const p1 = payoutFor(o, "growth");
    expect(p1.commission).toBe(egp(35));
    expect(p1.collection).toBe(egp(15));
    expect(p1.feesVat).toBe(egp(7));
    expect(p1.net).toBe(egp(1000 - 35 - 15 - 7));
    const p2 = payoutFor({ ...o, payment: { ...o.payment, terms: "credit" } }, "growth");
    expect(p2.net).toBe(-egp(35 + 4.9));
    expect(payoutFor({ ...o, status: "cancelled" as never }, "growth").commission).toBe(0);
    const st = monthlyStatement([o], "growth");
    expect(st.subscription).toBe(egp(1490));
    expect(st.balance).toBe(egp(1000) - st.fees);
  });
});

function line(x: Partial<MarketOrderLine>): MarketOrderLine {
  return { id: Math.random().toString(36), productId: null, rfqLineId: null, key: null, name: "x", packId: null, packLabel: "", baseUnit: "g", base: 1000, qty: 1, price: 0, vatBp: 0, confirmedQty: null, deliveredQty: null, acceptedQty: null, stockItemId: null, ...x };
}

describe("search — Arabic normalisation & synonyms, grouped by product", () => {
  it("expands synonyms", () => {
    expect(expandQuery("بندورة")).toContain("طماطم");
    expect(expandQuery("دجاج")).toContain("فراخ");
  });
  it("scores with tashkeel / taa marbuta / synonyms", () => {
    const p = prod("p", "a", "tomato", 340);
    expect(productScore("طماطم", p)).toBeGreaterThan(80);
    expect(productScore("بندوره", p)).toBeGreaterThan(80);
    expect(productScore("خيار", p)).toBe(0);
  });
  it("groups offers per product, only from suppliers covering the branch, cheapest per kilo first", () => {
    const sA = sup("a"), sB = sup("b", { zone: { areas: [], radiusKm: 0, governorates: ["giza"] } }), sC = sup("c");
    const products = [prod("1", "a", "tomato", 360), prod("2", "b", "tomato", 300), prod("3", "c", "tomato", 330), prod("4", "c", "cucumber", 22)];
    const g = searchMarket(products, [sA, sB, sC], { q: "بندورة" }, { point: P("zamalek"), area: "zamalek", now: new Date("2026-12-12T08:00:00Z") });
    expect(g).toHaveLength(1);
    expect(g[0].offers.map((o) => o.supplier.id)).toEqual(["c", "a"]);
    expect(g[0].low).toBeLessThan(g[0].high);
  });
  it("branch rules hide forbidden suppliers and put preferred first", () => {
    const products = [prod("1", "a", "tomato", 360), prod("3", "c", "tomato", 330), prod("5", "d", "tomato", 300)];
    const rule = { allowed: { produce: ["a", "c"] }, preferred: { produce: ["a"] } } as never;
    const g = searchMarket(products, [sup("a"), sup("c"), sup("d")], { q: "" }, { point: P("zamalek"), area: "zamalek", now: new Date("2026-12-12T08:00:00Z"), rule });
    expect(g[0].offers.map((o) => o.supplier.id)).toEqual(["a", "c"]);
  });
  it("filters: delivers today, certified, rating", () => {
    const products = [prod("1", "a", "tomato", 360), prod("2", "b", "tomato", 300, { certified: true })];
    const ctx = { point: P("zamalek"), area: "zamalek", now: new Date("2026-12-12T08:00:00Z") };
    const late = sup("b", { leadDays: 1, rating: { ...sup("x").rating, avg: 3 } });
    expect(searchMarket(products, [sup("a"), late], { q: "", today: true }, ctx)[0].offers).toHaveLength(1);
    expect(searchMarket(products, [sup("a"), late], { q: "", certified: true }, ctx)[0].offers.map((o) => o.supplier.id)).toEqual(["b"]);
    expect(searchMarket(products, [sup("a"), late], { q: "", minRating: 4 }, ctx)[0].offers.map((o) => o.supplier.id)).toEqual(["a"]);
  });
});

describe("multi-branch sourcing", () => {
  // the Branches team's rows (branch_docs) → its state; the market only adapts them (./sourcing.ts)
  const doc = (kind: string, data: object, branchId: string | null = null, i = Math.random()) => ({ id: `${kind}-${i}`, createdAt: "", updatedAt: "", restaurantId: "R", kind, branchId, code: kind, name: kind, status: "active", date: null, amount: 0, data, createdBy: null });
  const month = cairoParts(new Date()).day.slice(0, 7);
  const node = (id: string, kind: string, branchId: string | null, at: string, extra: object = {}) => ({ id, kind, name: id, branchId, supplierId: null, geo: P(at), categories: [], radiusKm: 60, leadHours: 12, cutoff: "14:00", days: [], minOrder: 0, active: true, ...extra });
  const state = readState([
    doc("settings", { sourcing: { budgetHardStop: true } }),
    doc("profile", { branchId: "zm", geo: P("zamalek") }, "zm"),
    doc("profile", { branchId: "md", geo: P("maadi") }, "md"),
    doc("profile", { branchId: "ck", geo: P("obour") }, "ck"),
    doc("chain", { branchId: null, kind: "purchase", tiers: [{ above: egp(2000), role: "manager" }, { above: egp(15000), role: "owner" }] }),
    doc("chain", { branchId: "md", kind: "purchase", tiers: [{ above: egp(500), role: "manager" }] }, "md"),
    doc("chain", { branchId: null, kind: "transfer", tiers: [{ above: 0, role: "chef" }] }),
    doc("budget", { branchId: "zm", month, category: "*", amount: egp(10000), spent: egp(7000) }, "zm"),
    doc("budget", { branchId: "zm", month, category: "meat", amount: egp(5000), spent: egp(4500) }, "zm"),
    doc("source", node("hub", "warehouse", "ck", "obour")),
    doc("source", node("sup", "supplier", null, "zamalek")),
  ] as never);
  it("approvals come from the Branches purchase chain (branch chain, else the org's)", () => {
    expect(purchaseApproval(state, "zm", egp(1500))).toBeNull();
    expect(purchaseApproval(state, "zm", egp(3000))!.steps.map((x) => x.role)).toEqual(["manager"]);
    expect(purchaseApproval(state, "zm", egp(20000))!.steps.map((x) => x.role)).toEqual(["manager", "owner"]);
    expect(purchaseApproval(state, "md", egp(600))!.steps.map((x) => x.role)).toEqual(["manager"]);
    // no purchasing permission → the first tier approves even below its threshold
    expect(purchaseApproval(state, "zm", egp(100), true)!.steps.map((x) => x.role)).toEqual(["manager"]);
    expect(purchaseApproval(null, "zm", egp(1e6))).toBeNull();
  });
  it("budgets come from Branches: category budget first, hard stop from its settings", () => {
    expect(purchaseBudget(state, "zm", egp(1000))!.state).toBe("warn");
    expect(purchaseBudget(state, "zm", egp(4000))!.blocked).toBe(true);
    expect(purchaseBudget(state, "zm", egp(400), "meat")!.usedBp).toBe(9800);
    expect(purchaseBudget(state, "zm", egp(1000), "meat")!.blocked).toBe(true);
    expect(purchaseBudget(state, "md", egp(1e6))!.state).toBe("none");
    expect(purchaseBudget(null, "zm", 1)).toBeNull();
  });
  it("nearest hub and internal sources come from the Branches source nodes", () => {
    expect(centralBranchFor(state, "zm")).toBe("ck");
    expect(internalSources(state, "zm").map((r) => r.source.id)).toEqual(["hub"]);
    expect(internalSources(state, "ck")).toEqual([]);
  });
  it("transfer ideas are Branches' transferIdeas, only those ending at this branch", () => {
    const stock = [
      { branchId: "md", itemId: "tom", name: "طماطم", unit: "kg", qty: 200, daily: 5, unitCost: egp(10) },
      { branchId: "zm", itemId: "tom", name: "طماطم", unit: "kg", qty: 2, daily: 5, unitCost: egp(10) },
    ];
    const ideas = transferIdeasFor(state, stock, "zm");
    expect(ideas.length).toBe(1);
    expect(ideas[0].fromBranchId).toBe("md");
    expect(transferIdeasFor(state, stock, "md")).toEqual([]);
  });
  it("allowed / preferred suppliers", () => {
    expect(allowedFor({ allowed: { meat: ["x"] }, preferred: {} }, "meat", "y").allowed).toBe(false);
    expect(allowedFor({ allowed: {}, preferred: { meat: ["y"] } }, "meat", "y")).toEqual({ allowed: true, preferred: true });
  });
  it("ranks suppliers for this branch: covers → distance band → earliest slot → price → rating", () => {
    const now = new Date("2026-12-12T08:00:00Z");
    const near = sup("near", { depot: P("dokki") }), far = sup("far", { depot: P("obour") }), out = sup("out", { depot: P("dokki"), zone: { areas: [], radiusKm: 0, governorates: ["giza"] } });
    const late = sup("late", { depot: P("dokki"), leadDays: 1 });
    const r = rankForBranch([far, out, late, near], { point: P("zamalek"), area: "zamalek" }, "produce", now);
    expect(r.map((x) => x.supplier.id)).toEqual(["near", "late", "far", "out"]);
  });
  it("consolidates branch needs and splits the award back", () => {
    const lines = consolidate([
      { branchId: "zm", lines: [{ name: "طماطم", key: "tomato", category: "produce", qty: 7, unit: "كيلو", notes: "", targetPrice: null }] },
      { branchId: "md", lines: [{ name: "طماطم", key: "tomato", category: "produce", qty: 13, unit: "كيلو", notes: "حمرا", targetPrice: null }] },
    ], (i) => `l${i}`);
    expect(lines).toHaveLength(1);
    expect(lines[0].qty).toBe(20);
    expect(lines[0].perBranch).toEqual({ zm: 7, md: 13 });
    const split = splitToBranches(19, { zm: 7, md: 13 });
    expect(split.zm + split.md).toBeCloseTo(19, 6);
  });
});

const rfq = (x: Partial<MarketRfq> = {}): MarketRfq => ({
  id: "r1", restaurantId: "R", createdAt: T0, updatedAt: T0, number: 1, title: "", branchId: "zm", deliverTo: { mode: "branch", branchIds: ["zm"], centralBranchId: null }, point: P("zamalek"), area: "zamalek", restaurantName: "",
  lines: [
    { id: "chicken", name: "فراخ", key: "chicken-whole", category: "poultry", qty: 200, unit: "فرخة", notes: "", targetPrice: null },
    { id: "spice", name: "بهار", key: null, category: "spices", qty: 500, unit: "كيس", notes: "", targetPrice: null },
    { id: "milk", name: "لبن", key: "milk", category: "dairy", qty: 20, unit: "لتر", notes: "", targetPrice: null },
    { id: "tomato", name: "طماطم", key: "tomato", category: "produce", qty: 7, unit: "كيلو", notes: "", targetPrice: null },
    { id: "cucumber", name: "خيار", key: "cucumber", category: "produce", qty: 20, unit: "كيلو", notes: "", targetPrice: null },
  ],
  neededFrom: T0, neededTo: T0, budget: null, qualityNotes: "", photos: [], visibility: "zone", radiusKm: 15, invited: [], mode: "sealed", deadline: "2026-12-12T12:00:00.000Z", status: "open", round: 1,
  weights: { price: 40, speed: 20, quality: 20, rating: 20 }, allowSplit: true, award: null, createdBy: null, ...x,
});
const bid = (supplierId: string, prices: Record<string, [number, number]>, x: Partial<MarketBid> = {}): MarketBid => ({
  id: `b-${supplierId}`, createdAt: T0, updatedAt: T0, rfqId: "r1", restaurantId: "R", supplierId, round: 1,
  lines: Object.entries(prices).map(([lineId, [price, qty]]) => ({ lineId, price: egp(price), qty, brand: "", grade: "", vatBp: 0 })),
  minLines: 1, minValue: 0, deliveryHours: 24, extras: "", validUntil: T0, status: "submitted", submittedAt: T0, counter: null, ...x,
});

describe("RFQ — matching & sealed bids", () => {
  it("matches by visibility, category and zone", () => {
    const r = rfq();
    expect(rfqMatches(r, sup("a", { categories: ["produce"] }))).toBe(true);
    expect(rfqMatches(r, sup("a", { categories: ["cleaning"] }))).toBe(false);
    expect(rfqMatches(r, sup("a", { zone: { areas: [], radiusKm: 0, governorates: ["giza"] } }))).toBe(false);
    expect(rfqMatches({ ...r, visibility: "all" }, sup("a", { zone: { areas: [], radiusKm: 0, governorates: ["giza"] } }))).toBe(true);
    expect(rfqMatches({ ...r, visibility: "invited", invited: ["b"] }, sup("a"))).toBe(false);
    expect(rfqMatches({ ...r, visibility: "nearby", radiusKm: 5 }, sup("a", { depot: P("obour") }))).toBe(false);
    expect(rfqMatches(r, sup("a", { status: "pending" }))).toBe(false);
  });
  it("a supplier sees only its own bid; the restaurant sees no prices before a sealed deadline", () => {
    const r = rfq();
    const bids = [bid("a", { tomato: [300, 7] }), bid("b", { tomato: [280, 7] })];
    const before = new Date("2026-12-12T10:00:00Z"), after = new Date("2026-12-12T13:00:00Z");
    expect(visibleBids(r, bids, { side: "supplier", supplierId: "a" }, after).bids.map((b) => b.supplierId)).toEqual(["a"]);
    expect(visibleBids(r, bids, { side: "restaurant", restaurantId: "R" }, before)).toMatchObject({ bids: [], count: 2, sealed: true });
    expect(visibleBids(r, bids, { side: "restaurant", restaurantId: "R" }, after).bids).toHaveLength(2);
    expect(visibleBids(r, bids, { side: "restaurant", restaurantId: "OTHER" }, after).bids).toHaveLength(0);
    expect(visibleBids({ ...r, mode: "open" }, bids, { side: "restaurant", restaurantId: "R" }, before).bids).toHaveLength(2);
    expect(rankOf("b", bids, r)).toEqual({ rank: 1, of: 2 });
  });
  it("validates bids: deadline, quantities, partial", () => {
    const r = rfq();
    const now = new Date("2026-12-12T10:00:00Z");
    expect(bidProblem(r, [{ lineId: "tomato", price: egp(10), qty: 8, brand: "", grade: "", vatBp: 0 }], { allowPartial: true, now })).toMatch(/أكبر/);
    expect(bidProblem(r, [{ lineId: "tomato", price: egp(10), qty: 7, brand: "", grade: "", vatBp: 0 }], { allowPartial: false, now })).toMatch(/جزئية/);
    expect(bidProblem(r, [{ lineId: "tomato", price: egp(10), qty: 7, brand: "", grade: "", vatBp: 0 }], { allowPartial: true, now })).toBeNull();
    expect(bidProblem(r, [{ lineId: "tomato", price: egp(10), qty: 7, brand: "", grade: "", vatBp: 0 }], { allowPartial: true, now: new Date("2026-12-12T13:00:00Z") })).toMatch(/خلص/);
  });
});

describe("RFQ — ranking & weighted score", () => {
  const sups = [sup("a", { rating: { ...sup("x").rating, avg: 4.9, count: 50, quality: 5 } }), sup("b", { rating: { ...sup("x").rating, avg: 3.5, count: 50, quality: 3 } })];
  const bids = [bid("a", { tomato: [320, 7], cucumber: [24, 20] }, { deliveryHours: 6 }), bid("b", { tomato: [280, 7], cucumber: [20, 20] }, { deliveryHours: 30 })];
  it("cheapest, fastest, best rated", () => {
    const s = scoreBids(rfq(), bids, sups);
    expect(rankBids(s, "price")[0].bid.supplierId).toBe("b");
    expect(rankBids(s, "speed")[0].bid.supplierId).toBe("a");
    expect(rankBids(s, "rating")[0].bid.supplierId).toBe("a");
  });
  it("weights change the overall winner", () => {
    const priceHeavy = rankBids(scoreBids(rfq(), bids, sups, { price: 100, speed: 0, quality: 0, rating: 0 }, 0), "best");
    const qualityHeavy = rankBids(scoreBids(rfq(), bids, sups, { price: 10, speed: 30, quality: 30, rating: 30 }, 0), "best");
    expect(priceHeavy[0].bid.supplierId).toBe("b");
    expect(qualityHeavy[0].bid.supplierId).toBe("a");
  });
  it("grades and trusted rating", () => {
    expect(gradeScore("درجة أولى")).toBeGreaterThan(gradeScore("درجة تانية"));
    expect(trustedRating(5, 1)).toBeLessThan(trustedRating(4.8, 100));
  });
});

describe("RFQ — auto-allocation honouring supplier minimums", () => {
  const r = rfq();
  it("picks the cheapest supplier per line (split award)", () => {
    const bids = [bid("a", { chicken: [95, 200], tomato: [17, 7] }), bid("b", { chicken: [98, 200], tomato: [15, 7], cucumber: [21, 20] })];
    const res = autoAllocate(r, bids, { objective: "price" });
    expect(res.allocation.find((a) => a.lineId === "chicken")!.supplierId).toBe("a");
    expect(res.allocation.find((a) => a.lineId === "tomato")!.supplierId).toBe("b");
    expect(res.uncovered.map((u) => u.lineId).sort()).toEqual(["milk", "spice"]);
  });
  it("splits a line when one supplier has too little", () => {
    const bids = [bid("a", { chicken: [95, 120] }), bid("b", { chicken: [98, 200] })];
    const res = autoAllocate(r, bids, { objective: "price" });
    expect(res.allocation.filter((a) => a.lineId === "chicken").map((a) => [a.supplierId, a.qty])).toEqual([["a", 120], ["b", 80]]);
  });
  it("never breaks a supplier's minimum lines: gives it enough lines or drops it", () => {
    // b is cheapest on tomato only but wants ≥ 3 lines; a covers everything a bit dearer
    const bids = [
      bid("a", { chicken: [95, 200], tomato: [17, 7], cucumber: [22, 20] }),
      bid("b", { chicken: [96, 200], tomato: [15, 7], cucumber: [23, 20] }, { minLines: 3 }),
    ];
    const res = autoAllocate(r, bids, { objective: "price", extraSupplierCostBp: 0 });
    const byB = res.allocation.filter((a) => a.supplierId === "b");
    expect(byB.length === 0 || byB.length >= 3).toBe(true);
    for (const b of bids) expect(meetsMinimums(b, res.allocation.filter((a) => a.supplierId === b.supplierId))).toBe(true);
    expect(allocationProblems(r, bids, res.allocation)).toEqual([]);
  });
  it("honours a minimum order value", () => {
    const bids = [bid("a", { tomato: [17, 7], cucumber: [22, 20] }), bid("b", { tomato: [15, 7] }, { minValue: egp(1000) })];
    const res = autoAllocate(r, bids, { objective: "price" });
    expect(res.allocation.some((a) => a.supplierId === "b")).toBe(false);
    const forced = allToOne(r, bids[1]);
    expect(allocationProblems(r, bids, forced)[0]).toMatch(/الحد الأدنى/);
  });
  it("no split → one supplier per line; maxSuppliers caps the award", () => {
    const bids = [bid("a", { chicken: [95, 120], tomato: [17, 7] }), bid("b", { chicken: [98, 200], tomato: [15, 7] })];
    const noSplit = autoAllocate(r, bids, { objective: "price", allowSplit: false });
    expect(noSplit.allocation.filter((a) => a.lineId === "chicken")).toEqual([{ lineId: "chicken", supplierId: "b", qty: 200, price: egp(98) }]);
    const one = autoAllocate(r, bids, { objective: "price", maxSuppliers: 1 });
    expect(one.suppliers).toHaveLength(1);
  });
  it("counter-offer suggestion and win probability", () => {
    const bids = [bid("a", { tomato: [17, 7] }), bid("b", { tomato: [15, 7] })];
    expect(counterSuggestion("tomato", bids[0], bids)).toBe(egp(15));
    expect(counterSuggestion("tomato", bids[1], bids, 10)).toBe(egp(13.5));
    expect(winProbability({ priceRatioToIndex: 0.9, coverage: 1, rating: 4.8, pastWinRate: 0.5, bidders: 2 })).toBeGreaterThan(winProbability({ priceRatioToIndex: 1.2, coverage: 0.5, rating: 4, pastWinRate: 0.1, bidders: 6 }));
  });
});

describe("order state machine", () => {
  const o = { status: "placed" as const, deliveryMode: "supplier" as const };
  it("walks the happy path with the right side", () => {
    expect(nextStatus(o, "confirm", "supplier")).toBe("confirmed");
    expect(nextStatus({ ...o, status: "confirmed" }, "prepare", "supplier")).toBe("preparing");
    expect(nextStatus({ ...o, status: "preparing" }, "dispatch", "supplier")).toBe("dispatched");
    expect(nextStatus({ ...o, status: "dispatched" }, "deliver", "supplier")).toBe("delivered");
    expect(nextStatus({ ...o, status: "delivered" }, "receive", "restaurant")).toBe("received");
    expect(nextStatus({ ...o, status: "received" }, "invoice", "restaurant")).toBe("invoiced");
    expect(nextStatus({ ...o, status: "invoiced" }, "pay", "restaurant")).toBe("paid");
    expect(nextStatus({ ...o, status: "paid" }, "close", "restaurant")).toBe("closed");
  });
  it("refuses the wrong side or state", () => {
    expect(() => nextStatus(o, "confirm", "restaurant")).toThrow(OrderTransitionError);
    expect(() => nextStatus({ ...o, status: "preparing" }, "cancel", "restaurant")).toThrow();
    expect(canDo({ ...o, status: "dispatched" }, "deliver", "restaurant")).toBe(false);
    expect(canDo({ status: "dispatched", deliveryMode: "pickup" }, "deliver", "restaurant")).toBe(true);
    expect(canDo({ status: "preparing", deliveryMode: "supplier" }, "dispatch", "logistics")).toBe(false);
    expect(canDo({ status: "preparing", deliveryMode: "sufra" }, "dispatch", "logistics")).toBe(true);
    expect(actionsFor(o, "supplier").sort()).toEqual(["confirm", "partial", "reject"]);
    expect(progress("closed")).toBe(1);
  });
  it("fill rate and performance", () => {
    const ord = { lines: [line({ qty: 10, price: 10, acceptedQty: 8 })], window: { kind: "tomorrow" as const, from: T0, to: "2026-12-10T12:00:00.000Z" }, events: [{ at: "2026-12-10T11:00:00.000Z", side: "supplier" as const, by: "", action: "deliver" }], status: "received" as const, rating: { price: 5, speed: 4, quality: 5, packaging: 4, communication: 5, note: "", at: T0 } };
    expect(fillRate(ord)).toBeCloseTo(0.8);
    expect(performance([ord as unknown as MarketOrder])).toMatchObject({ onTimePct: 100, fillRatePct: 80, rating: 4.6 });
  });
});

describe("smart layer", () => {
  const products = [prod("1", "a", "tomato", 300), prod("2", "b", "tomato", 340), prod("3", "c", "tomato", 400)];
  it("market price index and anomalies", () => {
    const idx = priceIndex(products);
    expect(idx.get("tomato")!.median).toBe(egp(17)); // 340 / 20 kg
    expect(priceAnomaly("tomato", egp(20), idx, 15)).toMatchObject({ kind: "above_index" });
    expect(priceAnomaly("tomato", egp(17.5), idx, 15)).toBeNull();
    expect(priceAnomaly("tomato", egp(18), idx, 5, egp(15))).toMatchObject({ kind: "above_last_paid", pct: 20 });
  });
  it("last price paid", () => {
    const orders = [{ status: "received" as const, createdAt: "2026-12-01T00:00:00Z", lines: [line({ key: "tomato", price: egp(300), base: 20000 })] }];
    expect(lastPaid(orders, "tomato")).toBe(egp(15));
  });
  it("auto reorder list from stock, par and forecast", () => {
    const item = (id: string, x: object) => ({ id, active: true, marketKey: id, name: { ar: id, en: id }, levels: { min: 5000, par: 20000, max: 40000 }, branchLevels: {}, ...x }) as never;
    const list = reorderList([item("tomato", {}), item("onion", {}), item("salt", { marketKey: null })], (id) => (id === "tomato" ? 0 : 30000), () => 7000, { branchId: null });
    expect(list.map((x) => x.key)).toEqual(["tomato"]);
    expect(list[0].reason).toBe("out");
    expect(list[0].need).toBe(23000);
    expect(packsFor(products[0], 23000)).toBe(2);
  });
});

describe("cart", () => {
  it("splits per supplier and checks minimums & stock", () => {
    const s = [sup("a", { minOrder: egp(500), minLines: 2 }), sup("b")];
    const products = [prod("1", "a", "tomato", 340), prod("2", "b", "tomato", 300, { stock: 1 })];
    const groups = splitCart([{ productId: "1", packId: "crate", qty: 1 }, { productId: "2", packId: "crate", qty: 2 }], products, s);
    const a = groups.find((g) => g.supplier.id === "a")!;
    expect(a.problems).toEqual(["min_order", "min_lines"]);
    expect(a.shortBy).toBe(egp(160));
    expect(groups.find((g) => g.supplier.id === "b")!.problems).toEqual(["stock:2"]);
  });
  it("credit limit", () => {
    const orders = [{ supplierId: "a", status: "received" as const, payment: { terms: "credit" as const, status: "partial" as const, paid: egp(1000), dueDate: null, intentId: null }, totals: { net: 0, vat: 0, total: egp(5000), commission: 0 } }];
    expect(openCredit(orders, "a")).toBe(egp(4000));
    expect(creditCheck(sup("a"), null, egp(4000), egp(16000)).ok).toBe(true);
    expect(creditCheck(sup("a"), { creditLimit: egp(10000) }, egp(4000), egp(7000)).ok).toBe(false);
    expect(creditCheck(sup("a", { credit: { offered: false, days: 0, defaultLimit: 0 } }), null, 0, 1).ok).toBe(false);
  });
});

describe("settings", () => {
  it("has ≥ 10 settings for each of the ten headlines", () => {
    const per = settingsPerHeadline();
    for (let h = 1; h <= 10; h++) expect(per[h]).toBeGreaterThanOrEqual(10);
    expect(new Set(SETTINGS.map((s) => s.key)).size).toBe(SETTINGS.length);
  });
  it("reads values with defaults and branch overrides", () => {
    expect(pref<number>({}, "rfq.defaultHours")).toBe(24);
    expect(pref<boolean>({ "award.allowSplit": false }, "award.allowSplit")).toBe(false);
    expect(pref<string>({ "branch.cutoff": "13:00", "branch:zm:branch.cutoff": "12:00" }, "branch.cutoff", "zm")).toBe("12:00");
  });
});

import { catalogToCsv, CSV_HEADER, parseCatalogCsv, splitCsvLine } from "./csv";
describe("catalogue CSV import", () => {
  it("splits quoted values", () => {
    expect(splitCsvLine('a,"b, c","d ""x"""')).toEqual(["a", "b, c", 'd "x"']);
  });
  it("groups packs per product and reports bad rows", () => {
    const csv = [CSV_HEADER, "tomato,طماطم,Tomatoes,produce,g,crate,قفص 20 كجم,20000,340,50,0,درجة أولى,,العبور,10,320", "tomato,طماطم,Tomatoes,produce,g,kg,كيلو,1000,19,500,0,درجة أولى,,العبور,,", "x,,X,produce,g,kg,كيلو,1000,1,1,0,,,,,", "y,واي,Y,toys,g,kg,كيلو,1000,1,1,0,,,,,"].join("\n");
    const r = parseCatalogCsv(csv);
    expect(r.products).toHaveLength(1);
    expect(r.products[0].packs.map((p) => [p.id, p.price, p.tiers.length])).toEqual([["crate", egp(340), 1], ["kg", egp(19), 0]]);
    expect(r.errors.map((e) => e.line)).toEqual([4, 5]);
    expect(parseCatalogCsv(catalogToCsv(r.products)).products).toEqual(r.products);
  });
  it("needs the required columns", () => {
    expect(parseCatalogCsv("key,name_ar\nx,y").errors[0].message).toMatch(/عمود ناقص/);
  });
});

describe("zone pricing", () => {
  it("applies the supplier's area discount or surcharge after tiers, not over a contract override", () => {
    const p = { id: "p", promo: null };
    const pack = { id: "k", label: { ar: "كيلو", en: "kg" }, base: 1000, price: egp(100), tiers: [] };
    expect(packPrice(p, pack, 1, null, undefined, 500)).toBe(egp(95));
    expect(packPrice(p, pack, 1, null, undefined, -1000)).toBe(egp(110));
    expect(packPrice(p, pack, 1, { discountBp: 0, active: true, overrides: [{ productId: "p", packId: "k", price: egp(90) }] }, undefined, 500)).toBe(egp(90));
  });
});

describe("Partners & Trust rules", () => {
  const cap = { maxOrder: egp(10_000), maxOpen: 3 };
  it("suspended suppliers drop out; tier nudges the score; probation is capped", () => {
    const s = { id: "a", status: "verified" } as MarketSupplier;
    expect(applyTrust([s], () => ({ ...OPEN_TRUST, canTransact: false }))[0].status).toBe("suspended");
    expect(applyTrust([s], () => OPEN_TRUST)[0]).toBe(s);
    expect(tierBonus("gold")).toBeGreaterThan(tierBonus("approved"));
    expect(tierBonus("probation")).toBeLessThan(0);
    expect(tierBonus(null)).toBe(0);
    expect(trustProblem({ ...OPEN_TRUST, canTransact: false }, 1, 0, cap)).toMatch(/موقوف/);
    expect(trustProblem({ ...OPEN_TRUST, tier: "probation" }, egp(20_000), 0, cap)).toMatch(/الحد/);
    expect(trustProblem({ ...OPEN_TRUST, tier: "probation" }, egp(1_000), 3, cap)).toMatch(/مفتوحة/);
    expect(trustProblem({ ...OPEN_TRUST, tier: "probation" }, egp(1_000), 2, cap)).toBeNull();
    expect(trustProblem({ ...OPEN_TRUST, tier: "gold" }, egp(99_000), 9, cap)).toBeNull();
  });
  it("pay-later within the restaurant's Partners credit; unmanaged restaurants keep supplier terms", () => {
    expect(creditProblem(null, egp(1))).toBeNull();
    expect(creditProblem({ limit: 0, available: 0, termsDays: 0, frozen: false, managed: false }, egp(1))).toBeNull();
    expect(creditProblem({ limit: egp(100), available: egp(50), termsDays: 7, frozen: false, managed: true }, egp(60))).toMatch(/حد الآجل/);
    expect(creditProblem({ limit: egp(100), available: egp(50), termsDays: 7, frozen: false, managed: true }, egp(40))).toBeNull();
    expect(creditProblem({ limit: 0, available: 0, termsDays: 0, frozen: true, managed: true }, egp(1))).toMatch(/متوقف/);
  });
  it("gold tier wins a tie in best overall", () => {
    const rfq = { lines: [{ id: "l", qty: 10 }] } as MarketRfq;
    const bid = (id: string) => ({ id, supplierId: id, status: "submitted", deliveryHours: 12, lines: [{ lineId: "l", qty: 10, price: egp(10), grade: "", brand: "", vatBp: 0 }] }) as unknown as MarketBid;
    const sups = ["x", "y"].map((id) => ({ id, rating: { avg: 4, count: 5, quality: 4 } }) as MarketSupplier);
    const sc = scoreBids(rfq, [bid("x"), bid("y")], sups, undefined, 10, (id) => (id === "y" ? "gold" : null));
    expect(rankBids(sc, "best")[0].bid.supplierId).toBe("y");
  });
});
