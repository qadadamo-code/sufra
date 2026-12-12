/** The market cart: one cart, split per supplier at checkout, each supplier's minimums and the credit limit checked. Pure. */
import type { MarketOrder, MarketPriceList, MarketProduct, MarketSupplier, PaymentTerms } from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import { packPrice, lineTotals, sumTotals, type LineTotals } from "./pricing";

export interface CartLine {
  productId: string;
  packId: string;
  qty: number;
}
export interface SupplierCart {
  supplier: MarketSupplier;
  lines: { line: CartLine; product: MarketProduct; price: Units; totals: LineTotals }[];
  totals: LineTotals;
  /** reasons checkout is blocked for this supplier */
  problems: string[];
  /** what is missing to reach the minimum order value */
  shortBy: Units;
}

export function splitCart(cart: CartLine[], products: MarketProduct[], suppliers: MarketSupplier[], lists: MarketPriceList[] = [], today?: string, area?: string): SupplierCart[] {
  const pById = new Map(products.map((p) => [p.id, p]));
  const groups = new Map<string, SupplierCart>();
  for (const line of cart) {
    const p = pById.get(line.productId);
    if (!p || line.qty <= 0) continue;
    const s = suppliers.find((x) => x.id === p.supplierId);
    if (!s) continue;
    const pack = p.packs.find((x) => x.id === line.packId) ?? p.packs[0];
    const list = lists.find((l) => l.supplierId === s.id && l.active) ?? null;
    const price = packPrice(p, pack, line.qty, list, today, area ? s.zonePricing?.[area] ?? 0 : 0);
    const g = groups.get(s.id) ?? { supplier: s, lines: [], totals: { net: 0, vat: 0, total: 0 }, problems: [], shortBy: 0 };
    g.lines.push({ line, product: p, price, totals: lineTotals({ qty: line.qty, price, vatBp: p.vatBp }) });
    groups.set(s.id, g);
  }
  for (const g of groups.values()) {
    g.totals = sumTotals(g.lines.map((l) => l.totals));
    g.shortBy = Math.max(0, g.supplier.minOrder - g.totals.net);
    if (g.shortBy > 0) g.problems.push("min_order");
    if (g.lines.length < (g.supplier.minLines || 1)) g.problems.push("min_lines");
    for (const l of g.lines) {
      if (l.line.qty < (l.product.minQty || 1)) g.problems.push(`min_qty:${l.product.id}`);
      if (l.line.qty > l.product.stock) g.problems.push(`stock:${l.product.id}`);
    }
  }
  return [...groups.values()].sort((a, b) => b.totals.total - a.totals.total);
}

/** what this restaurant owes the supplier on credit now (orders not paid, not cancelled) */
export function openCredit(orders: Pick<MarketOrder, "supplierId" | "payment" | "status" | "totals">[], supplierId: string): Units {
  return orders
    .filter((o) => o.supplierId === supplierId && o.payment.terms === "credit" && o.payment.status !== "paid" && !["cancelled", "rejected"].includes(o.status))
    .reduce((a, o) => a + o.totals.total - o.payment.paid, 0);
}
/** may this order go on credit? the supplier offers credit, and open balance + this order stay within the limit */
export function creditCheck(s: Pick<MarketSupplier, "credit">, list: Pick<MarketPriceList, "creditLimit"> | null | undefined, open: Units, total: Units): { ok: boolean; limit: Units; available: Units } {
  const limit = list?.creditLimit ?? s.credit.defaultLimit;
  const available = Math.max(0, limit - open);
  return { ok: s.credit.offered && total <= available, limit, available };
}
export const PAYMENT_LABEL: Record<PaymentTerms, { ar: string; en: string }> = {
  cod: { ar: "كاش عند الاستلام", en: "Cash on delivery" },
  credit: { ar: "آجل", en: "On credit" },
  online: { ar: "أونلاين (سُفرة)", en: "Online (Sufra)" },
};
