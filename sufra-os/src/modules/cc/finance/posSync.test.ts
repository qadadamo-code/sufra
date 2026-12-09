/** الكاشير ← الحسابات: a closed shift is posted once as a sales summary whose entry balances and lands on the right accounts. */
import { afterAll, describe, expect, it } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { makeDb } from "@/data/hooks";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "@/data/seed";
import { major } from "@/lib/money";
import { addLine, loadTicket, openTicket } from "@/modules/pos/ops";
import { cashMove, closeCheck, closeShift, openShift, refundSale, takePayment } from "@/modules/pos/sale";
import { newMethod, saveMethod } from "./delivery";
import { loadDefaultChart, saveSettings } from "./ops";
import { CREDIT_SRC, DRAWER_SRC, SALE_SRC, SHIFT_DIFF_SRC, shiftSales, syncShifts } from "./posSync";
import { cairoDay } from "./journal";
import { SALES_DAY, salesOf } from "./sales";

const repo = new LocalAdapter({ name: "pos-sync-test", memory: true, sessionKey: "pos-sync-test.session" });
afterAll(() => repo.close());
const db = makeDb(repo, DEMO_RESTAURANT_ID, DEMO_BRANCH_ID, staffId("cashier1"));
const boss = { id: null, name: "م", canApprove: true };

async function sell(mode: "dine_in" | "takeaway" | "delivery", lines: [number, number][], providerId: string | null = null, fee = 0) {
  const cats = await db.list("menuCategories");
  const items = (await db.list("menuItems")).filter((i) => i.price > 0);
  const delivery = mode === "delivery" ? { address: "ش 1", area: "مدينة نصر", notes: "", lat: null, lng: null, providerId, zoneId: null } : null;
  const { check, order } = await openTicket(db, { mode, pickup: false, tableIds: [], guests: 2, customerId: null, deliveryFee: fee, delivery, pickupAt: null });
  for (const [ix, qty] of lines) {
    const t = (await loadTicket(db, check.id))!;
    await addLine(db, { orderId: order.id, checkId: check.id, items: t.items, tableId: null }, { item: items[ix], modifiers: [], qty, notes: "", seat: null, course: 1 }, cats);
  }
  return (await loadTicket(db, check.id))!.check;
}

/** «إقفال اليوم» from `fromAt` to now */
const closeDay = (fromAt: string) => db.insert("staffRequests", { branchId: DEMO_BRANCH_ID, kind: "dayclose", memberId: null, checkId: null, status: "active", amount: 0, data: { day: cairoDay(new Date().toISOString()), fromAt, toAt: new Date(Date.now() + 1000).toISOString(), auto: false }, createdBy: null } as never);
const balanced = (e: { lines: { debit: number; credit: number }[] }) => e.lines.reduce((t, l) => t + l.debit, 0) === e.lines.reduce((t, l) => t + l.credit, 0);

