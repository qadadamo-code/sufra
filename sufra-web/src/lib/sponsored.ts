/**
 * Sponsored placements on the Sufra marketplace (docs/spec/loyalty-growth.md §6).
 * Pure selection: approved + live + in date, matching placement / city / area / cuisine, ranked by
 * bid × quality (the same GSP order the platform auction uses), capped per slot, per-day budget and
 * per-browser frequency. Every result carries the fixed label "مُموَّل" / "Sponsored" — never hidden.
 */
export type SponsoredPlacement = "search_top" | "home_banner" | "suggested";

export interface SponsoredAd {
  id: string;
  slug: string;
  placement: SponsoredPlacement;
  status: "approved" | "live" | "paused" | "ended" | "pending_review" | "rejected" | "draft";
  /** bid in piastres per click (cpc) or per booking (cpb) */
  bidModel: "cpc" | "cpb";
  bid: number;
  /** 0..1 platform quality score */
  quality: number;
  /** expected bookings per click (to compare CPB with CPC) */
  bookingRate: number;
  dailyBudget: number;
  spentToday: number;
  startsOn: string; // YYYY-MM-DD
  endsOn: string;
  targeting: { cities: string[]; areas: string[]; cuisines: string[] };
  headline?: { ar: string; en: string };
}

export interface SponsoredQuery {
  placement: SponsoredPlacement;
  city: string;
  area?: string | null;
  cuisine?: string | null;
  /** YYYY-MM-DD (Cairo) */
  date: string;
}

export const SPONSORED_LABEL = { ar: "مُموَّل", en: "Sponsored" } as const;
export const MIN_QUALITY = 0.3;
export const FREQ_CAP_PER_DAY = 6;
export const SLOTS: Record<SponsoredPlacement, number> = { search_top: 2, home_banner: 1, suggested: 3 };

/** Effective cost per click: CPB bids are converted with the booking rate. */
export const effectiveCpc = (a: Pick<SponsoredAd, "bidModel" | "bid" | "bookingRate">) => (a.bidModel === "cpc" ? a.bid : a.bid * Math.max(0, Math.min(1, a.bookingRate)));

export function eligible(a: SponsoredAd, q: SponsoredQuery): boolean {
  if (a.status !== "live") return false;
  if (a.placement !== q.placement) return false;
  if (q.date < a.startsOn || q.date > a.endsOn) return false;
  if (a.spentToday >= a.dailyBudget) return false;
  if (a.quality < MIN_QUALITY) return false;
  const t = a.targeting;
  if (t.cities.length && !t.cities.includes(q.city)) return false;
  if (t.areas.length && q.area && !t.areas.includes(q.area)) return false;
  if (t.cuisines.length && q.cuisine && !t.cuisines.includes(q.cuisine)) return false;
  // in search, an area-targeted ad shows only when the guest asked for that area or a cuisine
  if (q.placement === "search_top" && t.areas.length && !q.area && !q.cuisine) return false;
  return true;
}

/** Already shown today in this browser, per ad. */
export type SeenToday = Record<string, number>;

/**
 * Pick the sponsored slugs for a slot. `known` = slugs that exist in the marketplace (missing ones are dropped),
 * `exclude` = slugs already in view (no duplicate card right next to its organic twin).
 */
export function pickSponsored(ads: SponsoredAd[], q: SponsoredQuery, opts: { known: ReadonlySet<string>; seen?: SeenToday; exclude?: ReadonlySet<string>; slots?: number } ): SponsoredAd[] {
  const seen = opts.seen ?? {};
  const slots = opts.slots ?? SLOTS[q.placement];
  const bySlug = new Set<string>();
  return ads
    .filter((a) => opts.known.has(a.slug) && !opts.exclude?.has(a.slug) && eligible(a, q) && (seen[a.id] ?? 0) < FREQ_CAP_PER_DAY)
    .map((a) => ({ a, score: effectiveCpc(a) * a.quality }))
    .sort((x, y) => y.score - x.score || x.a.id.localeCompare(y.a.id))
    .map((x) => x.a)
    .filter((a) => (bySlug.has(a.slug) ? false : (bySlug.add(a.slug), true)))
    .slice(0, slots);
}

/** Count impressions per browser per day (key holds the date so it resets at Cairo midnight). */
export function recordSeen(store: { date: string; seen: SeenToday } | null, date: string, ids: string[]): { date: string; seen: SeenToday } {
  const base = store && store.date === date ? { ...store.seen } : {};
  for (const id of ids) base[id] = (base[id] ?? 0) + 1;
  return { date, seen: base };
}

/** Cairo calendar date for `now`. */
export const cairoDate = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
