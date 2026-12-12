/**
 * Ads in the Sufra marketplace (pure): targeting, quality score, generalised second-price auction with reserve,
 * CPC / per-booking billing, invalid-click filtering, frequency caps, budget pacing (even / accelerated, Cairo hour
 * curve), policy checks, the approval state machine and the advertiser dashboard numbers. Spec §6.
 */
import { roundMinor, type Units } from "@/lib/money";
import type { AdCampaign, AdPlacement, AdsSettings, AdStatus } from "@/data/loyaltyTypes";
import { cairoParts } from "./time";

/* ───────────── state machine ───────────── */

export type AdAction = "submit" | "approve" | "reject" | "start" | "pause" | "resume" | "end" | "edit";

const FLOW: Record<AdStatus, Partial<Record<AdAction, AdStatus>>> = {
  draft: { submit: "pending_review" },
  pending_review: { approve: "approved", reject: "rejected", edit: "draft" },
  rejected: { edit: "draft", submit: "pending_review" },
  approved: { start: "live", pause: "paused", end: "ended" },
  live: { pause: "paused", end: "ended" },
  paused: { resume: "live", end: "ended" },
  ended: {},
};

/** Who may do what: the advertiser never approves; platform admins approve/reject. */
export function adTransition(from: AdStatus, action: AdAction, actor: "advertiser" | "platform" | "system"): AdStatus {
  if ((action === "approve" || action === "reject") && actor !== "platform") throw new Error("forbidden");
  const to = FLOW[from][action];
  if (!to) throw new Error(`bad_transition:${from}:${action}`);
  return to;
}

/* ───────────── policy ───────────── */

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "") // tashkeel + tatweel
    .replace(/[إأآ]/g, "ا")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

export type Violation = "banned_word" | "headline_length" | "phone_in_text" | "all_caps" | "empty" | "price_claim" | "missing_label";

export function policyCheck(c: Pick<AdCampaign, "creative">, s: Pick<AdsSettings, "bannedWords" | "headlineMax">): Violation[] {
  const out = new Set<Violation>();
  const texts = [c.creative.headline.ar, c.creative.headline.en, c.creative.body.ar, c.creative.body.en];
  if (!c.creative.headline.ar.trim() && !c.creative.headline.en.trim()) out.add("empty");
  if (c.creative.headline.ar.length > s.headlineMax || c.creative.headline.en.length > s.headlineMax) out.add("headline_length");
  for (const t of texts) {
    const n = normalize(t);
    if (s.bannedWords.some((w) => n.includes(normalize(w)))) out.add("banned_word");
    if (/(\+?20|0)1[0125]\d{8}/.test(n.replace(/[\s-]/g, ""))) out.add("phone_in_text");
    if (/\b[A-Z]{6,}\b/.test(t)) out.add("all_caps");
    if (/(ارخص|اقل سعر|cheapest|lowest price)/.test(n)) out.add("price_claim");
  }
  return [...out];
}

/** The «مُموَّل» label is mandatory — a render config that hides it fails policy. */
export const labelOk = (label: string, s: Pick<AdsSettings, "labelAr" | "labelEn">) => label === s.labelAr || label === s.labelEn;

/* ───────────── targeting ───────────── */

export interface AdQuery {
  placement: AdPlacement;
  city: string | null;
  area: string | null;
  cuisine: string | null;
  date: string; // YYYY-MM-DD (Cairo)
}

export function targets(c: Pick<AdCampaign, "targeting" | "placement">, q: AdQuery): boolean {
  const t = c.targeting;
  if (c.placement !== q.placement) return false;
  if (t.cities.length && (!q.city || !t.cities.includes(q.city))) return false;
  if (t.areas.length && q.area && !t.areas.includes(q.area)) return false;
  if (t.cuisines.length && q.cuisine && !t.cuisines.includes(q.cuisine)) return false;
  // search_top must match the query: an area/cuisine-targeted ad needs that filter to be asked
  if (q.placement === "search_top") {
    if (t.areas.length && !q.area && !q.cuisine) return false;
  }
  return true;
}

/* ───────────── quality & auction ───────────── */

export interface AdPerf {
  impressions: number;
  clicks: number;
  bookings: number;
  rating: number; // 0..5
  relevance: number; // 0..1 (query match)
}

/** Smoothed quality score 0..1 (priors keep new advertisers from 0). */
export function qualityScore(p: AdPerf, s: Pick<AdsSettings, "qsWeights">): number {
  const ctr = (p.clicks + 2) / (p.impressions + 100); // prior 2%
  const br = (p.bookings + 1) / (p.clicks + 10); // prior 10%
  const nCtr = Math.min(1, ctr / 0.05); // 5% CTR = full marks
  const nBr = Math.min(1, br / 0.25);
  const nRating = Math.max(0, Math.min(1, (p.rating - 2) / 3));
  const w = s.qsWeights;
  const tot = w.ctr + w.booking + w.rating + w.relevance || 1;
  return Math.round(((w.ctr * nCtr + w.booking * nBr + w.rating * nRating + w.relevance * Math.max(0, Math.min(1, p.relevance))) / tot) * 1000) / 1000;
}

