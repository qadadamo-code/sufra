import { describe, expect, it } from "vitest";
import { settlementLines, settlementProblem, settlementTotal } from "./sales";
import { deliveryRecon } from "./analysis";
import type { FinDoc } from "@/data/financeTypes";

const base = { fromId: "tal", toId: "bank", date: "2026-12-08", received: 0, commission: 0, commissionVat: 0, feeId: "fee", ref: "", note: "", branchId: null };
describe("طلبات: دفعة تحت الحساب وإقفال الشهر", () => {
  it("a month close posts commission, its tax, other deductions and the last payment against Talabat", () => {
    const v = { ...base, mode: "close" as const, periodFrom: "2026-11-01", periodTo: "2026-11-30", received: 300, commission: 100, commissionVat: 14, other: 50, otherId: "oth" };
    expect(settlementProblem(v)).toBe("");
    expect(settlementTotal(v)).toBe(464);
    const l = settlementLines(v, "vat");
    expect(l.reduce((a, x) => a + x.debit, 0)).toBe(464);
    expect(l.find((x) => x.account === "oth")?.debit).toBe(50);
    expect(l.find((x) => x.account === "tal")?.credit).toBe(464);
    expect(settlementProblem({ ...v, otherId: undefined })).not.toBe("");
  });
  it("payments and the close add up per month", () => {
    const doc = (data: object, id: string) => ({ id, kind: "settlement", status: "posted", date: "2026-11-20", data }) as unknown as FinDoc;
    const docs = [
      doc({ ...base, mode: "payment", received: 500, periodFrom: "2026-11-01", periodTo: "2026-11-30" }, "a"),
      doc({ ...base, mode: "close", received: 300, commission: 150, commissionVat: 21, other: 29, otherId: "o", statementSales: 1000, periodFrom: "2026-11-01", periodTo: "2026-11-30" }, "b"),
    ];
    const entries = [{ date: "2026-11-10", status: "posted", lines: [{ account: "tal", debit: 1000, credit: 0 }], sourceType: "sales_day", reverses: null, reversedBy: null }] as never;
    const [m] = deliveryRecon("tal", entries, docs);
    expect(m).toMatchObject({ month: "2026-11", sales: 1000, settled: 1000, open: 0, payments: 1, closedByStatement: true, statementSales: 1000, other: 29 });
  });
});
