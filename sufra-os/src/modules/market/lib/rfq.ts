/**
 * اطلب عروض أسعار — RFQ rules. Pure.
 *   matching     which suppliers may see an RFQ (visibility × zones × categories)
 *   sealed bids  who may see which bid, and when
 *   bid rules    per-line bids, partial bids, the supplier's own minimums
 *   ranking      cheapest / fastest / best quality / best rated / weighted overall (weights adjustable)
 *   allocation   best-of checklist: per-line award across suppliers honouring every supplier's minimums (exact search)
 */
import { tierBonus } from "./trust";
import type { BidLine, MarketBid, MarketRfq, MarketSupplier, RfqLine, RfqWeights } from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import { haversineKm, supplierCovers } from "./geo";

/* ───────── matching ───────── */

export function rfqMatches(rfq: Pick<MarketRfq, "visibility" | "invited" | "lines" | "point" | "area" | "radiusKm" | "status">, s: Pick<MarketSupplier, "id" | "status" | "categories" | "zone" | "depot">): boolean {
  if (s.status !== "verified") return false;
  if (rfq.visibility === "invited") return rfq.invited.includes(s.id);
  // a supplier sees an RFQ that asks for at least one of its categories
  if (!rfq.lines.some((l) => s.categories.includes(l.category))) return false;
  if (rfq.visibility === "all") return true;
  if (rfq.visibility === "nearby") return haversineKm(s.depot, rfq.point) <= (rfq.radiusKm || 15);
  return supplierCovers(s, rfq.point, rfq.area);
}
/** the lines of an RFQ this supplier can bid on (its categories) */
export const linesFor = (rfq: Pick<MarketRfq, "lines">, s: Pick<MarketSupplier, "categories">) => rfq.lines.filter((l) => s.categories.includes(l.category));

/* ───────── sealed bids ───────── */

export type Viewer = { side: "restaurant"; restaurantId: string } | { side: "supplier"; supplierId: string } | { side: "platform" };
export const deadlinePassed = (rfq: Pick<MarketRfq, "deadline" | "status">, now: Date) => rfq.status !== "open" || Date.parse(rfq.deadline) <= now.getTime();

/**
 * What a viewer may see of the bids on an RFQ:
 *  - a supplier: only its own bid, ever; in an open auction also its rank (never the others' prices)
 *  - the restaurant: nothing priced before the deadline of a sealed RFQ (only how many bids came), everything after
 *  - the platform: everything (disputes desk)
 */
export function visibleBids(rfq: MarketRfq, bids: MarketBid[], viewer: Viewer, now: Date): { bids: MarketBid[]; count: number; sealed: boolean } {
  const mine = bids.filter((b) => b.rfqId === rfq.id && b.status !== "withdrawn");
  if (viewer.side === "platform") return { bids: mine, count: mine.length, sealed: false };
  if (viewer.side === "supplier") return { bids: mine.filter((b) => b.supplierId === viewer.supplierId), count: mine.length, sealed: true };
  if (viewer.restaurantId !== rfq.restaurantId) return { bids: [], count: 0, sealed: true };
  const sealed = rfq.mode === "sealed" && !deadlinePassed(rfq, now);
  return { bids: sealed ? [] : mine, count: mine.length, sealed };
}

/** open auction: the supplier's rank by bid total over the lines it priced (1 = cheapest), without the other prices */
export function rankOf(supplierId: string, bids: MarketBid[], rfq: Pick<MarketRfq, "lines">): { rank: number; of: number } | null {
  const live = bids.filter((b) => b.status !== "withdrawn");
  const scored = live.map((b) => ({ id: b.supplierId, v: avgRatioToBest(b, live, rfq) })).sort((a, b) => a.v - b.v);
  const i = scored.findIndex((x) => x.id === supplierId);
  return i < 0 ? null : { rank: i + 1, of: scored.length };
}
/** average of (this price / lowest price) over the lines the bid covers — a fair "how cheap" across partial bids */
function avgRatioToBest(b: MarketBid, all: MarketBid[], rfq: Pick<MarketRfq, "lines">): number {
  const ratios = b.lines.map((l) => {
    const best = Math.min(...all.flatMap((x) => x.lines.filter((y) => y.lineId === l.lineId && y.qty > 0).map((y) => y.price)));
    return best > 0 ? l.price / best : 1;
  });
  void rfq;
  return ratios.length ? ratios.reduce((a, c) => a + c, 0) / ratios.length : Infinity;
}

/* ───────── bid rules ───────── */

