/**
 * Multi-branch sourcing (owner's rules):
 *   1. a branch that needs something first looks for SURPLUS in another branch / the central warehouse nearby (internal transfer)
 *   2. otherwise the market, suppliers ranked for THIS branch: covers its zone → distance → earliest slot → price → rating
 *   3. management can consolidate several branches' needs into one RFQ/order (wholesale price), delivered per branch or to
 *      the central warehouse
 *   4. per-branch purchasing rules: allowed / preferred suppliers per category, the branch's cut-off, spend limit without
 *      approval, receiving warehouse.
 * Pure.
 */
import type { BranchPurchaseRule, GeoPoint, MarketCategory, MarketSupplier, RfqLine } from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import { haversineKm, roadKm, supplierCovers } from "./geo";
import { etaHours } from "./eta";
import { cairoParts, hm } from "./eta";

/** may this branch buy this category from this supplier, and is the supplier one of its preferred ones? */
export function allowedFor(rule: Pick<BranchPurchaseRule, "allowed" | "preferred"> | null | undefined, category: MarketCategory, supplierId: string) {
  const allowed = rule?.allowed?.[category];
  const preferred = rule?.preferred?.[category] ?? [];
  return { allowed: !allowed?.length || allowed.includes(supplierId), preferred: preferred.includes(supplierId) };
}

/** an order above the branch's spend limit needs a manager's approval (0 = no limit) */
export const needsApproval = (rule: Pick<BranchPurchaseRule, "spendLimit"> | null | undefined, total: Units) => !!rule?.spendLimit && total > rule.spendLimit;

/** the branch's own ordering cut-off has passed (the order still goes, flagged as late for tomorrow's planning) */
export const pastBranchCutoff = (rule: Pick<BranchPurchaseRule, "cutoff"> | null | undefined, now: Date) => !!rule?.cutoff && cairoParts(now).minutes >= hm(rule.cutoff);

export interface StockAt {
  branchId: string;
  locationId: string;
  itemId: string;
  /** base units on hand */
  qty: number;
}
export interface TransferSuggestion {
  fromBranchId: string;
  fromLocationId: string;
  itemId: string;
  qty: number;
  km: number;
  central: boolean;
}

/**
 * Internal transfer before buying: other branches (within the requesting branch's transfer radius) and the central
 * warehouse, each giving only what it holds above its own par level. Nearest (central first at equal distance) first.
 */
export function transferSuggestions(
  need: { itemId: string; qty: number; branchId: string },
  stock: StockAt[],
  rules: Pick<BranchPurchaseRule, "branchId" | "point" | "transferRadiusKm" | "centralBranchId">[],
  parOf: (branchId: string, itemId: string) => number,
): TransferSuggestion[] {
  const me = rules.find((r) => r.branchId === need.branchId);
  if (!me || need.qty <= 0) return [];
  const central = me.centralBranchId;
  const byBranch = new Map<string, StockAt[]>();
  for (const s of stock) if (s.itemId === need.itemId && s.branchId !== need.branchId && s.qty > 0) byBranch.set(s.branchId, [...(byBranch.get(s.branchId) ?? []), s]);
  const out: TransferSuggestion[] = [];
  const cand = [...byBranch.entries()]
    .map(([branchId, rows]) => {
      const r = rules.find((x) => x.branchId === branchId);
      const km = r ? roadKm(me.point, r.point) : Infinity;
      return { branchId, rows, km, central: branchId === central };
    })
    .filter((c) => c.central || c.km <= (me.transferRadiusKm || 0))
    .sort((a, b) => a.km - b.km || Number(b.central) - Number(a.central));
  let left = need.qty;
  for (const c of cand) {
    if (left <= 0) break;
    const onHand = c.rows.reduce((a, r) => a + r.qty, 0);
    let surplus = Math.max(0, onHand - parOf(c.branchId, need.itemId));
    for (const row of [...c.rows].sort((a, b) => b.qty - a.qty)) {
      const take = Math.min(left, surplus, row.qty);
      if (take <= 0) continue;
      out.push({ fromBranchId: c.branchId, fromLocationId: row.locationId, itemId: need.itemId, qty: Math.round(take * 1000) / 1000, km: Math.round(c.km * 10) / 10, central: c.central });
      left -= take;
      surplus -= take;
    }
  }
  return out;
}