export interface Bidder {
  id: string;
  bidModel: "cpc" | "cpb";
  bid: Units;
  qs: number;
  /** expected bookings per click, for comparing CPB with CPC bids */
  bookingRate: number;
}

export interface AuctionWin {
  id: string;
  position: number;
  /** what one click (cpc) or one booking (cpb) will cost */
  price: Units;
  eCpc: Units;
}

/** Effective cost per click: CPB bids are converted with the booking rate. */
export const effectiveCpc = (b: Pick<Bidder, "bidModel" | "bid" | "bookingRate">) => (b.bidModel === "cpc" ? b.bid : Math.round(b.bid * Math.max(0, Math.min(1, b.bookingRate))));

/**
 * Generalised second-price: rank by eCPC × QS; each winner pays the smallest amount that keeps its position:
 * next rank score ÷ own QS + 1 piastre, at least the reserve, never above its own bid. Bidders below min QS or reserve
 * are out.
 */
export function runAuction(bidders: Bidder[], slots: number, s: Pick<AdsSettings, "reserveCpc" | "reserveCpb" | "minQualityScore">): AuctionWin[] {
  const ok = bidders.filter((b) => b.qs >= s.minQualityScore && b.bid >= (b.bidModel === "cpc" ? s.reserveCpc : s.reserveCpb));
  const ranked = ok.map((b) => ({ b, score: effectiveCpc(b) * b.qs })).sort((x, y) => y.score - x.score || x.b.id.localeCompare(y.b.id));
  const wins: AuctionWin[] = [];
  for (let i = 0; i < Math.min(slots, ranked.length); i++) {
    const { b } = ranked[i];
    const next = ranked[i + 1];
    const reserveCpc = s.reserveCpc;
    let eCpc = next ? Math.ceil(next.score / b.qs) + 1000 : reserveCpc;
    eCpc = Math.max(eCpc, reserveCpc);
    eCpc = Math.min(eCpc, effectiveCpc(b));
    let price: Units;
    if (b.bidModel === "cpc") price = roundMinor(eCpc);
    else {
      const rate = Math.max(0.01, b.bookingRate);
      price = Math.max(s.reserveCpb, Math.min(b.bid, roundMinor(eCpc / rate)));
    }
    wins.push({ id: b.id, position: i + 1, price, eCpc: roundMinor(eCpc) });
  }
  return wins;
}

/** Bid needed to reach a position against the current field (smart bid suggestion). */
export function suggestBid(field: Bidder[], myQs: number, position: number, s: Pick<AdsSettings, "reserveCpc" | "reserveCpb" | "minQualityScore">): Units {
  const scores = field
    .filter((b) => b.qs >= s.minQualityScore && b.bid >= (b.bidModel === "cpc" ? s.reserveCpc : s.reserveCpb))
    .map((b) => effectiveCpc(b) * b.qs).sort((a, b) => b - a);
  const target = scores[position - 1];
  if (target === undefined || myQs <= 0) return s.reserveCpc;
  return Math.max(s.reserveCpc, roundMinor(Math.ceil(target / myQs) + 1000));
}

/* ───────────── pacing ───────────── */

/** Share of daily marketplace traffic by Cairo hour (lunch + dinner peaks). Sums to 1. */
export const HOUR_CURVE: number[] = (() => {
  const raw = [1, 0.5, 0.3, 0.2, 0.2, 0.3, 0.6, 1, 1.5, 2, 2.5, 3, 4.5, 5.5, 5, 4, 3.5, 4.5, 6, 7.5, 8, 7, 5, 2.5];
  const t = raw.reduce((a, x) => a + x, 0);
  return raw.map((x) => x / t);
})();

/** Expected share of the day's traffic before `at` (Cairo). */
export function dayElapsedShare(at: string): number {
  const p = cairoParts(at);
  let s = 0;
  for (let h = 0; h < p.hour; h++) s += HOUR_CURVE[h];
  return s + HOUR_CURVE[p.hour] * (p.minute / 60);
}

export interface Pacing {
  /** probability to enter the auction for this impression, 0..1 */
  throttle: number;
  /** spend if the current rate continues until midnight */
  projected: Units;
  exhausted: boolean;
  alert: boolean;
}

/**
 * Even pacing: target spend by now = dailyBudget × traffic share elapsed. Ahead of target → throttle down
 * (proportionally), behind → full speed. Accelerated: full speed until the cap. Never serves past the daily cap.
 */
