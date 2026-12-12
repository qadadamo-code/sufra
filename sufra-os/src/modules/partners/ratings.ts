/**
 * Two-way ratings — only after a real, received transaction; blind until both sides rate or the window ends. Pure.
 */
import type { PartnerRef, PlatformPolicy, TrustRating, TrustTxn } from "@/data/partnerTypes";
import { isParty, sameRef } from "./disputes";

export class RatingError extends Error {}

export const RATING_TAGS: Record<string, { ar: string; en: string }> = {
  on_time: { ar: "في الميعاد", en: "On time" },
  quality: { ar: "جودة ممتازة", en: "Great quality" },
  packaging: { ar: "تغليف كويس", en: "Good packaging" },
  polite: { ar: "تعامل محترم", en: "Polite" },
  late: { ar: "اتأخر", en: "Late" },
  short: { ar: "ناقص", en: "Short" },
  rude: { ar: "تعامل وحش", en: "Rude" },
  paid_fast: { ar: "دفع بسرعة", en: "Paid fast" },
  easy_receiving: { ar: "استلام سهل", en: "Easy receiving" },
};

export function canRate(t: TrustTxn, from: PartnerRef, to: PartnerRef, existing: TrustRating[], policy: PlatformPolicy, now: string): { ok: true } | { ok: false; why: string } {
  if (!t.receipt || !["received", "closed", "disputed"].includes(t.status)) return { ok: false, why: "not received" };
  if (!isParty(t, from) || !isParty(t, to)) return { ok: false, why: "not a party" };
  if (sameRef(from, to)) return { ok: false, why: "self" };
  if (existing.some((r) => r.txnId === t.id && sameRef(r.from, from) && sameRef(r.to, to))) return { ok: false, why: "already rated" };
  if (Date.parse(now) - Date.parse(t.receipt.at) > policy.trust.ratingWindowDays * 86_400_000) return { ok: false, why: "window closed" };
  return { ok: true };
}

export function rate(t: TrustTxn, x: { id: string; from: PartnerRef; to: PartnerRef; stars: number; tags: string[]; comment: string }, existing: TrustRating[], policy: PlatformPolicy, now: string): TrustRating[] {
  const c = canRate(t, x.from, x.to, existing, policy, now);
  if (!c.ok) throw new RatingError(c.why);
  if (!Number.isInteger(x.stars) || x.stars < 1 || x.stars > 5) throw new RatingError("stars must be 1–5");
  const r: TrustRating = { id: x.id, txnId: t.id, from: x.from, to: x.to, stars: x.stars, tags: x.tags.filter((g) => g in RATING_TAGS), comment: x.comment.slice(0, 500), at: now, revealedAt: policy.trust.blindRatings ? null : now };
  return reveal([r, ...existing], t, policy, now);
}

/** reveal a transaction's ratings when both sides rated each other, or the window has passed */
export function reveal(all: TrustRating[], t: TrustTxn, policy: PlatformPolicy, now: string): TrustRating[] {
  const mine = all.filter((r) => r.txnId === t.id && !r.revealedAt);
  if (!mine.length) return all;
  const windowOver = !!t.receipt && Date.parse(now) - Date.parse(t.receipt.at) > policy.trust.ratingWindowDays * 86_400_000;
  const ids = new Set(
    mine
      .filter((r) => windowOver || all.some((o) => o.txnId === t.id && sameRef(o.from, r.to) && sameRef(o.to, r.from)))
      .map((r) => r.id),
  );
  return ids.size ? all.map((r) => (ids.has(r.id) ? { ...r, revealedAt: now } : r)) : all;
}

export interface RatingSummary {
  /** Bayesian average (prior 4.5 × 5 ratings), null under the minimum count */
  average: number | null;
  raw: number | null;
  count: number;
  hidden: number;
  dist: [number, number, number, number, number];
  topTags: string[];
}

export function summarize(all: TrustRating[], to: PartnerRef, policy: PlatformPolicy): RatingSummary {
  const mine = all.filter((r) => sameRef(r.to, to));
  const shown = mine.filter((r) => r.revealedAt);
  const dist: RatingSummary["dist"] = [0, 0, 0, 0, 0];
  const tags = new Map<string, number>();
  for (const r of shown) {
    dist[r.stars - 1]++;
    for (const g of r.tags) tags.set(g, (tags.get(g) ?? 0) + 1);
  }
  const sum = shown.reduce((s, r) => s + r.stars, 0);
  const n = shown.length;
  const bayes = n ? Math.round(((sum + 4.5 * 5) / (n + 5)) * 10) / 10 : null;
  return {
    average: n >= policy.trust.minRatingsToShow ? bayes : null,
    raw: n ? Math.round((sum / n) * 10) / 10 : null,
    count: n,
    hidden: mine.length - n,
    dist,
    topTags: [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g),
  };
}