describe("till shifts in الحسابات", () => {
  it("posts a closed shift once, balanced, and the drawer's short on the shift owner", async () => {
    await repo.ready();
    await loadDefaultChart(db);
    await saveSettings(db, { startDate: "2026-11-01", costing: "average" });
    const t0 = new Date(Date.now() - 1000).toISOString();
    const shift = await openShift(db, "SYNC1", major(500));
    const a = await sell("dine_in", [[0, 2], [1, 1]]);
    await takePayment(db, a, { method: "card", amount: a.total, tip: major(10), tendered: null });
    const ra = await closeCheck(db, a.id, { shift, device: "SYNC1" });
    const b = await sell("takeaway", [[2, 1]]);
    await takePayment(db, b, { method: "cash", amount: b.total, tip: 0, tendered: b.total });
    await closeCheck(db, b.id, { shift, device: "SYNC1" });
    await refundSale(db, ra.receipt, [{ lineId: ra.receipt.bill.lines[0].id, qty: 1 }], "card", { shift, device: "SYNC1", approvedBy: null, reason: "test" });
    const { z } = await closeShift(db, shift, major(500) + b.total - major(5));

    // closing the shift posts only its short; the bills wait for «إقفال اليوم»
    const r1 = await syncShifts(db, boss);
    expect(r1.problems).toEqual([]);
    expect(r1.posted).toBe(1);
    const short = (await db.list("finEntries")).find((e) => e.sourceType === SHIFT_DIFF_SRC && e.sourceId === shift.id)!;
    const accounts = await db.list("finAccounts");
    // the drawer was 5 short: on the account of the cashier who opened the shift (under سلف وعهد الموظفين), not فروق خزينة
    const staff = accounts.find((x) => x.linkType === "employee" && x.linkId === `member:${shift.openedBy}`)!;
    expect(short.lines.find((l) => l.account === staff.id)?.debit).toBe(major(5));
    expect((await db.list("finEntries")).some((e) => e.sourceType === SALE_SRC)).toBe(false);

    // after the day closes: each bill (2 sales and the return) its own balanced entry, dated the work day, once
    await closeDay(t0);
    const r2 = await syncShifts(db, boss);
    expect(r2.problems).toEqual([]);
    expect(r2.posted).toBe(3);
    expect((await syncShifts(db, boss)).posted).toBe(0);
    const sales = (await db.list("finEntries")).filter((e) => e.sourceType === SALE_SRC);
    expect(sales).toHaveLength(3);
    expect(sales.every(balanced)).toBe(true);
    expect(sales.every((e) => e.meta.shiftId === shift.id)).toBe(true);
    expect((await db.list("finDocs", { where: { kind: SALES_DAY } })).length).toBe(0);
    // the card bill: its money on the card account, the cash bill on the till
    const card = sales.find((e) => e.sourceId === ra.receipt.id)!;
    const cash = sales.find((e) => e.sourceId !== ra.receipt.id && e.memo.startsWith("فاتورة"))!;
    const debitAcc = (e: typeof card) => e.lines.filter((l) => l.debit > 0).map((l) => l.account);
    expect(debitAcc(card)).not.toEqual(debitAcc(cash));
    void z;
  });

  it("posts drawer moves and customer credit sales right away, and the shift's surplus on فائض الورديات", async () => {
    const shift = await openShift(db, "SYNC3", major(100));
    await cashMove(db, shift, "out", major(30), "ثلج", null);
    await cashMove(db, shift, "in", major(50), "فكة", null);
    const cust = await db.insert("customers", { name: "شركة", phone: "0100", addresses: [], notes: "", tags: [], creditOn: true, creditLimit: null } as never);
    const c = await sell("takeaway", [[0, 1]]);
    await takePayment(db, c, { method: "customer", amount: c.total, tip: 0, tendered: null, reference: cust.id });
    const rc = await closeCheck(db, c.id, { shift, device: "SYNC3" });
    const r = await syncShifts(db, boss);
    expect(r.problems).toEqual([]);
    const entries = await db.list("finEntries");
    expect(entries.filter((e) => e.sourceType === DRAWER_SRC)).toHaveLength(2);
    const sale = entries.find((e) => e.sourceType === CREDIT_SRC && e.sourceId === rc.receipt.id)!;
    expect(sale.lines.reduce((t, l) => t + l.debit, 0)).toBe(sale.lines.reduce((t, l) => t + l.credit, 0));
    // closing the shift 10 over: the credit sale is not in the summary again, the surplus goes to فائض الورديات
    await closeShift(db, shift, major(100) - major(30) + major(50) + major(10));
    const r2 = await syncShifts(db, boss);
    expect(r2.problems).toEqual([]);
    const accounts = await db.list("finAccounts");
    const surplus = accounts.find((x) => x.name.ar === "فائض الورديات")!;
    const over = (await db.list("finEntries")).find((e) => e.sourceType === SHIFT_DIFF_SRC && e.sourceId === shift.id)!;
    expect(over.lines.find((l) => l.account === surplus.id)?.credit).toBe(major(10));
    expect((await db.list("finDocs", { where: { kind: SALES_DAY } })).some((d) => salesOf(d).shiftId === shift.id)).toBe(false);
  });

  it("splits the delivery fee by the provider chosen at the till", async () => {
    await saveMethod(db, { ...newMethod("own"), name: "طيارين المطعم", beneficiary: "driver", sharePct: 40 });
    await saveMethod(db, { ...newMethod("ext"), name: "مرسول", type: "external", company: "مرسول", beneficiary: "company", sharePct: 100 });
    const t0 = new Date(Date.now() - 1000).toISOString();
    const shift = await openShift(db, "SYNC2", major(0));
    let cash = 0;
    for (const [prov, fee] of [["own", major(20)], ["ext", major(30)], [null, major(10)]] as const) {
      const c = await sell("delivery", [[0, 1]], prov, fee);
      await takePayment(db, c, { method: "cash", amount: c.total, tip: 0, tendered: c.total });
      await closeCheck(db, c.id, { shift, device: "SYNC2" });
      cash += c.total;
    }
    await closeShift(db, shift, cash);
    await closeDay(t0);
    const r = await syncShifts(db, boss);
    expect(r.problems).toEqual([]);
    const entries = (await db.list("finEntries")).filter((e) => e.sourceType === SALE_SRC && e.meta.shiftId === shift.id);
    expect(entries).toHaveLength(3);
    expect(entries.every(balanced)).toBe(true);
    const accounts = await db.list("finAccounts");
    const credit = (pred: (n: string) => boolean) => entries.flatMap((e) => e.lines).filter((l) => pred(accounts.find((a) => a.id === l.account)?.name.ar ?? "")).reduce((t, l) => t + l.credit, 0);
    expect(credit((n) => n.includes("مرسول"))).toBe(major(30));
    // no driver known at the till: his 40% waits on the method's payable account
    expect(credit((n) => n.includes("طيارين المطعم"))).toBe(major(8));
  });

  it("works the summary out of the receipts", () => {
    const bill = { mode: "takeaway" as const, lines: [], gross: 1000, discount: 100, net: 900, service: 0, vat: 126, deliveryFee: 0, deliveryVat: 0, total: 1026, payable: 1026, rounding: 0 };
    const r = (kind: "SC" | "RC", method: "cash" | "card") => ({ kind, bill, payments: [{ method, amount: 1026, tip: 0 }] }) as never;
    const v = shiftSales({ id: "s", device: "P1", zNumber: 3, difference: -50 }, [r("SC", "cash"), r("SC", "card"), r("RC", "card")], (m) => m);
    expect(v.channels["sales.takeaway"]).toBe(2000);
    expect(v.discounts).toBe(200);
    expect(v.returns).toBe(900);
    expect(v.vatAmount).toBe(126);
    expect(v.payments).toEqual([{ accountId: "cash", amount: 976 }, { accountId: "card", amount: 0 }]);
  });
});

