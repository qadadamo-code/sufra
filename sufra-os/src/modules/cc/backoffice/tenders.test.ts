import { describe, expect, it } from "vitest";
import type { SaleDoc } from "@/data/backOfficeTypes";
import { ACC, EGYPT_RESTAURANT_COA, validateChart } from "./chart";
import { isBalanced, postSale, PostingError, tenderLines, tendersFromPos, uniqueTenders } from "./finance";

// bill: 100 − 10 discount + 10.80 service + 14.11 VAT = 114.91 EGP
const sale = (payments: SaleDoc["payments"]): SaleDoc => ({ id: "s1", orgId: "o", branchId: "b1", date: "2026-12-01", net: 10000, discount: 1000, service: 1080, vat: 1411, payments, cogs: 0, channel: "dine_in" });
const line = (j: ReturnType<typeof postSale>, a: string) => j.lines.find((l) => l.account === a) ?? { debit: 0, credit: 0 };

describe("cash rounding and foreign cash in the sales journal", () => {
  it("1105 is in the chart", () => {
    expect(EGYPT_RESTAURANT_COA.find((a) => a.code === ACC.fxCash)?.postable).toBe(true);
    expect(validateChart(EGYPT_RESTAURANT_COA)).toEqual([]);
  });

  it("rounding up: the drawer holds amount + rounding, 4203 is a gain", () => {
    const j = postSale(sale([{ id: "p1", method: "cash", amount: 11491, rounding: 9 }]));
    expect(isBalanced(j.lines)).toBe(true);
    expect(line(j, ACC.cashDrawers).debit).toBe(11500);
    expect(line(j, ACC.rounding)).toMatchObject({ debit: 0, credit: 9 });
  });

  it("rounding down: 4203 is a loss", () => {
    const j = postSale(sale([{ id: "p1", method: "cash", amount: 11491, rounding: -41 }]));
    expect(isBalanced(j.lines)).toBe(true);
    expect(line(j, ACC.cashDrawers).debit).toBe(11450);
    expect(line(j, ACC.rounding)).toMatchObject({ debit: 41, credit: 0 });
  });

  it("rounding only moves cash: a card tender ignores it", () => {
    const j = postSale(sale([{ id: "p1", method: "card", amount: 11491, rounding: 9 }]));
    expect(line(j, ACC.cardClearing).debit).toBe(11491);
    expect(line(j, ACC.rounding)).toMatchObject({ debit: 0, credit: 0 });
  });

  it("foreign cash: 1105 at the recorded EGP value, the EGP change leaves the drawer", () => {
    // the guest hands 5 USD at 50.25 = 251.25 EGP for a 114.91 bill; 136.34 EGP change from the drawer
    const j = postSale(sale([{ id: "p1", method: "cash", amount: 11491, currency: "USD", fxAmount: 5, fxRate: 50.25, tendered: 25125 }]));
    expect(isBalanced(j.lines)).toBe(true);
    expect(line(j, ACC.fxCash).debit).toBe(25125);
    expect(line(j, ACC.cashDrawers)).toMatchObject({ debit: 0, credit: 25125 - 11491 });
    expect(j.lines.find((l) => l.account === ACC.fxCash)?.memo).toContain("USD 5");
  });

  it("foreign cash without a recorded EGP value uses amount × rate cut to piastres", () => {
    const [fx] = tenderLines({ method: "cash", amount: 5000, currency: "EUR", fxAmount: 1.1, fxRate: 54.3 });
    expect(fx).toMatchObject({ account: ACC.fxCash, debit: 5973 });
  });

  it("split: foreign cash + EGP cash with rounding + card, balanced", () => {
    const j = postSale(sale([
      { id: "p1", method: "cash", amount: 5000, currency: "USD", fxAmount: 1, fxRate: 50.25, tendered: 5025 },
      { id: "p2", method: "cash", amount: 3000, rounding: 0 },
      { id: "p3", method: "cash", amount: 1491, rounding: 9 },
      { id: "p4", method: "card", amount: 2000 },
    ]));
    expect(isBalanced(j.lines)).toBe(true);
    expect(line(j, ACC.fxCash).debit).toBe(5025);
    // drawer: 3000 + 1500 in, 25 change out
    expect(line(j, ACC.cashDrawers).debit).toBe(3000 + 1500 - 25);
    expect(line(j, ACC.rounding).credit).toBe(9);
  });

  it("idempotent per payment id: the same payment fed twice posts once, and the journal is the same", () => {
    const p = { id: "p1", method: "cash" as const, amount: 11491, rounding: 9 };
    const once = postSale(sale([p]));
    const twice = postSale(sale([p, { ...p }]));
    expect(twice).toEqual(once);
    expect(twice.id).toBe("je-sale-s1");
    expect(uniqueTenders([p, p, { method: "card", amount: 1 }, { method: "card", amount: 1 }])).toHaveLength(3);
  });

  it("refuses foreign cash worth less than what it settles, or with no value", () => {
    expect(() => postSale(sale([{ id: "p1", method: "cash", amount: 11491, currency: "USD", fxAmount: 1, fxRate: 50, tendered: 5000 }]))).toThrow(PostingError);
    expect(() => tenderLines({ method: "cash", amount: 100, currency: "USD", fxAmount: 1, fxRate: 0 })).toThrow(PostingError);
  });

  it("reads POS payments (Units, 1/1000 piastre) as tenders", () => {
    const t = tendersFromPos([
      { id: "a", method: "cash", amount: 11_491_000, rounding: 9_000, status: "captured" },
      { id: "b", method: "cash", amount: 5_000_000, currency: "USD", fxAmount: 1, fxRate: 50.25, tendered: 5_025_000 },
      { id: "c", method: "online", amount: 2_000_000 },
      { id: "d", method: "cash", amount: 1_000_000, status: "void" },
    ]);
    expect(t).toEqual([
      { id: "a", method: "cash", amount: 11491, rounding: 9 },
      { id: "b", method: "cash", amount: 5000, currency: "USD", fxAmount: 1, fxRate: 50.25, tendered: 5025 },
      { id: "c", method: "card", amount: 2000 },
    ]);
  });
});
