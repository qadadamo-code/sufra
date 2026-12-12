import { describe, expect, it } from "vitest";
import { T } from "@/lib/costing/testKitchen";
import { loadDefaultChart, saveSettings } from "@/modules/cc/finance/ops";
import { submitEntry } from "@/modules/cc/finance/journalOps";
import { financeDb } from "@/modules/cc/finance/testDb";
import { levelId } from "@/modules/inventory/stock";
import { lineUnit } from "@/modules/cc/lib";
import type { MarketOrder, MarketRfq, MarketSupplier } from "@/data/marketTypes";
import { egp } from "./lib/pricing";
import { approvalFor, awardRfq, decideApproval, MarketError, openDispute, payOrder, placeOrders, receiveOrder, settleDispute, submitBid, supplierAct, rateOrder, withdrawBid } from "./ops";
import { splitCart } from "./lib/cart";
import { marketOrderDeliveryRequest, registerMarketDeliveryProvider, registerMarketPartnerHooks, setMarketOrderDeliveryStatus } from "./hooks";
import { OPEN_TRUST } from "./lib/trust";
import { readState } from "@/modules/cc/branches/api";
import { createShipmentFromSource } from "@/modules/logistics/ops";
import { installLogisticsBridge, shipmentInput } from "./logisticsBridge";

const boss = { id: null, name: "المدير", canApprove: true };
const T0 = "2026-11-10T00:00:00.000Z";

