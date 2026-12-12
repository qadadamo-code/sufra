import { describe, expect, it } from "vitest";
import { withTill, type ZReportU } from "./sale";
import { major } from "@/lib/money";

describe("Z: cash rounding and foreign currency in the drawer", () => {
  const z = { shiftId: "s1", device: "POS1", openedAt: "2026-01-01T08:00:00Z", closedAt: "2026-01-01T20:00:00Z", cash: { opening: 0, sales: major(900.45), refunds: 0, moveIn: 0, moveOut: 0, expected: major(900.45), counted: major(400.5), difference: 0 } } as unknown as ZReportU;
  const rc = (payments: object[], kind: "SC" | "RF" = "SC") => ({ kind, shiftId: "s1", device: "POS1", issuedAt: "2026-01-01T10:00:00Z", payments }) as never;

  it("adds the rounding line and takes the foreign-currency EGP out of expected cash", () => {
    const r = withTill(z, [
      rc([{ method: "cash", amount: major(450.2), tip: 0, rounding: major(0.3) }]),
      // $10 at 50 = 500 EGP for a 450.25 bill: drawer holds $10 and gave 49.75 EGP change
      rc([{ method: "cash", amount: major(450.25), tip: 0, currency: "USD", fxAmount: 10, fxRate: 50, tendered: major(500) }]),
    ]);
    expect(r.till?.cashRounding).toBe(major(0.3));
    expect(r.till?.byCurrency.USD).toEqual({ amount: 10, egp: major(500), count: 1 });
    // 900.45 + 0.30 − 500 = 400.75 EGP in the drawer
    expect(r.cash.expected).toBe(major(400.75));
    expect(r.cash.difference).toBe(major(400.5) - major(400.75));
  });
  it("leaves the report alone when there is nothing to add, and ignores other shifts", () => {
    expect(withTill(z, [rc([{ method: "card", amount: major(10), tip: 0 }])])).toBe(z);
    const other = { ...(rc([{ method: "cash", amount: 1, tip: 0, rounding: major(1) }]) as object), shiftId: "s2" } as never;
    expect(withTill(z, [other])).toBe(z);
  });
});

import { afterAll } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { makeDb } from "@/data/hooks";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "@/data/seed";
import { addLine, loadTicket, openTicket } from "./ops";
import { closeCheck, closeShift, openShift, takePayment } from "./sale";
import { cashRound, fxTender } from "./tillRules";

const repo = new LocalAdapter({ name: "pos-till-test", memory: true, sessionKey: "pos-till-test.session" });
afterAll(() => repo.close());
const db = makeDb(repo, DEMO_RESTAURANT_ID, DEMO_BRANCH_ID, staffId("cashier1"));

describe("till flow: rounding + foreign currency end to end", () => {
  it("stores them on the payment, the receipt and the Z", async () => {
    await repo.ready();
    const shift = await openShift(db, "TILL1", major(100));
    const sale = async () => {
      const [cats, items] = await Promise.all([db.list("menuCategories"), db.list("menuItems")]);
      const { check, order } = await openTicket(db, { mode: "takeaway", pickup: false, tableIds: [], guests: 1, customerId: null, deliveryFee: 0, delivery: null, pickupAt: null });
      const t = (await loadTicket(db, check.id))!;
      await addLine(db, { orderId: order.id, checkId: check.id, items: t.items, tableId: null }, { item: items.find((i) => i.price > 0)!, modifiers: [], qty: 1, notes: "", seat: null, course: 1 }, cats);
      return (await db.get("checks", check.id))!;
    };
    // 1) cash, rounded up to the next 5 EGP
    const c1 = await sale();
    const r1 = cashRound(c1.total, 5, "up");
    const p1 = await takePayment(db, c1, { method: "cash", amount: c1.total, tip: 0, tendered: r1.pay, rounding: r1.rounding });
    expect(p1.change).toBe(0);
    const out1 = await closeCheck(db, c1.id, { shift, device: "TILL1" });
    expect(out1.receipt.payments[0].rounding ?? 0).toBe(r1.rounding);
    // 2) paid in USD, change in EGP
    const c2 = await sale();
    const fx = fxTender(c2.total, 100, { code: "USD", name: "Dollar", rate: 50 });
    const p2 = await takePayment(db, c2, { method: "cash", amount: fx.applied, tip: 0, tendered: fx.egp, currency: "USD", fxAmount: 100, fxRate: 50 });
    expect(p2.change).toBe(fx.change);
    expect(p2.currency).toBe("USD");
    await closeCheck(db, c2.id, { shift, device: "TILL1" });
    const { zu } = (await closeShift(db, shift, major(0))) as unknown as { zu: ZReportU };
    const z = zu ?? ((await db.get("shifts", shift.id))!.zReport as unknown as ZReportU);
    expect(z.till?.cashRounding).toBe(r1.rounding);
    expect(z.till?.byCurrency.USD.amount).toBe(100);
    expect(z.cash.expected).toBe(major(100) + c1.total + r1.rounding + c2.total - fx.egp);
  });
});
