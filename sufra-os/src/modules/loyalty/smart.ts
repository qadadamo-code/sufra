/**
 * Smart layer (pure, explainable): churn-risk score, next-best-offer, optimal send time, reward cost vs lift and tier
 * threshold suggestions. Budget pacing and bid suggestions live in ads.ts. Spec §7.
 */
import type { Units } from "@/lib/money";
import type { GrowthSettings, Member, Reward, TierId } from "@/data/loyaltyTypes";
import { cairoParts, DAY_MS } from "./time";

export interface Churn {
  score: number;
  band: "low" | "medium" | "high";
  reasons: string[];
}

/**
 * 0–100. Mainly recency relative to the member's own cadence (a weekly guest gone 3 weeks is worse than a monthly
 * guest gone 3 weeks), plus a falling visit trend, falling spend, a bad last rating and being in tier grace.
 */
export function churnRisk(m: Pick<Member, "visits">, now: string, s: GrowthSettings["smart"], extra: { inGrace?: boolean } = {}): Churn {
  const v = [...m.visits].sort((a, b) => a.at.localeCompare(b.at));
  const t = Date.parse(now);
  if (!v.length) return { score: 50, band: "medium", reasons: ["no_visits"] };
  const reasons: string[] = [];
  const gaps = v.slice(1).map((x, i) => (Date.parse(x.at) - Date.parse(v[i].at)) / DAY_MS);
  const cadence = gaps.length ? Math.max(3, gaps.reduce((a, g) => a + g, 0) / gaps.length) : 30;
  const since = (t - Date.parse(v[v.length - 1].at)) / DAY_MS;
  const ratio = since / cadence;
  let score = Math.min(70, Math.max(0, (ratio - 0.8) * 30));
  if (ratio > 1.5) reasons.push("overdue");
  // trend: visits in the last 90 days vs the 90 before
  const recent = v.filter((x) => t - Date.parse(x.at) <= 90 * DAY_MS).length;
  const before = v.filter((x) => t - Date.parse(x.at) > 90 * DAY_MS && t - Date.parse(x.at) <= 180 * DAY_MS).length;
  if (before >= 2 && recent < before) {
    score += Math.min(15, ((before - recent) / before) * 15);
    reasons.push("fewer_visits");
  }
  // spend trend: last 3 vs earlier average
  if (v.length >= 6) {
    const avg = (xs: typeof v) => xs.reduce((a, x) => a + x.spend, 0) / xs.length;
    if (avg(v.slice(-3)) < avg(v.slice(0, -3)) * 0.75) {
      score += 8;
      reasons.push("lower_spend");
    }
  }
  const lastRating = [...v].reverse().find((x) => typeof x.rating === "number")?.rating;
  if (lastRating !== undefined && lastRating <= 2) {
    score += 12;
    reasons.push("bad_rating");
  }
  if (extra.inGrace) {
    score += 5;
    reasons.push("tier_grace");
  }
  score = Math.round(Math.max(0, Math.min(100, score)));
  return { score, band: score >= s.churnHighAt ? "high" : score >= s.churnMediumAt ? "medium" : "low", reasons };
}

export interface OfferOption {
  reward: Reward;
  /** cost to the restaurant when used */
  cost: Units;
  /** categories the offer is about (affinity) */
  categories: string[];
  /** baseline probability the offer brings the guest back, 0..1 */
  baseUplift: number;
}

export interface Nbo {
  rewardId: string;
  expectedValue: Units;
  why: string[];
}

/**
 * Next-best-offer: expected value = P(return | offer) × expected bill − P(use) × cost. Uplift grows with churn risk
 * (more to win back) and category affinity; offers costing more than `nboMaxCostPct` of the average bill are skipped.
 */
