/**
 * Catalogue search across suppliers, grouped by product ("طماطم" → one card, every supplier's offer under it).
 * Arabic normalisation (أ/إ/آ، ة/ه، ى/ي، التشكيل، الأرقام) + synonyms (بندورة = طماطم، دجاج = فراخ …). Pure.
 */
import type { BranchPurchaseRule, GeoPoint, MarketCategory, MarketPriceList, MarketProduct, MarketSupplier } from "@/data/marketTypes";
import { searchNorm, searchScore } from "@/lib/search";
import { roadKm, supplierCovers } from "./geo";
import { deliversToday, earliestEta, etaHours } from "./eta";
import { packPrice, perKilo } from "./pricing";
import { allowedFor } from "./branch";

/** groups of words that mean the same thing at an Egyptian supplier */
export const SYNONYMS: string[][] = [
  ["طماطم", "بندوره", "قوطه", "tomato", "tomatoes"],
  ["فراخ", "دجاج", "فرخه", "فرخة", "دواجن", "chicken", "poultry"],
  ["لحم", "لحمه", "لحوم", "meat", "beef"],
  ["لبن", "حليب", "milk"],
  ["بطاطس", "بطاطا", "potato", "potatoes"],
  ["بصل", "onion", "onions"],
  ["خيار", "cucumber"],
  ["فلفل", "pepper"],
  ["زيت", "oil"],
  ["رز", "ارز", "أرز", "rice"],
  ["بهارات", "توابل", "بهار", "spices", "spice"],
  ["جبنه", "جبن", "cheese"],
  ["عيش", "خبز", "bread"],
  ["بيض", "eggs", "egg"],
  ["كيس", "اكياس", "bag", "bags"],
  ["علب", "علبه", "box", "boxes", "container"],
  ["منظف", "منظفات", "صابون", "detergent", "cleaner"],
  ["مياه", "مايه", "ميه", "water"],
  ["سكر", "sugar"],
  ["ليمون", "لمون", "lemon"],
  ["كزبره", "coriander"],
  ["سمن", "ghee"],
];
const SYN = new Map<string, string[]>();
for (const g of SYNONYMS) for (const w of g) SYN.set(searchNorm(w), g.map(searchNorm));

/** the query and every synonym spelling of each of its words */
export function expandQuery(q: string): string[] {
  const n = searchNorm(q);
  if (!n) return [];
  const words = n.split(" ");
  const out = new Set<string>([n]);
  words.forEach((w, i) => {
    const bare = w.replace(/^ال(?=..)/, "");
    for (const s of SYN.get(w) ?? SYN.get(bare) ?? []) out.add([...words.slice(0, i), s, ...words.slice(i + 1)].join(" "));
  });
  return [...out];
}

/** how well a product answers the query (0 = not at all) */
export function productScore(q: string, p: Pick<MarketProduct, "name" | "synonyms" | "brand" | "key">): number {
  const variants = expandQuery(q);
  if (!variants.length) return 1;
  const texts = [p.name.ar, p.name.en, p.brand, p.key, ...p.synonyms];
  let best = 0;
  for (const v of variants) for (const t of texts) best = Math.max(best, t ? searchScore(v, t) : 0);
  return best;
}

export interface Offer {
  product: MarketProduct;
  supplier: MarketSupplier;
  packId: string;
  price: number;
  perKilo: number;
  km: number;
  eta: string | null;
  etaHours: number | null;
  today: boolean;
  rating: number;
  preferred: boolean;
}
export interface ProductGroup {
  key: string;
  name: MarketProduct["name"];
  category: MarketCategory;
  photo: string | null;
  offers: Offer[];
  best: Offer;
  /** price spread across suppliers (per kilo/unit) */
  low: number;
  high: number;
}
export interface MarketFilters {
  q: string;
  categories?: MarketCategory[];
  suppliers?: string[];
  today?: boolean;
  maxPrice?: number | null;
  minRating?: number;
  certified?: boolean;
  sort?: "best" | "price" | "eta" | "rating";
}
export interface SearchCtx {
  point: GeoPoint;
  area: string;
  now: Date;
  rule?: BranchPurchaseRule | null;
  lists?: MarketPriceList[];
}