export interface RankedSupplier {
  supplier: MarketSupplier;
  covers: boolean;
  km: number;
  etaHours: number | null;
  /** cheapest per-unit price of what the branch needs (null = not quoted) */
  price: number | null;
  rating: number;
  preferred: boolean;
}
/**
 * Suppliers for THIS branch, in the owner's order: covers the branch's zone, then distance, earliest slot, price, rating.
 * Preferred suppliers of the category come first among the ones that cover; suppliers the rules forbid are left out.
 */
export function rankForBranch(suppliers: MarketSupplier[], branch: { point: GeoPoint; area: string; rule?: Pick<BranchPurchaseRule, "allowed" | "preferred"> | null }, category: MarketCategory, now: Date, priceOf?: (supplierId: string) => number | null): RankedSupplier[] {
  return suppliers
    .filter((s) => s.status === "verified" && s.categories.includes(category) && allowedFor(branch.rule, category, s.id).allowed)
    .map((s) => ({ supplier: s, covers: supplierCovers(s, branch.point, branch.area), km: roadKm(s.depot, branch.point), etaHours: etaHours(s, branch.point, now), price: priceOf?.(s.id) ?? null, rating: s.rating.avg, preferred: allowedFor(branch.rule, category, s.id).preferred }))
    .sort(
      (a, b) =>
        Number(b.covers) - Number(a.covers) ||
        Number(b.preferred) - Number(a.preferred) ||
        // distance in 3 km bands so a slightly nearer supplier doesn't beat an earlier slot
        Math.floor(a.km / 3) - Math.floor(b.km / 3) ||
        (a.etaHours ?? 999) - (b.etaHours ?? 999) ||
        (a.price ?? Infinity) - (b.price ?? Infinity) ||
        b.rating - a.rating,
    );
}

/** several branches' needs → one consolidated RFQ list (same key + unit summed), each line remembering each branch's share */
export function consolidate(needs: { branchId: string; lines: Omit<RfqLine, "id" | "perBranch">[] }[], idOf: (i: number) => string): RfqLine[] {
  const m = new Map<string, RfqLine>();
  for (const n of needs)
    for (const l of n.lines) {
      const k = `${l.key ?? l.name}|${l.unit}`;
      const cur = m.get(k);
      if (cur) {
        cur.qty += l.qty;
        cur.perBranch = { ...cur.perBranch, [n.branchId]: (cur.perBranch?.[n.branchId] ?? 0) + l.qty };
        if (l.notes && !cur.notes.includes(l.notes)) cur.notes = [cur.notes, l.notes].filter(Boolean).join(" · ");
      } else m.set(k, { ...l, id: idOf(m.size), perBranch: { [n.branchId]: l.qty } });
    }
  return [...m.values()];
}

/**
 * An awarded consolidated line split back over the branches (delivery per branch), proportional to each branch's
 * share; the remainder of rounding goes to the largest share so the parts always add up.
 */
export function splitToBranches(qty: number, perBranch: Record<string, number>): Record<string, number> {
  const total = Object.values(perBranch).reduce((a, b) => a + b, 0);
  if (!total) return {};
  const ids = Object.keys(perBranch);
  const out: Record<string, number> = {};
  let used = 0;
  for (const id of ids) {
    out[id] = Math.floor(((qty * perBranch[id]) / total) * 1000) / 1000;
    used += out[id];
  }
  const big = ids.reduce((a, b) => (perBranch[b] > perBranch[a] ? b : a), ids[0]);
  out[big] = Math.round((out[big] + qty - used) * 1000) / 1000;
  return out;
}

/** straight-line distance helper re-exported for the UI */
export const kmBetween = (a: GeoPoint, b: GeoPoint) => Math.round(haversineKm(a, b) * 10) / 10;