export function nextBestOffer(m: Pick<Member, "visits">, tierId: TierId, churn: number, options: OfferOption[], s: GrowthSettings["smart"]): Nbo[] {
  const avgBill = m.visits.length ? m.visits.reduce((a, v) => a + v.spend, 0) / m.visits.length : 0;
  const counts = new Map<string, number>();
  for (const v of m.visits) for (const c of v.categories) counts.set(c, (counts.get(c) ?? 0) + 1);
  const total = [...counts.values()].reduce((a, x) => a + x, 0) || 1;
  return options
    .filter((o) => o.reward.active && (!o.reward.tierIds.length || o.reward.tierIds.includes(tierId)))
    .filter((o) => avgBill === 0 || o.cost <= (avgBill * s.nboMaxCostPct) / 100 || o.cost === 0)
    .map((o) => {
      const affinity = o.categories.reduce((a, c) => a + (counts.get(c) ?? 0), 0) / total;
      const p = Math.min(0.9, o.baseUplift * (1 + churn / 100) * (1 + affinity));
      const ev = Math.round(p * avgBill - p * o.cost);
      const why = [affinity > 0.3 ? "loves_category" : "", churn >= s.churnHighAt ? "win_back" : "", o.cost === 0 ? "free_for_you" : ""].filter(Boolean);
      return { rewardId: o.reward.id, expectedValue: ev, why };
    })
    .sort((a, b) => b.expectedValue - a.expectedValue);
}

/**
 * Optimal send hour (Cairo, 10–21): the member's most frequent open/visit hour with a Bayesian prior on
 * `sendTimePrior`, moved one hour earlier than the visit habit so the message lands before they decide.
 */
export function optimalSendHour(m: Pick<Member, "openHours" | "visits">, s: GrowthSettings["smart"]): number {
  const score = new Array(24).fill(0);
  for (let h = 0; h < 24; h++) score[h] = Math.exp(-((h - s.sendTimePrior) ** 2) / 8) * 1.5; // prior
  for (const h of m.openHours) if (h >= 0 && h < 24) score[h] += 2;
  for (const v of m.visits) {
    const h = (cairoParts(v.at).hour + 23) % 24;
    score[h] += 1;
  }
  let best = s.sendTimePrior;
  for (let h = 10; h <= 21; h++) if (score[h] > score[best] || best < 10 || best > 21) best = h;
  return best;
}

export interface Lift {
  treatedPerMember: Units;
  holdoutPerMember: Units;
  incrementalRevenue: Units;
  rewardCost: Units;
  profit: Units;
  roi: number;
  verdict: "keep" | "tune" | "stop" | "need_data";
}

/** Reward cost vs lift: is the program paying for itself? (treatment vs holdout members) */
export function rewardLift(input: { treatedRevenue: Units; treatedMembers: number; holdoutRevenue: Units; holdoutMembers: number; rewardCost: Units; marginPct: number }, s: GrowthSettings["smart"]): Lift {
  const tpm = input.treatedMembers ? input.treatedRevenue / input.treatedMembers : 0;
  const hpm = input.holdoutMembers ? input.holdoutRevenue / input.holdoutMembers : 0;
  const incrementalRevenue = Math.round((tpm - hpm) * input.treatedMembers);
  const profit = Math.round((incrementalRevenue * input.marginPct) / 100) - input.rewardCost;
  const roi = input.rewardCost > 0 ? profit / input.rewardCost : 0;
  const verdict = input.treatedMembers < s.liftMinSample || input.holdoutMembers < s.liftMinSample ? "need_data" : roi >= 0.5 ? "keep" : roi >= 0 ? "tune" : "stop";
  return { treatedPerMember: Math.round(tpm), holdoutPerMember: Math.round(hpm), incrementalRevenue, rewardCost: input.rewardCost, profit, roi, verdict };
}

/** Tier thresholds at the top 40 / 15 / 4 % of the qualifying-value distribution (rounded to 50). */
export function suggestThresholds(values: number[]): [number, number, number, number] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (v.length < 10) return [0, 500, 1500, 4000];
  const q = (p: number) => Math.max(50, Math.round(v[Math.min(v.length - 1, Math.floor(p * v.length))] / 50) * 50);
  const a = q(0.6);
  const b = Math.max(a + 50, q(0.85));
  const c = Math.max(b + 50, q(0.96));
  return [0, a, b, c];
}