describe("market operations wired into stores & finance", async () => {
  const db = await financeDb();
  await loadDefaultChart(db);
  await saveSettings(db, { startDate: "2026-11-01", costing: "average" });
  const acc = Object.fromEntries((await db.list("finAccounts")).map((a) => [a.code, a.id]));
  await submitEntry(db, null, { date: "2026-11-02", memo: "cap", branchId: null, lines: [{ account: acc["110101"], debit: egp(100_000), credit: 0 }, { account: acc["3101"], debit: 0, credit: egp(100_000) }] }, boss);
  const mayo = (await db.get("stockItems", T.mayo))!;
  const loc = (await db.list("storageLocations"))[0];
  const sup = (await db.repo.insert("marketSuppliers", {
    name: { ar: "ألبان الواحة", en: "El-Waha" }, slug: "elwaha", categories: ["dairy"], phone: "", email: "w@x", crNo: "1", taxId: "2", status: "verified", verification: { crDoc: null, taxDoc: null, reviewedBy: null, reviewedAt: null, note: "" },
    depot: { lat: 30, lng: 31 }, area: "october", address: { ar: "", en: "" }, zone: { areas: [], radiusKm: 0, governorates: ["cairo", "giza"] }, deliveryDays: [0, 1, 2, 3, 4, 5, 6], cutoff: "14:00", leadDays: 0, slots: [{ from: "09:00", to: "12:00" }],
    minOrder: egp(500), minLines: 1, credit: { offered: true, days: 30, defaultLimit: egp(50_000) }, ownFleet: true, plan: "growth", rating: { avg: 4.5, count: 10, price: 4.5, speed: 4.5, quality: 4.5, packaging: 4.5, communication: 4.5 },
    perf: { orders: 0, onTimePct: 0, fillRatePct: 0 }, certified: [], featured: false, bio: { ar: "", en: "" }, color: "#000", prefs: {}, capacity: {}, zonePricing: {},
  })) as MarketSupplier;
  const product = await db.repo.insert("marketProducts", { supplierId: sup.id, category: "dairy", key: "mayo", name: { ar: "مايونيز", en: "Mayo" }, synonyms: [], brand: "", grade: "", origin: "", colour: "", photo: null, baseUnit: mayo.baseUnit as "g", packs: [{ id: "kg", label: { ar: "كيلو", en: "kg" }, base: 1000, price: egp(100), tiers: [] }], stock: 100, minQty: 1, vatBp: 1400, certified: false, active: true, promo: null });
  const branch = { branchId: db.branchId!, branchName: "الزمالك", restaurantName: "سفرة", point: { lat: 30.06, lng: 31.22 }, rule: null };
  const me = { supplierId: sup.id, userId: "u1", name: "د. منى", role: "owner" as const };
  const driver = { ...me, role: "driver" as const };

  let order: MarketOrder;
  it("the cart becomes one order per supplier, priced and with Sufra's commission", async () => {
    const carts = splitCart([{ productId: product.id, packId: "kg", qty: 10 }], [product], [sup]);
    [order] = await placeOrders(db, { carts, branch, window: { kind: "tomorrow", from: T0, to: T0 }, payment: "credit", deliveryMode: "supplier", note: "", stockOf: () => mayo.id }, boss);
    expect(order.status).toBe("placed");
    expect(order.totals).toMatchObject({ net: egp(1000), vat: egp(140), total: egp(1140), commission: egp(35) });
    expect(order.lines[0].stockItemId).toBe(mayo.id);
    expect((await db.list("marketEvents")).some((e) => e.action === "order.place")).toBe(true);
  });

  it("the supplier confirms part of it; roles are enforced", async () => {
    await expect(supplierAct(db.repo, order, "partial", driver, { confirmed: { "1": 8 } })).rejects.toThrow(MarketError);
    await expect(supplierAct(db.repo, order, "confirm", { ...me, supplierId: "other" })).rejects.toThrow(/مش ليك/);
    order = await supplierAct(db.repo, order, "partial", me, { confirmed: { "1": 8 }, note: "الباقي بكرة" });
    expect(order.status).toBe("partially_confirmed");
    expect(order.totals.net).toBe(egp(800));
    for (const a of ["prepare", "dispatch", "deliver"] as const) order = await supplierAct(db.repo, order, a, a === "prepare" ? me : driver);
    expect(order.status).toBe("delivered");
    expect(order.lines[0].deliveredQty).toBe(8);
  });

  it("receiving: QC + GRN + supplier invoice with VAT + stock in + journal", async () => {
    const before = (await db.get("stockLevels", levelId(db.restaurantId, loc.id, mayo.id)))?.qty ?? 0;
    order = await receiveOrder(db, order, sup, { locationId: loc.id, vehicleTemp: 4, photos: [], note: "", invoiceNow: true, disputeShort: true, lines: [{ lineId: "1", deliveredQty: 8, acceptedQty: 7, stockItemId: mayo.id, temp: 4, expiresOn: "2027-01-01", look: "ok" }] }, boss);
    expect(order.status).toBe("invoiced");
    expect(order.grn).toMatchObject({ shortLines: 1 });
    expect(order.grn!.qcDocId).toBeTruthy();
    expect(order.invoice).toMatchObject({ net: egp(700), vat: egp(98), total: egp(798) });
    const purchase = (await db.list("finDocs")).find((d) => d.id === order.grn!.finDocId)!;
    expect(purchase.kind).toBe("purchase");
    expect((purchase.data as { total: number }).total).toBe(egp(798));
    const after = (await db.get("stockLevels", levelId(db.restaurantId, loc.id, mayo.id)))!.qty;
    expect(after - before).toBeCloseTo(7000, 3);
    expect(lineUnit(mayo).factor).toBeGreaterThan(0);
    // the short line opened a dispute automatically
    const [d] = await db.list("marketDisputes");
    expect(d).toMatchObject({ kind: "quality", status: "open" });
  });

  it("payment voucher + receipt number; the order is paid", async () => {
    await expect(payOrder(db, order, sup, { moneyId: acc["110101"], amount: egp(5000), method: "cash", ref: "" }, boss)).rejects.toThrow(/أكبر/);
    const no = await payOrder(db, order, sup, { moneyId: acc["110101"], amount: egp(798), method: "cash", ref: "" }, boss);
    order = (await db.get("marketOrders", order.id))!;
    expect(no).toMatch(/^RV-/);
    expect(order.status).toBe("paid");
    expect(order.payment).toMatchObject({ status: "paid", paid: egp(798) });
    expect(order.receipts[0].entryId).toBeTruthy();
  });

  it("a dispute with returned goods posts a purchase return and a credit note", async () => {
    const d = await openDispute(db, order, { kind: "quality", lines: [{ lineId: "1", qty: 2, amount: egp(200) }], note: "طعم متغير", photos: [], returnGoods: true }, boss);
    const res = await settleDispute(db, d, order, sup, boss);
    expect(res.creditNote).toMatchObject({ net: egp(200), vat: egp(28), total: egp(228) });
    expect((await db.list("finDocs")).find((x) => x.id === res.creditNote!.finDocId)?.kind).toBe("purchase-return");
  });

  it("the credit note comes off the branch budget spend, once per dispute; a supplier rejection takes an order out", async () => {
    const spendOf = async (id: string) => (await db.list("branchDocs", { where: { kind: "budget" } })).find((r) => r.code === `spend:market_order:${id}`);
    const row = await spendOf(order.id);
    expect(row?.amount).toBe(egp(1140) - egp(228));
    expect(Object.values((row?.data as { adjustments?: Record<string, number> }).adjustments ?? {})).toEqual([-egp(228)]);
    const [o2] = await placeOrders(db, { carts: splitCart([{ productId: product.id, packId: "kg", qty: 10 }], [product], [sup]), branch, window: { kind: "tomorrow", from: T0, to: T0 }, payment: "credit", deliveryMode: "supplier", note: "", stockOf: () => mayo.id }, boss);
    expect((await spendOf(o2.id))?.status).toBe("spent");
    const rej = await supplierAct(db.repo, o2, "reject", me, { note: "مش متاح" });
    expect(rej.status).toBe("rejected");
    expect((await spendOf(o2.id))?.status).toBe("reversed");
  });

  it("rating updates the supplier's averages once", async () => {
    await rateOrder(db, order, { price: 5, speed: 5, quality: 3, packaging: 5, communication: 5, note: "" }, boss);
    const s = (await db.repo.get("marketSuppliers", sup.id))!;
    expect(s.rating.count).toBe(11);
    expect(s.rating.quality).toBeLessThan(4.5);
    await expect(rateOrder(db, (await db.get("marketOrders", order.id))!, { price: 5, speed: 5, quality: 5, packaging: 5, communication: 5, note: "" }, boss)).rejects.toThrow();
  });

  it("approval chain from Branches; budgets from Branches; the supplier can't confirm before approval", async () => {
    // the Branches team's rows (branch_docs): a purchase chain and this month's budget for the branch
    const d = (kind: string, data: object) => ({ id: `${kind}-${Math.random()}`, createdAt: "", updatedAt: "", restaurantId: db.restaurantId, kind, branchId: null, code: kind, name: kind, status: "active", date: null, amount: 0, data, createdBy: null });
    const month = new Date().toISOString().slice(0, 7);
    const sourcing = readState([
      d("settings", { sourcing: { budgetHardStop: true } }),
      d("chain", { branchId: null, kind: "purchase", tiers: [{ role: "manager", above: egp(500) }, { role: "owner", above: egp(1000) }] }),
      d("budget", { branchId: branch.branchId, month, category: "*", amount: egp(100_000), spent: 0 }),
    ] as never);
    expect(approvalFor({ branchId: branch.branchId, sourcing }, egp(800))!.steps.map((s) => s.role)).toEqual(["manager"]);
    expect(approvalFor({ branchId: branch.branchId, sourcing }, egp(1500))!.steps.map((s) => s.role)).toEqual(["manager", "owner"]);
    expect(approvalFor({ branchId: branch.branchId, sourcing }, egp(400))).toBeNull();
    const carts = splitCart([{ productId: product.id, packId: "kg", qty: 15 }], [product], [sup]);
    // over the branch budget with the Branches hard stop on → refused before anything is written
    const tight = readState([d("settings", { sourcing: { budgetHardStop: true } }), d("budget", { branchId: branch.branchId, month, category: "*", amount: egp(100), spent: 0 })] as never);
    await expect(placeOrders(db, { carts, branch: { ...branch, sourcing: tight }, window: { kind: "asap", from: T0, to: T0 }, payment: "cod", deliveryMode: "sufra", note: "" }, boss)).rejects.toThrow(/ميزانية/);
    let [o] = await placeOrders(db, { carts, branch: { ...branch, sourcing }, window: { kind: "asap", from: T0, to: T0 }, payment: "cod", deliveryMode: "sufra", note: "" }, boss);
    expect(o.approval?.steps).toHaveLength(2);
    await expect(supplierAct(db.repo, o, "confirm", me)).rejects.toThrow(/موافقة/);
    await decideApproval(db, o, "manager", "approved", boss);
    o = (await db.get("marketOrders", o.id))!;
    expect(o.approval!.needed).toBe(true);
    await decideApproval(db, o, "owner", "approved", boss);
    o = (await db.get("marketOrders", o.id))!;
    expect(o.approval!.needed).toBe(false);
    o = await supplierAct(db.repo, o, "confirm", me);
    o = await supplierAct(db.repo, o, "prepare", me);
    // Sufra logistics: without a provider the order waits in "preparing"; with one, logistics takes the job
    o = await supplierAct(db.repo, o, "dispatch", me);
    expect(o.status).toBe("preparing");
    const req = marketOrderDeliveryRequest(o, sup);
    expect(req).toMatchObject({ source: "market", collect: o.totals.total, deliveryMode: "sufra", weightKg: 15 });
    // the Logistics team's entry point: createShipmentFromSource(db, { sourceType: "market_order", … }), idempotent per order
    installLogisticsBridge(db.repo);
    o = await supplierAct(db.repo, o, "dispatch", me);
    expect(o.status).toBe("dispatched");
    const ship = (await db.list("lgxDocs")).find((d) => d.id === o.deliveryRef)!;
    expect(ship.data).toMatchObject({ sourceType: "market_order", sourceId: o.id, mode: "carrier", payer: "supplier" });
    expect((ship.data as { items: unknown[] }).items).toHaveLength(1);
    expect((await createShipmentFromSource(db, shipmentInput(marketOrderDeliveryRequest(o, sup)))).id).toBe(ship.id);
    await setMarketOrderDeliveryStatus(db.repo, o.id, "delivered", o.deliveryRef);
    expect((await db.get("marketOrders", o.id))!.status).toBe("delivered");
    registerMarketDeliveryProvider(null);
  });

  it("bids: one per supplier per round, sealed; award creates the purchase orders and closes the bids", async () => {
    const rfq = (await db.insert("marketRfqs", {
      number: 1, title: "x", branchId: branch.branchId, deliverTo: { mode: "per_branch", branchIds: ["a", "b"], centralBranchId: null }, point: branch.point, area: "zamalek", restaurantName: "سفرة",
      lines: [{ id: "l1", name: "مايونيز", key: "mayo", category: "dairy", qty: 10, unit: "كيلو", notes: "", targetPrice: null, perBranch: { a: 4, b: 6 } }], neededFrom: T0, neededTo: T0, budget: null, qualityNotes: "", photos: [],
      visibility: "all", radiusKm: 0, invited: [], mode: "sealed", deadline: new Date(Date.now() + 3_600_000).toISOString(), status: "open", round: 1, weights: { price: 40, speed: 20, quality: 20, rating: 20 }, allowSplit: true, award: null, createdBy: null,
    })) as MarketRfq;
    const line = { lineId: "l1", price: egp(95), qty: 10, brand: "", grade: "", vatBp: 1400 };
    const b1 = await submitBid(db.repo, rfq, me, { lines: [line], minLines: 1, minValue: 0, deliveryHours: 12, extras: "", validUntil: T0 }, { allowPartial: true });
    const b2 = await submitBid(db.repo, rfq, me, { lines: [{ ...line, price: egp(90) }], minLines: 1, minValue: 0, deliveryHours: 12, extras: "", validUntil: T0 }, { allowPartial: true });
    expect(b2.id).toBe(b1.id);
    await expect(submitBid(db.repo, rfq, driver, { lines: [line], minLines: 1, minValue: 0, deliveryHours: 12, extras: "", validUntil: T0 }, { allowPartial: true })).rejects.toThrow();
    const orders = await awardRfq(db, rfq, [b2], [{ lineId: "l1", supplierId: sup.id, qty: 10, price: egp(90) }], { suppliers: [sup], branchNames: { a: "أ", b: "ب" }, branchPoints: {}, payment: "credit", deliveryMode: "supplier", window: { kind: "tomorrow", from: T0, to: T0 } }, boss);
    expect(orders.map((o) => [o.branchId, o.lines[0].qty])).toEqual([["a", 4], ["b", 6]]);
    expect((await db.repo.get("marketBids", b2.id))!.status).toBe("won");
    expect((await db.get("marketRfqs", rfq.id))!.status).toBe("awarded");
    await expect(withdrawBid(db.repo, (await db.repo.get("marketBids", b2.id))!, me)).rejects.toThrow();
  });

  it("Partners & Trust: suspended suppliers can't sell or bid; probation capped; pay-later within the credit limit; escrow held → released at GRN", async () => {
    const carts = splitCart([{ productId: product.id, packId: "kg", qty: 10 }], [product], [sup]);
    const input = { carts, branch, window: { kind: "tomorrow" as const, from: T0, to: T0 }, deliveryMode: "supplier" as const, note: "" };
    const released: number[] = [];
    let trust = { ...OPEN_TRUST, canTransact: false };
    registerMarketPartnerHooks({ standing: () => trust, restaurantCredit: () => ({ limit: egp(500), available: egp(500), termsDays: 7, frozen: false, managed: true }), escrowHold: async (o) => o.totals.total, escrowRelease: async (_o, short = 0) => void released.push(short) });
    try {
      await expect(placeOrders(db, { ...input, payment: "cod" }, boss)).rejects.toThrow(/موقوف/);
      const rfq = (await db.list("marketRfqs"))[0];
      await expect(submitBid(db.repo, { ...rfq, status: "open", deadline: "2999-01-01T00:00:00Z" }, me, { lines: [], minLines: 1, minValue: 0, deliveryHours: 12, extras: "", validUntil: T0 }, { allowPartial: true })).rejects.toThrow(/موقوف/);
      trust = { ...OPEN_TRUST, tier: "probation" };
      await db.repo.insert("marketSettings", { collectionBp: 150, feeVatBp: 1400, featuredWeekly: 0, defaultRfqHours: 24, commissionOverrides: {}, values: { "trust.probationMaxOrder": 500, "trust.partnersCredit": true } });
      await expect(placeOrders(db, { ...input, payment: "cod" }, boss)).rejects.toThrow(/التجربة/);
      trust = { ...OPEN_TRUST, tier: "gold" };
      await expect(placeOrders(db, { ...input, payment: "credit" }, boss)).rejects.toThrow(/حد الآجل/);
      const [o] = await placeOrders(db, { ...input, payment: "online" }, boss);
      expect(o.status).toBe("placed");
      const held = (await db.get("marketOrders", o.id))!;
      expect(held.escrow?.held).toBe(held.totals.total);
      await supplierAct(db.repo, held, "confirm", me);
      for (const a of ["prepare", "dispatch", "deliver"] as const) await supplierAct(db.repo, (await db.get("marketOrders", o.id))!, a, me);
      const conf = (await db.get("marketOrders", o.id))!;
      const ln = conf.lines[0];
      await receiveOrder(db, conf, sup, { locationId: loc.id, vehicleTemp: null, lines: [{ lineId: ln.id, deliveredQty: ln.qty, acceptedQty: ln.qty - 1, stockItemId: mayo.id, temp: 3, expiresOn: null, look: "ok" }], invoiceNow: false, disputeShort: false, note: "", photos: [] }, boss);
      expect(released).toEqual([ln.price]);
      expect((await db.get("marketOrders", o.id))!.escrow?.releasedAt).toBeTruthy();
    } finally {
      registerMarketPartnerHooks(null);
    }
  });
});
