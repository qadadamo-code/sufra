/**
 * Prices, order totals with VAT per line, Sufra's commission (the website's supplier plans: monthly subscription +
 * commission per DELIVERED sale), the collection fee and the supplier's payout. Pure; money in Units.
 */
import type { MarketOrder, MarketOrderLine, MarketPack, MarketPriceList, MarketProduct, MarketSettings, MarketPlanId } from "@/data/marketTypes";
import { commissionFor, PAYMENT_COLLECTION_PCT, SUPPLIER_FEE_VAT, SUPPLIER_PLANS } from "@/modules/inventory/marketplace/plans";
import type { Units } from "@/lib/money";

/** Units ↔ website piastres (1 piastre = 1000 units) */
export const unitsToPiastres = (u: Units) => Math.round(u / 1000);
export const piastresToUnits = (p: number) => p * 1000;
export const egp = (pounds: number): Units => Math.round(pounds * 100_000);

/** the pack price for this quantity: the best tier reached, the restaurant's price list, the supplier's zone pricing (bp off; negative = surcharge), then any promo */
export function packPrice(product: Pick<MarketProduct, "id" | "promo">, pack: MarketPack, qty: number, list?: Pick<MarketPriceList, "discountBp" | "overrides" | "active"> | null, today?: string, zoneBp = 0): Units {
  const override = list?.active ? list.overrides.find((o) => o.productId === product.id && o.packId === pack.id) : undefined;
  let price = override?.price ?? pack.price;
  for (const t of [...pack.tiers].sort((a, b) => a.minQty - b.minQty)) if (qty >= t.minQty && t.price < price) price = t.price;
  if (!override && list?.active && list.discountBp) price = Math.round((price * (10_000 - list.discountBp)) / 10_000);
  if (!override && zoneBp) price = Math.round((price * (10_000 - zoneBp)) / 10_000);
  if (product.promo && (!today || product.promo.until >= today)) price = Math.round((price * (100 - product.promo.pct)) / 100);
  return price;
}
/** price per base unit × 1000 (per kg / L / 1000 pc) for comparing pack sizes */
export const perKilo = (price: Units, base: number) => (base > 0 ? Math.round((price * 1000) / base) : price);

export interface LineTotals {
  net: Units;
  vat: Units;
  total: Units;
}
/** one line: qty × price, VAT on top at the line's rate (fresh produce 0, processed 14%) */
export function lineTotals(l: Pick<MarketOrderLine, "qty" | "price" | "vatBp">, qty = l.qty): LineTotals {
  const net = Math.round(qty * l.price);
  const vat = Math.round((net * l.vatBp) / 10_000);
  return { net, vat, total: net + vat };
}
export function sumTotals(ts: LineTotals[]): LineTotals {
  return ts.reduce((a, t) => ({ net: a.net + t.net, vat: a.vat + t.vat, total: a.total + t.total }), { net: 0, vat: 0, total: 0 });
}
/** order totals on the ordered (or confirmed) quantities */
export const orderTotals = (lines: MarketOrderLine[]) => sumTotals(lines.map((l) => lineTotals(l, l.confirmedQty ?? l.qty)));
/** invoice totals: only what the restaurant accepted at receiving (QC) */
export const invoiceTotals = (lines: MarketOrderLine[]) => sumTotals(lines.map((l) => lineTotals(l, l.acceptedQty ?? l.deliveredQty ?? l.confirmedQty ?? l.qty)));
/** VAT breakdown by rate, for the invoice footer */
export function vatByRate(lines: MarketOrderLine[], qtyOf: (l: MarketOrderLine) => number = (l) => l.acceptedQty ?? l.qty) {
  const m = new Map<number, LineTotals>();
  for (const l of lines) {
    const t = lineTotals(l, qtyOf(l));
    const cur = m.get(l.vatBp) ?? { net: 0, vat: 0, total: 0 };
    m.set(l.vatBp, { net: cur.net + t.net, vat: cur.vat + t.vat, total: cur.total + t.total });
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([bp, t]) => ({ bp, ...t }));
}

export const planOfId = (id: MarketPlanId) => SUPPLIER_PLANS.find((p) => p.id === id)!;

/**
 * Sufra's commission on a delivered order (net before VAT): the plan's %, its minimum and cap (sufra-web billing.ts), or a
 * per-supplier override in bp. Cancelled, rejected and returned value is never charged.
 */
export function commission(plan: MarketPlanId, deliveredNet: Units, overrideBp?: number | null): Units {
  if (deliveredNet <= 0) return 0;
  if (overrideBp != null) return Math.round((deliveredNet * overrideBp) / 10_000);
  return piastresToUnits(commissionFor(plan, unitsToPiastres(deliveredNet)));
}

export interface Payout {
  /** delivered value incl. VAT (what the restaurant owes for this order) */
  gross: Units;
  commission: Units;
  /** collection fee when Sufra collected the money (online) */
  collection: Units;
  /** VAT on Sufra's fees */
  feesVat: Units;
  /** paid to the supplier by Sufra (online) — or, when the supplier collected itself, negative = it owes Sufra */
  net: Units;
  collectedBySufra: boolean;
}
export function payoutFor(order: Pick<MarketOrder, "lines" | "payment" | "status">, plan: MarketPlanId, settings?: Pick<MarketSettings, "collectionBp" | "feeVatBp" | "commissionOverrides"> | null, supplierId?: string): Payout {
  const delivered = ["received", "invoiced", "paid", "closed"].includes(order.status);
  const t = delivered ? invoiceTotals(order.lines) : { net: 0, vat: 0, total: 0 };
  const c = commission(plan, t.net, supplierId ? settings?.commissionOverrides?.[supplierId] ?? null : null);
  const sufra = order.payment.terms === "online";
  const collection = sufra ? Math.round((t.total * (settings?.collectionBp ?? PAYMENT_COLLECTION_PCT * 100)) / 10_000) : 0;
  const feesVat = Math.round(((c + collection) * (settings?.feeVatBp ?? SUPPLIER_FEE_VAT * 10_000)) / 10_000);
  const fees = c + collection + feesVat;
  return { gross: t.total, commission: c, collection, feesVat, net: sufra ? t.total - fees : -fees, collectedBySufra: sufra };
}

/** a month's statement for a supplier: subscription + every delivered order's fees */
export function monthlyStatement(orders: Pick<MarketOrder, "lines" | "payment" | "status">[], plan: MarketPlanId, settings?: Pick<MarketSettings, "collectionBp" | "feeVatBp" | "commissionOverrides"> | null, supplierId?: string) {
  const p = planOfId(plan);
  const rows = orders.map((o) => payoutFor(o, plan, settings, supplierId));
  const subscription = piastresToUnits(p.monthly);
  const subVat = Math.round((subscription * (settings?.feeVatBp ?? 1400)) / 10_000);
  const sum = (k: keyof Payout) => rows.reduce((a, r) => a + (r[k] as number), 0);
  const sales = sum("gross");
  const fees = sum("commission") + sum("collection") + sum("feesVat") + subscription + subVat;
  const collected = rows.filter((r) => r.collectedBySufra).reduce((a, r) => a + r.gross, 0);
  return { sales, commission: sum("commission"), collection: sum("collection"), feesVat: sum("feesVat") + subVat, subscription, fees, collected, /** Sufra pays the supplier (positive) or bills it (negative) */ balance: collected - fees };
}
