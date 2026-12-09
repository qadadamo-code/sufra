import { describe, expect, it } from "vitest";
import { driverFeesOf, withDriverFees, type ZReportU } from "./sale";

const m = (id: string, beneficiary: string, sharePct: number) => ({ id, name: id, type: "own", company: "", collection: "daily", feeBasis: "area", fixedFee: 0, monthlyFee: 0, beneficiary, employeeIds: [], sharePct, active: true }) as never;

describe("رسوم التوصيل لصالح المندوب (Saqr 2026-12-02)", () => {
  const methods = [m("rest", "restaurant", 0), m("drv", "driver", 100)];
  const rc = (checkId: string, cash: number) => ({ kind: "SC" as const, checkId, payments: [{ method: "cash" as const, amount: cash as never, tip: 0 as never }] });
  const od = (checkId: string, providerId: string, fee: number) => ({ checkId, mode: "delivery" as const, deliveryFee: fee as never, delivery: { address: "", area: "", notes: "", lat: null, lng: null, providerId } });

  it("counts only the driver's share, paid from the drawer even when the bill was not paid in cash", () => {
    expect(driverFeesOf([rc("a", 10000), rc("b", 10000), rc("c", 0)], [od("a", "rest", 2500), od("b", "drv", 2500), od("c", "drv", 2500)], methods)).toBe(2500 + 2500);
  });
  it("follows the provider's collection: daily yes, monthly and outside no (9:25)", () => {
    const ext = (id: string, collection: string) => ({ ...(m(id, "company", 100) as object), type: "external", collection }) as never;
    const ms = [ext("d", "daily"), ext("mo", "monthly"), ext("out", "outside")];
    expect(driverFeesOf([rc("a", 0), rc("b", 10000), rc("c", 10000)], [od("a", "d", 2000), od("b", "mo", 2000), od("c", "out", 2000)], ms)).toBe(2000);
  });
  it("takes them out of sales and expected cash", () => {
    const z = { sales: { count: 1, net: 0, service: 0, vat: 0, delivery: 2500, discount: 0, total: 12500 }, cash: { opening: 0, sales: 12500, refunds: 0, moveIn: 0, moveOut: 0, expected: 12500, counted: 10000, difference: -2500 } } as unknown as ZReportU;
    const r = withDriverFees(z, 2500 as never);
    expect([r.sales.total, r.sales.delivery, r.cash.expected, r.cash.difference, r.driverFees]).toEqual([10000, 0, 10000, 0, 2500]);
  });
});
