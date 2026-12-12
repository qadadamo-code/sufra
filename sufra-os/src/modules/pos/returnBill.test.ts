import { describe, expect, it } from "vitest";
import { fromAmount } from "@/lib/money";
import type { ReceiptBill, Settings } from "@/data/types";
import { returnBill } from "./sale";

const tax = { vatRegistered: true, vatRate: 1400, vatCode: { type: "T1", subType: "V009" }, serviceRate: 1200, serviceModes: ["dine_in"], vatOnService: true, serviceCode: { type: "T9", subType: "SC01" }, priceMode: "inclusive", vatOnDelivery: true, taxDecimals: 2 };
const line = (id: string, p: number) => ({ id, itemId: null, name: { ar: id, en: id }, modifiers: [], notes: "", qty: 1, unitPrice: p, category: "food", vatExempt: false, gross: p, discountTotal: 0, net: p, service: 0, vat: 0, total: p });
// Saqr 2026-12-11: فاتورة توصيل 355 + 35 من غير ضريبة؛ المرتجع كان بيطلع 394.90
const sale: ReceiptBill = { mode: "delivery", lines: [line("a", 18500), line("b", 17000)], gross: 35500, discount: 0, net: 35500, service: 0, vat: 0, deliveryFee: 3500, deliveryVat: 0, total: 39000, payable: 39000, rounding: 0 };

describe("returnBill", () => {
  it("full return mirrors the sale (no VAT added on delivery)", () => {
    const b = returnBill(sale, { tax } as unknown as Settings, [{ lineId: "a", qty: 1 }, { lineId: "b", qty: 1 }]);
    expect(fromAmount(b.payable)).toBe(39000);
  });
  it("partial return can include the delivery fee", () => {
    const b = returnBill(sale, { tax } as unknown as Settings, [{ lineId: "a", qty: 1 }], { delivery: true });
    expect(fromAmount(b.payable)).toBe(22000);
    expect(fromAmount(returnBill(sale, { tax } as unknown as Settings, [{ lineId: "a", qty: 1 }]).payable)).toBe(18500);
  });
});
