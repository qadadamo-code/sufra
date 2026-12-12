/**
 * The smart layer of السوق. Pure.
 *   market price index   median price per kg / L / piece for every product key, across live offers and recent orders
 *   price anomalies      an offer (or a bid) far above the index, or above what this restaurant paid last time
 *   reorder list         from stock on hand, par levels and the last days' usage (forecast) → what to buy, by product key
 *   price trend          index now vs 30 days ago from orders
 */
import type { MarketOrder, MarketProduct } from "@/data/marketTypes";
import type { StockItem } from "@/data/inventoryTypes";
import { perKilo } from "./pricing";

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export interface IndexRow {
  key: string;
  /** Units per 1000 base units (per kg / L / 1000 pc) */
  median: number;
  low: number;
  high: number;
  offers: number;
  /** % change vs the orders of 30+ days ago (null = no history) */
  trendPct: number | null;
}

/** the market price index per product key */
export function priceIndex(products: MarketProduct[], orders: Pick<MarketOrder, "lines" | "createdAt" | "status">[] = [], now = new Date()): Map<string, IndexRow> {
  const live = new Map<string, number[]>();
  for (const p of products) if (p.active && p.packs[0]) live.set(p.key, [...(live.get(p.key) ?? []), perKilo(p.packs[0].price, p.packs[0].base)]);
  const old = new Map<string, number[]>();
  const cutoff = now.getTime() - 30 * 86_400_000;
  for (const o of orders) {
    if (o.status === "cancelled" || o.status === "rejected" || Date.parse(o.createdAt) > cutoff) continue;
    for (const l of o.lines) if (l.key) old.set(l.key, [...(old.get(l.key) ?? []), perKilo(l.price, l.base)]);
  }
  const out = new Map<string, IndexRow>();
  for (const [key, xs] of live) {
    const med = median(xs);
    const past = median(old.get(key) ?? []);
    out.set(key, { key, median: med, low: Math.min(...xs), high: Math.max(...xs), offers: xs.length, trendPct: past ? Math.round(((med - past) / past) * 1000) / 10 : null });
  }
  return out;
}

export interface Anomaly {
  key: string;
  kind: "above_index" | "above_last_paid" | "below_index";
  pct: number;
}
/** is this per-kilo price unusual? above the index by `pct`, far below it (suspicious), or above the last price paid */
export function priceAnomaly(key: string, priceKilo: number, index: Map<string, IndexRow>, pct = 15, lastPaidKilo?: number | null): Anomaly | null {
  const row = index.get(key);
  if (lastPaidKilo && priceKilo > lastPaidKilo * (1 + pct / 100)) return { key, kind: "above_last_paid", pct: Math.round(((priceKilo - lastPaidKilo) / lastPaidKilo) * 100) };
  if (!row || !row.median || row.offers < 2) return null;
  const d = (priceKilo - row.median) / row.median;
  if (d > pct / 100) return { key, kind: "above_index", pct: Math.round(d * 100) };
  if (d < -0.4) return { key, kind: "below_index", pct: Math.round(d * 100) };
  return null;
}

/** the last price per kilo this restaurant paid for a key (most recent received order) */
export function lastPaid(orders: Pick<MarketOrder, "lines" | "createdAt" | "status">[], key: string): number | null {
  const done = orders.filter((o) => ["received", "invoiced", "paid", "closed"].includes(o.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const o of done) {
    const l = o.lines.find((x) => x.key === key);
    if (l) return perKilo(l.price, l.base);
  }
  return null;
}

export interface ReorderNeed {
  itemId: string;
  key: string;
  name: string;
  onHand: number;
  par: number;
  /** base units/day over the window */
  dailyUse: number;
  /** base units to buy */
  need: number;
  reason: "out" | "below_min" | "forecast";
}
/**
 * Auto reorder list: fill to par + the forecast use until the next delivery (lead days + cover days), less what is on hand.
 * Items without a market key are left out (nothing to buy them from).
 */
export function reorderList(items: StockItem[], onHand: (itemId: string) => number, usage: (itemId: string) => number, opts: { branchId: string | null; usageDays?: number; leadDays?: number; coverDays?: number }): ReorderNeed[] {
  const days = opts.usageDays ?? 7;
  const out: ReorderNeed[] = [];
  for (const it of items) {
    if (!it.active || !it.marketKey) continue;
    const lv = (opts.branchId && it.branchLevels?.[opts.branchId]) || it.levels;
    const q = onHand(it.id);
    const daily = usage(it.id) / days;
    const forecast = daily * ((opts.leadDays ?? 1) + (opts.coverDays ?? 2));
    const target = Math.max(lv.par, lv.min) + forecast;
    const need = target - q;
    if (need <= 0 || (lv.min <= 0 && lv.par <= 0 && daily <= 0)) continue;
    const reason = q <= 0 ? "out" : q <= lv.min ? "below_min" : "forecast";
    if (reason === "forecast" && q > lv.min + forecast) continue;
    out.push({ itemId: it.id, key: it.marketKey, name: it.name.ar, onHand: q, par: lv.par, dailyUse: Math.round(daily * 10) / 10, need: Math.round(Math.min(need, lv.max > 0 ? Math.max(0, lv.max - q) || need : need)), reason });
  }
  const order = { out: 0, below_min: 1, forecast: 2 };
  return out.sort((a, b) => order[a.reason] - order[b.reason] || b.need - a.need);
}

/** packs of a product that cover `baseNeed` base units (rounded up, at least the product's minimum) */
export const packsFor = (p: Pick<MarketProduct, "packs" | "minQty">, baseNeed: number) => Math.max(p.minQty || 1, Math.ceil(baseNeed / Math.max(1, p.packs[0]?.base ?? 1)));