/** every offer the branch can buy (verified supplier, zone covers the branch, branch rules allow it), grouped by product */
export function searchMarket(products: MarketProduct[], suppliers: MarketSupplier[], f: MarketFilters, ctx: SearchCtx): ProductGroup[] {
  const sById = new Map(suppliers.map((s) => [s.id, s]));
  const today = ctx.now.toISOString().slice(0, 10);
  const covers = new Map<string, boolean>();
  const offers: Offer[] = [];
  for (const p of products) {
    if (!p.active) continue;
    const s = sById.get(p.supplierId);
    if (!s || s.status !== "verified") continue;
    if (f.categories?.length && !f.categories.includes(p.category)) continue;
    if (f.suppliers?.length && !f.suppliers.includes(s.id)) continue;
    if (f.certified && !p.certified && !s.certified.length) continue;
    if ((f.minRating ?? 0) > 0 && s.rating.avg < f.minRating!) continue;
    if (f.q.trim() && productScore(f.q, p) < 40) continue;
    if (!covers.has(s.id)) covers.set(s.id, supplierCovers(s, ctx.point, ctx.area));
    if (!covers.get(s.id)) continue;
    const allow = allowedFor(ctx.rule, p.category, s.id);
    if (!allow.allowed) continue;
    const pack = p.packs[0];
    if (!pack) continue;
    const list = ctx.lists?.find((l) => l.supplierId === s.id && l.active) ?? null;
    const price = packPrice(p, pack, p.minQty || 1, list, today, s.zonePricing?.[ctx.area] ?? 0);
    if (f.maxPrice && price > f.maxPrice) continue;
    const isToday = deliversToday(s, ctx.point, ctx.now);
    if (f.today && !isToday) continue;
    offers.push({ product: p, supplier: s, packId: pack.id, price, perKilo: perKilo(price, pack.base), km: roadKm(s.depot, ctx.point), eta: earliestEta(s, ctx.point, ctx.now), etaHours: etaHours(s, ctx.point, ctx.now), today: isToday, rating: s.rating.avg, preferred: allow.preferred });
  }
  const groups = new Map<string, Offer[]>();
  for (const o of offers) groups.set(o.product.key, [...(groups.get(o.product.key) ?? []), o]);
  const sortOffers = (xs: Offer[]) =>
    [...xs].sort((a, b) => Number(b.preferred) - Number(a.preferred) || (f.sort === "eta" ? (a.etaHours ?? 999) - (b.etaHours ?? 999) : f.sort === "rating" ? b.rating - a.rating : a.perKilo - b.perKilo) || a.km - b.km);
  const out: ProductGroup[] = [...groups.entries()].map(([key, xs]) => {
    const sorted = sortOffers(xs);
    const first = sorted[0].product;
    return { key, name: first.name, category: first.category, photo: sorted.find((o) => o.product.photo)?.product.photo ?? null, offers: sorted, best: sorted[0], low: Math.min(...xs.map((o) => o.perKilo)), high: Math.max(...xs.map((o) => o.perKilo)) };
  });
  const score = (g: ProductGroup) => (f.q.trim() ? Math.max(...g.offers.map((o) => productScore(f.q, o.product))) : 0);
  return out.sort((a, b) => score(b) - score(a) || (f.sort === "eta" ? (a.best.etaHours ?? 999) - (b.best.etaHours ?? 999) : f.sort === "rating" ? b.best.rating - a.best.rating : f.sort === "price" ? a.low - b.low : b.offers.length - a.offers.length) || a.name.ar.localeCompare(b.name.ar, "ar"));
}