export class BidError extends Error {}
export function bidProblem(rfq: Pick<MarketRfq, "lines" | "status" | "deadline">, lines: BidLine[], opts: { allowPartial: boolean; now: Date; lateAccepted?: boolean }): string | null {
  if (rfq.status !== "open") return "الطلب اتقفل";
  if (!opts.lateAccepted && Date.parse(rfq.deadline) <= opts.now.getTime()) return "ميعاد العروض خلص";
  const priced = lines.filter((l) => l.qty > 0 && l.price > 0);
  if (!priced.length) return "سعّر صنف واحد على الأقل";
  for (const l of priced) {
    const r = rfq.lines.find((x) => x.id === l.lineId);
    if (!r) return "صنف مش في الطلب";
    if (l.qty > r.qty + 1e-9) return `الكمية المعروضة من ${r.name} أكبر من المطلوب`;
  }
  if (!opts.allowPartial && (priced.length < rfq.lines.length || priced.some((l) => l.qty < (rfq.lines.find((x) => x.id === l.lineId)?.qty ?? 0)))) return "الطلب ده مش بيقبل عروض جزئية";
  return null;
}
/** the value a bid offers (qty × price, before VAT) */
export const bidValue = (b: Pick<MarketBid, "lines">) => b.lines.reduce((a, l) => a + Math.round(l.qty * l.price), 0);

/* ───────── ranking ───────── */

export type RankMode = "price" | "speed" | "quality" | "rating" | "best";
export const DEFAULT_WEIGHTS: RfqWeights = { price: 40, speed: 20, quality: 20, rating: 20 };

/** grade words → 0..1 (درجة أولى / ممتاز / A beat درجة تانية) */
export function gradeScore(grade: string): number {
  const g = grade.trim().toLowerCase();
  if (!g) return 0.5;
  if (/(ممتاز|اكسترا|extra|premium|فاخر|a\+)/.test(g)) return 1;
  if (/(اولى|أولى|first|grade a|^a$|درجة 1|1st)/.test(g)) return 0.85;
  if (/(تانيه|تانية|ثانية|second|grade b|^b$|2nd)/.test(g)) return 0.5;
  if (/(تالته|ثالثة|third|^c$)/.test(g)) return 0.25;
  return 0.6;
}

export interface BidScore {
  bid: MarketBid;
  supplier: MarketSupplier | undefined;
  total: Units;
  covered: number;
  coverage: number;
  /** components 0..1 (1 = best) */
  price: number;
  speed: number;
  quality: number;
  rating: number;
  overall: number;
}
/** Bayesian rating: few ratings lean on the prior so one 5★ doesn't beat a hundred 4.7★ */
export const trustedRating = (avg: number, count: number, minCount = 3, prior = 4) => (count * avg + minCount * prior) / (count + minCount);

export function scoreBids(rfq: Pick<MarketRfq, "lines">, bids: MarketBid[], suppliers: MarketSupplier[], weights: RfqWeights = DEFAULT_WEIGHTS, coverageWeight = 10, tierOf?: (supplierId: string) => string | null): BidScore[] {
  const live = bids.filter((b) => b.status !== "withdrawn");
  if (!live.length) return [];
  const sById = new Map(suppliers.map((s) => [s.id, s]));
  const ratio = new Map(live.map((b) => [b.id, avgRatioToBest(b, live, rfq)]));
  const minRatio = Math.min(...ratio.values());
  const minHours = Math.min(...live.map((b) => Math.max(1, b.deliveryHours)));
  const rows = live.map((b) => {
    const s = sById.get(b.supplierId);
    const priced = b.lines.filter((l) => l.qty > 0 && l.price > 0);
    const covered = priced.length;
    const coverage = rfq.lines.length ? priced.reduce((a, l) => a + Math.min(1, l.qty / (rfq.lines.find((x) => x.id === l.lineId)?.qty || 1)), 0) / rfq.lines.length : 0;
    const price = minRatio / (ratio.get(b.id) || 1);
    const speed = minHours / Math.max(1, b.deliveryHours);
    const quality = priced.length ? priced.reduce((a, l) => a + gradeScore(l.grade), 0) / priced.length : 0;
    const rating = s ? trustedRating(s.rating.avg, s.rating.count) / 5 : 0.6;
    const W = weights.price + weights.speed + weights.quality + weights.rating + coverageWeight || 1;
    const overall = (weights.price * price + weights.speed * speed + weights.quality * (0.5 * quality + 0.5 * (s ? s.rating.quality / 5 : 0.6)) + weights.rating * rating + coverageWeight * coverage) / W;
    // Partners tier (gold / approved / probation) nudges "best overall" only
    const withTier = Math.min(1, Math.max(0, overall + tierBonus(tierOf?.(b.supplierId))));
    return { bid: b, supplier: s, total: bidValue(b), covered, coverage, price, speed, quality, rating, overall: Math.round(withTier * 1000) / 1000 };
  });
  return rows;
}
export function rankBids(scores: BidScore[], mode: RankMode): BidScore[] {
  const key: Record<RankMode, (x: BidScore) => number> = { price: (x) => x.price, speed: (x) => x.speed, quality: (x) => x.quality, rating: (x) => x.rating, best: (x) => x.overall };
  return [...scores].sort((a, b) => key[mode](b) - key[mode](a) || b.coverage - a.coverage || a.total - b.total);
}

