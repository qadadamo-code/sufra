/**
 * Live sponsored feed + event reporting for the marketplace (docs/spec/loyalty-growth.md §6).
 *
 * Feed: when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set (the public anon key — safe in the browser), the
 * approved/live ads come from the `lg_public_sponsored` RPC (sufra-os migration 0150). Otherwise, or on any error,
 * the static list in sponsored-config.ts is used, so the slots never break the page.
 *
 * Events: impressions/clicks go to /api/ads-event (only {type, adId, slug}); when the endpoint isn't deployed or
 * is unreachable it's a silent no-op.
 */
import type { SponsoredAd, SponsoredPlacement } from "./sponsored";
import { SPONSORED_ADS } from "./sponsored-config";

const PLACEMENTS: SponsoredPlacement[] = ["search_top", "home_banner", "suggested"];

/** sufra-os money units (1 EGP = 100 000) → piastres (1 EGP = 100). */
const UNITS_PER_PIASTRE = 1000;

/**
 * One row of the public feed. Security (2026-12-12): the RPC returns public fields only — no bid, budget, spend,
 * targeting or traffic. Eligibility (budget, quality, targeting) and the auction order are decided on the server;
 * `rank` is that order (1 = first).
 */
export interface PublicSponsoredRow {
  ad_id: string;
  slug: string;
  placement: string;
  headline: { ar?: string; en?: string } | null;
  body?: { ar?: string; en?: string } | null;
  image_url?: string | null;
  label?: { ar?: string; en?: string } | null;
  rank: number | string;
}

const num = (v: number | string | null | undefined) => {
  const n = typeof v === "string" ? Number(v) : v ?? 0;
  return Number.isFinite(n) ? (n as number) : 0;
};
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/**
 * Quality score for the marketplace ranking (used by the static demo list; the live feed is ranked on the server):
 * rating until there is enough traffic, then a blend with CTR (2.5% CTR ≈ full marks).
 */
export function rowQuality(rating: number, impressions: number, clicks: number): number {
  const r = clamp01(rating / 5);
  if (impressions < 200) return r;
  const ctr = clamp01(clicks / impressions / 0.025);
  return clamp01(0.6 * r + 0.4 * ctr);
}

/** Max rank the server returns (its LIMIT); the synthetic bid keeps the server order inside pickSponsored. */
const MAX_RANK = 1000;

export function fromPublicRow(row: PublicSponsoredRow): SponsoredAd | null {
  if (!PLACEMENTS.includes(row.placement as SponsoredPlacement)) return null;
  if (!row.slug || !row.ad_id) return null;
  const rank = Math.max(1, Math.round(num(row.rank)) || MAX_RANK);
  const h = row.headline;
  return {
    id: row.ad_id,
    slug: row.slug,
    placement: row.placement as SponsoredPlacement,
    status: "live",
    // already eligible and ordered by the server: neutral values that keep that order and pass `eligible`
    bidModel: "cpc",
    bid: MAX_RANK + 1 - rank,
    quality: 1,
    bookingRate: 0,
    dailyBudget: 1,
    spentToday: 0,
    startsOn: "0000-01-01",
    endsOn: "9999-12-31",
    targeting: { cities: [], areas: [], cuisines: [] },
    ...(h && (h.ar || h.en) ? { headline: { ar: h.ar || h.en || "", en: h.en || h.ar || "" } } : {}),
  };
}

/** What the guest is looking at: the server filters targeting with it (targeting itself is never sent). */
export interface FeedQuery {
  city?: string | null;
  area?: string | null;
  cuisine?: string | null;
}

export interface FeedConfig {
  url?: string;
  anonKey?: string;
}
const envConfig = (): FeedConfig => ({ url: import.meta.env?.VITE_SUPABASE_URL, anonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY });

/** Read all placements from lg_public_sponsored; null when not configured or anything fails (→ static list). */
export async function fetchPublicSponsored(cfg: FeedConfig = envConfig(), f: typeof fetch = fetch, q: FeedQuery = {}): Promise<SponsoredAd[] | null> {
  if (!cfg.url || !cfg.anonKey || typeof f !== "function") return null;
  const base = cfg.url.replace(/\/$/, "");
  try {
    const lists = await Promise.all(
      PLACEMENTS.map(async (p) => {
        const res = await f(`${base}/rest/v1/rpc/lg_public_sponsored`, {
          method: "POST",
          headers: { "content-type": "application/json", apikey: cfg.anonKey!, authorization: `Bearer ${cfg.anonKey}` },
          body: JSON.stringify({ p_placement: p, p_city: q.city ?? null, p_area: q.area ?? null, p_cuisine: q.cuisine ?? null }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const rows = (await res.json()) as PublicSponsoredRow[];
        return Array.isArray(rows) ? rows : [];
      }),
    );
    return lists.flat().map(fromPublicRow).filter((a): a is SponsoredAd => !!a);
  } catch {
    return null;
  }
}

const feeds = new Map<string, Promise<SponsoredAd[]>>();
/** Cached per (city, area, cuisine) for the page load. */
export function loadSponsoredFeed(q: FeedQuery = {}): Promise<SponsoredAd[]> {
  const key = `${q.city ?? ""}|${q.area ?? ""}|${q.cuisine ?? ""}`;
  let feed = feeds.get(key);
  if (!feed) {
    feed = fetchPublicSponsored(envConfig(), fetch, q).then((live) => live ?? SPONSORED_ADS);
    feeds.set(key, feed);
  }
  return feed;
}
export const isLiveFeedConfigured = () => !!(envConfig().url && envConfig().anonKey);

/* ───────────── events ───────────── */

let eventsOff = import.meta.env?.VITE_HAS_API !== "1";
const reported = new Set<string>();

/** Fire-and-forget; impressions once per ad per page load. Never throws. */
export function reportAdEvent(type: "impression" | "click", ad: Pick<SponsoredAd, "id" | "slug">, send: (body: string) => Promise<unknown> | boolean = defaultSend): void {
  if (eventsOff) return;
  if (type === "impression") {
    if (reported.has(ad.id)) return;
    reported.add(ad.id);
  }
  try {
    const r = send(JSON.stringify({ type, adId: ad.id, slug: ad.slug }));
    if (r && typeof (r as Promise<unknown>).catch === "function") (r as Promise<unknown>).catch(() => (eventsOff = true));
  } catch {
    eventsOff = true;
  }
}

function defaultSend(body: string): Promise<unknown> | boolean {
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    return navigator.sendBeacon("api/ads-event", new Blob([body], { type: "application/json" }));
  }
  if (typeof fetch !== "function") return false;
  return fetch("api/ads-event", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).then((r) => {
    if (r.status === 404) eventsOff = true;
  });
}

/** test hooks */
export const _events = {
  enable(on = true) {
    eventsOff = !on;
    reported.clear();
  },
};