export function pacing(c: Pick<AdCampaign, "dailyBudget" | "totalBudget" | "pacing"> & { spentToday: Units; spentTotal: Units }, at: string, s: Pick<AdsSettings, "budgetAlertPct">): Pacing {
  const exhausted = c.spentToday >= c.dailyBudget || c.spentTotal >= c.totalBudget;
  const share = Math.max(0.01, dayElapsedShare(at));
  const projected = Math.round(c.spentToday / share);
  const alert = c.spentTotal >= (c.totalBudget * s.budgetAlertPct) / 100;
  if (exhausted) return { throttle: 0, projected, exhausted, alert };
  if (c.pacing === "accelerated") return { throttle: 1, projected, exhausted, alert };
  const target = c.dailyBudget * share;
  if (c.spentToday <= target) return { throttle: 1, projected, exhausted, alert };
  const over = c.spentToday / target; // > 1
  return { throttle: Math.max(0.05, Math.min(1, 1 / (over * over))), projected, exhausted, alert };
}

/* ───────────── billing & invalid traffic ───────────── */

export interface ClickEvent {
  adId: string;
  deviceId: string;
  at: string;
}

/** Billable clicks: same device + ad within N seconds, or beyond the per-device daily max, are free. */
export function billableClicks(clicks: ClickEvent[], s: Pick<AdsSettings, "invalidClickSeconds" | "maxClicksPerDevicePerDay">): { valid: ClickEvent[]; invalid: ClickEvent[] } {
  const sorted = [...clicks].sort((a, b) => a.at.localeCompare(b.at));
  const last = new Map<string, number>();
  const perDay = new Map<string, number>();
  const valid: ClickEvent[] = [];
  const invalid: ClickEvent[] = [];
  for (const c of sorted) {
    const k = `${c.adId}|${c.deviceId}`;
    const t = Date.parse(c.at);
    const dk = `${k}|${cairoParts(c.at).date}`;
    const prev = last.get(k);
    last.set(k, t);
    const n = perDay.get(dk) ?? 0;
    if ((prev !== undefined && t - prev < s.invalidClickSeconds * 1000) || n >= s.maxClicksPerDevicePerDay) {
      invalid.push(c);
      continue;
    }
    perDay.set(dk, n + 1);
    valid.push(c);
  }
  return { valid, invalid };
}

/** Charge for an event, capped by what is left of the daily and total budget. */
export function charge(c: Pick<AdCampaign, "bidModel" | "dailyBudget" | "totalBudget"> & { spentToday: Units; spentTotal: Units }, event: "click" | "booking", price: Units): Units {
  if ((c.bidModel === "cpc" && event !== "click") || (c.bidModel === "cpb" && event !== "booking")) return 0;
  return Math.max(0, Math.min(price, c.dailyBudget - c.spentToday, c.totalBudget - c.spentTotal));
}

/** Impression frequency cap per device per day. */
export const underFreqCap = (shownToday: number, s: Pick<AdsSettings, "freqCapPerDevicePerDay">) => shownToday < s.freqCapPerDevicePerDay;

/** VAT on ad services. */
export const adInvoice = (spend: Units, s: Pick<AdsSettings, "vatBp">) => {
  const vat = roundMinor((spend * s.vatBp) / 10_000);
  return { net: spend, vat, total: spend + vat };
};

/* ───────────── dashboard ───────────── */

export function adKpis(c: Pick<AdCampaign, "stats">, avgBookingValue: Units) {
  const { impressions, clicks, bookings, spend } = c.stats;
  return {
    ctr: impressions ? clicks / impressions : 0,
    cpc: clicks ? Math.round(spend / clicks) : 0,
    costPerBooking: bookings ? Math.round(spend / bookings) : 0,
    bookingRate: clicks ? bookings / clicks : 0,
    roas: spend ? (bookings * avgBookingValue) / spend : 0,
  };
}

export function validateCampaign(c: Pick<AdCampaign, "dailyBudget" | "totalBudget" | "bid" | "bidModel" | "startsOn" | "endsOn">, s: Pick<AdsSettings, "minDailyBudget" | "reserveCpc" | "reserveCpb">): string[] {
  const e: string[] = [];
  if (c.dailyBudget < s.minDailyBudget) e.push("daily_budget_low");
  if (c.totalBudget < c.dailyBudget) e.push("total_below_daily");
  if (c.bid < (c.bidModel === "cpc" ? s.reserveCpc : s.reserveCpb)) e.push("bid_below_reserve");
  if (c.endsOn < c.startsOn) e.push("bad_dates");
  return e;
}

/** A live campaign as an auction bidder (QS from its own history; relevance assumed 0.8 outside a query). */
export const bidderOf = (a: Pick<AdCampaign, "id" | "bidModel" | "bid" | "stats" | "rating">, s: Pick<AdsSettings, "qsWeights">, relevance = 0.8): Bidder => ({
  id: a.id,
  bidModel: a.bidModel,
  bid: a.bid,
  qs: qualityScore({ impressions: a.stats.impressions, clicks: a.stats.clicks, bookings: a.stats.bookings, rating: a.rating, relevance }, s),
  bookingRate: a.stats.clicks ? a.stats.bookings / a.stats.clicks : 0.1,
});