/* ───────── allocation ───────── */

export interface Allocation {
  lineId: string;
  supplierId: string;
  qty: number;
  price: Units;
}
export interface AllocationResult {
  allocation: Allocation[];
  cost: Units;
  /** lines nobody (or not enough) offered */
  uncovered: { lineId: string; missing: number }[];
  suppliers: string[];
  /** human-readable reasons a cheaper split was not possible */
  notes: string[];
}

/**
 * The best-of checklist: every line to the best supplier for it (lowest price, or lowest "effective" price when the
 * objective is the weighted score), splitting a line when one supplier offers less than needed — but only with sets of
 * suppliers whose own minimums (min lines, min value) are met. Exact over every subset of bidders (≤ 14 bidders), so the
 * minimums never get broken by a greedy pass. `extraSupplierCost` (bp) is the overhead of each additional supplier
 * (another delivery to receive); `maxSuppliers` caps the split.
 */
export function autoAllocate(rfq: Pick<MarketRfq, "lines">, bids: MarketBid[], opts: { objective?: "price" | "weighted"; scores?: BidScore[]; allowSplit?: boolean; maxSuppliers?: number; extraSupplierCostBp?: number; honourMinimums?: boolean } = {}): AllocationResult {
  const live = bids.filter((b) => b.status !== "withdrawn" && b.lines.some((l) => l.qty > 0 && l.price > 0)).slice(0, 14);
  const allowSplit = opts.allowSplit ?? true;
  const maxS = Math.max(1, opts.maxSuppliers ?? (allowSplit ? 12 : 1));
  const honour = opts.honourMinimums ?? true;
  const overall = new Map((opts.scores ?? []).map((s) => [s.bid.id, s.overall]));
  /** effective price: the weighted objective makes a better-scoring supplier look cheaper (up to −30%) */
  const eff = (b: MarketBid, price: number) => (opts.objective === "weighted" && overall.size ? price * (1.3 - 0.6 * (overall.get(b.id) ?? 0.5)) : price);
  let best: { res: AllocationResult; obj: number } | null = null;
  const n = live.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const set = live.filter((_, i) => mask & (1 << i));
    if (set.length > maxS) continue;
    const alloc: Allocation[] = [];
    const uncovered: { lineId: string; missing: number }[] = [];
    let obj = 0;
    for (const line of rfq.lines) {
      const offers = set
        .map((b) => ({ b, l: b.lines.find((x) => x.lineId === line.id && x.qty > 0 && x.price > 0) }))
        .filter((o): o is { b: MarketBid; l: BidLine } => !!o.l)
        .sort((a, c) => eff(a.b, a.l.price) - eff(c.b, c.l.price));
      let left = line.qty;
      for (const o of offers) {
        if (left <= 1e-9) break;
        const take = allowSplit ? Math.min(left, o.l.qty) : o.l.qty >= left ? left : 0;
        if (take <= 0) continue;
        alloc.push({ lineId: line.id, supplierId: o.b.supplierId, qty: Math.round(take * 1000) / 1000, price: o.l.price });
        obj += take * eff(o.b, o.l.price);
        left -= take;
        if (!allowSplit) break;
      }
      if (left > 1e-9) uncovered.push({ lineId: line.id, missing: Math.round(left * 1000) / 1000 });
    }
    const used = [...new Set(alloc.map((a) => a.supplierId))];
    // a set where some member wins nothing is the same as a smaller set: skip it so minimums are judged once
    if (used.length !== set.length) continue;
    if (honour && set.some((b) => !meetsMinimums(b, alloc.filter((a) => a.supplierId === b.supplierId)))) continue;
    // uncovered quantity is very expensive: coverage first
    const missing = uncovered.reduce((a, u) => a + u.missing * maxPriceOf(rfq.lines.find((l) => l.id === u.lineId)!, live) * 10, 0);
    const overhead = (used.length - 1) * ((opts.extraSupplierCostBp ?? 100) / 10_000) * obj;
    const total = obj + missing + overhead;
    if (!best || total < best.obj - 1e-6) {
      const cost = alloc.reduce((a, x) => a + Math.round(x.qty * x.price), 0);
      best = { obj: total, res: { allocation: alloc, cost, uncovered, suppliers: used, notes: [] } };
    }
  }
  if (!best) return { allocation: [], cost: 0, uncovered: rfq.lines.map((l) => ({ lineId: l.id, missing: l.qty })), suppliers: [], notes: ["مفيش توزيعة بتحقق الحد الأدنى لأي مورد"] };
  const notes: string[] = [];
  for (const b of live) {
    if (best.res.suppliers.includes(b.supplierId)) continue;
    if (b.minLines > 1 || b.minValue > 0) notes.push(`${b.supplierId}:min`);
  }
  return { ...best.res, notes };
}
const maxPriceOf = (line: RfqLine, bids: MarketBid[]) => Math.max(1, ...bids.flatMap((b) => b.lines.filter((l) => l.lineId === line.id).map((l) => l.price)));

