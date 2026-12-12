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

export interface PublicSponsoredRow {
  ad_id: string;
  slug: string;
  placement: string;
  bid_model: string;
  bid: number | string;
  daily_budget: number | string;
  spent_today: number | string;
  starts_on: string;
  ends_on: string;
  targeting: { cities?: string[]; areas?: string[]; cuisines?: string[] } | null;
  headline: { ar?: string; en?: string } | null;
  rating: number | string;
  impressions: number | string;
  clicks: number | string;
  bookings: number | string;
}

const num = (v: number | string | null | undefined) => {
  const n = typeof v === "string" ? Number(v) : v ?? 0;
  return Number.isFinite(n) ? (n as number) : 0;
};
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/**
 * Quality score for the marketplace ranking: rating until there is enough traffic, then a blend with CTR
 * (2.5% CTR ≈ full marks) and booking rate.
 */
export function rowQuality(rating: number, impressions: number, clicks: number): number {
  const r = clamp01(rating / 5);
  if (impressions < 200) return r;
  const ctr = clamp01(clicks / impressions / 0.025);
  return clamp01(0.6 * r + 0.4 * ctr);
}

export function fromPublicRow(row: PublicSponsoredRow): SponsoredAd | null {
  if (!PLACEMENTS.includes(row.placement as SponsoredPlacement)) return null;
  if (row.bid_model !== "cpc" && row.bid_model !== "cpb") return null;
  if (!row.slug || !row.ad_id) return null;
  const impressions = num(row.impressions);
  const clicks = num(row.clicks);
  const bookings = num(row.bookings);
  const t = row.targeting ?? {};
  const h = row.headline;
  return {
    id: row.ad_id,
    slug: row.slug,
    placement: row.placement as SponsoredPlacement,
    status: "live",
    bidModel: row.bid_model,
    bid: Math.round(num(row.bid) / UNITS_PER_PIASTRE),
    quality: rowQuality(num(row.rating), impressions, clicks),
    bookingRate: clicks >= 20 ? clamp01(bookings / clicks) : 0.1,
    dailyBudget: Math.round(num(row.daily_budget) / UNITS_PER_PIASTRE),
    spentToday: Math.round(num(row.spent_today) / UNITS_PER_PIASTRE),
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    targeting: { cities: t.cities ?? [], areas: t.areas ?? [], cuisines: t.cuisines ?? [] },
    ...(h && (h.ar || h.en) ? { headline: { ar: h.ar || h.en || "", en: h.en || h.ar || "" } } : {}),
  };
}

export interface FeedConfig {
  url?: string;
  anonKey?: string;
}
const envConfig = (): FeedConfig => ({ url: import.meta.env?.VITE_SUPABASE_URL, anonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY });

/** Read all placements from lg_public_sponsored; null when not configured or anything fails (→ static list). */
export async function fetchPublicSponsored(cfg: FeedConfig = envConfig(), f: typeof fetch = fetch): Promise<SponsoredAd[] | null> {
  if (!cfg.url || !cfg.anonKey || typeof f !== "function") return null;
  const base = cfg.url.replace(/\/$/, "");
  try {
    const lists = await Promise.all(
      PLACEMENTS.map(async (p) => {
        const res = await f(`${base}/rest/v1/rpc/lg_public_sponsored`, {
          method: "POST",
          headers: { "content-type": "application/json", apikey: cfg.anonKey!, authorization: `Bearer ${cfg.anonKey}` },
          body: JSON.stringify({ p_placement: p }),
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

let feed: Promise<SponsoredAd[]> | null = null;
/** Cached once per page load. */
export function loadSponsoredFeed(): Promise<SponsoredAd[]> {
  feed ??= fetchPublicSponsored().then((live) => live ?? SPONSORED_ADS);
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