/** does what this supplier would win meet its own minimums (lines, value)? */
export function meetsMinimums(b: Pick<MarketBid, "minLines" | "minValue">, won: Pick<Allocation, "lineId" | "qty" | "price">[]): boolean {
  if (!won.length) return true;
  const lines = new Set(won.map((w) => w.lineId)).size;
  const value = won.reduce((a, w) => a + Math.round(w.qty * w.price), 0);
  return lines >= (b.minLines || 1) && value >= (b.minValue || 0);
}

/** award everything to one supplier: its offered quantities on every line it priced */
export function allToOne(rfq: Pick<MarketRfq, "lines">, bid: MarketBid): Allocation[] {
  return rfq.lines.flatMap((line) => {
    const l = bid.lines.find((x) => x.lineId === line.id && x.qty > 0 && x.price > 0);
    return l ? [{ lineId: line.id, supplierId: bid.supplierId, qty: Math.min(l.qty, line.qty), price: l.price }] : [];
  });
}

/** problems with a manual allocation: over-allocation, minimums broken */
export function allocationProblems(rfq: Pick<MarketRfq, "lines">, bids: MarketBid[], alloc: Allocation[]): string[] {
  const out: string[] = [];
  for (const line of rfq.lines) {
    const sum = alloc.filter((a) => a.lineId === line.id).reduce((a, x) => a + x.qty, 0);
    if (sum > line.qty + 1e-9) out.push(`${line.name}: الموزع أكتر من المطلوب`);
  }
  for (const sid of new Set(alloc.map((a) => a.supplierId))) {
    const b = bids.find((x) => x.supplierId === sid && x.status !== "withdrawn");
    if (!b) { out.push(`${sid}: مفيش عرض`); continue; }
    const won = alloc.filter((a) => a.supplierId === sid);
    for (const w of won) {
      const l = b.lines.find((x) => x.lineId === w.lineId);
      if (!l || w.qty > l.qty + 1e-9) out.push(`${sid}: كمية أكتر من المعروض`);
    }
    if (!meetsMinimums(b, won)) out.push(`${sid}: أقل من الحد الأدنى للمورد (${b.minLines} أصناف / ${b.minValue})`);
  }
  return out;
}

/** counter-offer suggestion: the best price seen on the line, else the bid less `pct` */
export function counterSuggestion(lineId: string, bid: MarketBid, bids: MarketBid[], pct = 5): Units {
  const mine = bid.lines.find((l) => l.lineId === lineId)?.price ?? 0;
  const best = Math.min(...bids.filter((b) => b.status !== "withdrawn").flatMap((b) => b.lines.filter((l) => l.lineId === lineId && l.price > 0).map((l) => l.price)));
  return best < mine ? best : Math.round((mine * (100 - pct)) / 100);
}

/** win probability for a supplier (smart layer): how its price compares with the market index and its history */
export function winProbability(opts: { priceRatioToIndex: number; coverage: number; rating: number; pastWinRate: number; bidders: number }): number {
  const priceTerm = Math.max(0, Math.min(1, 1.5 - opts.priceRatioToIndex)); // at index → 0.5, 10% under → 0.6
  const base = 0.45 * priceTerm + 0.2 * opts.coverage + 0.15 * (opts.rating / 5) + 0.2 * opts.pastWinRate;
  const crowd = 1 / Math.max(1, Math.sqrt(opts.bidders));
  return Math.round(Math.max(0.02, Math.min(0.95, base * (0.6 + 0.8 * crowd))) * 100) / 100;
}
