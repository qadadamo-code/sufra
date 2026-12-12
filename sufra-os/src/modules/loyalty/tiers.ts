/**
 * Belonging tiers (pure): برونزي / فضي / ذهبي / بلاتيني with qualification windows, instant upgrade, soft landing on
 * downgrade (grace + max drop), perks, surprise gifts within a budget, weekly visit streaks with freezes, achievements
 * and the progress-to-next nudge. Spec §2.
 */
import type { Units } from "@/lib/money";
import type { MemberTier, TierDef, TierId, TierSettings } from "@/data/loyaltyTypes";
import { addDays, cairoParts, DAY_MS, unit } from "./time";

export interface QualEvent {
  at: string;
  points: number;
  spend: Units;
  visit: boolean;
}

export const sortedTiers = (s: Pick<TierSettings, "tiers">) => [...s.tiers].sort((a, b) => a.threshold - b.threshold);

export function validateTiers(tiers: TierDef[]): string | null {
  const t = [...tiers].sort((a, b) => a.threshold - b.threshold);
  if (!t.length || t[0].threshold !== 0) return "first_tier_must_start_at_0";
  for (let i = 1; i < t.length; i++) if (t[i].threshold <= t[i - 1].threshold) return "thresholds_must_increase";
  return null;
}

/** Start of the qualification window at `now` (Cairo dates). */
export function windowStart(window: TierSettings["window"], now: Date): number {
  if (window === "lifetime") return -Infinity;
  const p = cairoParts(now);
  if (window === "calendar_year") return Date.UTC(p.y, 0, 1) - 2 * 3_600_000; // Cairo midnight ≈ UTC−2/−3, err early
  return now.getTime() - 365 * DAY_MS;
}

/** Qualifying value of the events inside the window. */
export function qualifyingValue(events: QualEvent[], s: Pick<TierSettings, "metric" | "window">, now: Date): number {
  const from = windowStart(s.window, now);
  const inWin = events.filter((e) => Date.parse(e.at) >= from && Date.parse(e.at) <= now.getTime());
  if (s.metric === "points") return inWin.reduce((a, e) => a + Math.max(0, e.points), 0);
  if (s.metric === "spend") return inWin.reduce((a, e) => a + e.spend, 0);
  return inWin.filter((e) => e.visit).length;
}

export const tierForValue = (value: number, s: Pick<TierSettings, "tiers">): TierDef => {
  const t = sortedTiers(s);
  let hit = t[0];
  for (const x of t) if (value >= x.threshold) hit = x;
  return hit;
};

export type TierChange = "up" | "down" | "hold" | "grace";

export interface TierEval {
  tierId: TierId;
  change: TierChange;
  graceUntil: string | null;
  qualifiesFor: TierId;
}

/**
 * Evaluate a member's tier. Upgrades are instant. A member below their tier keeps it during grace (soft landing),
 * then drops at most `maxDropTiers` levels per review. Without soft landing they drop straight to what they qualify for.
 * `review` = false (an earn, not the periodic review) never downgrades.
 */
export function evaluateTier(current: Pick<MemberTier, "tierId" | "graceUntil"> | null, value: number, s: TierSettings, now: Date, review = true): TierEval {
  const order = sortedTiers(s).map((t) => t.id);
  const q = tierForValue(value, s).id;
  if (!current) return { tierId: q, change: "up", graceUntil: null, qualifiesFor: q };
  const ci = order.indexOf(current.tierId);
  const qi = order.indexOf(q);
  if (qi > ci) return { tierId: q, change: "up", graceUntil: null, qualifiesFor: q };
  if (qi === ci) return { tierId: current.tierId, change: "hold", graceUntil: null, qualifiesFor: q };
  // below current tier
  if (!review) return { tierId: current.tierId, change: "hold", graceUntil: current.graceUntil, qualifiesFor: q };
  if (!s.softLanding) return { tierId: q, change: "down", graceUntil: null, qualifiesFor: q };
  if (!current.graceUntil) return { tierId: current.tierId, change: "grace", graceUntil: addDays(now.toISOString(), s.graceDays), qualifiesFor: q };
  if (Date.parse(current.graceUntil) > now.getTime()) return { tierId: current.tierId, change: "grace", graceUntil: current.graceUntil, qualifiesFor: q };
  const drop = Math.max(qi, ci - Math.max(1, s.maxDropTiers));
  return { tierId: order[drop], change: "down", graceUntil: null, qualifiesFor: q };
}

/** Is a periodic review due? */
export function reviewDue(lastReviewAt: string | null, cadence: TierSettings["reviewCadence"], now: Date): boolean {
  if (!lastReviewAt) return true;
  const a = cairoParts(lastReviewAt);
  const b = cairoParts(now);
  const months = (b.y - a.y) * 12 + (b.m - a.m);
  return months >= (cadence === "monthly" ? 1 : 3);
}

export interface Progress {
  current: TierDef;
  next: TierDef | null;
  pct: number;
  missing: number;
  nudge: boolean;
}

export function progress(value: number, s: TierSettings, currentId?: TierId): Progress {
  const t = sortedTiers(s);
  const current = currentId ? t.find((x) => x.id === currentId) ?? tierForValue(value, s) : tierForValue(value, s);
  const next = t.find((x) => x.threshold > Math.max(value, current.threshold)) ?? null;
  if (!next) return { current, next: null, pct: 100, missing: 0, nudge: false };
  const span = next.threshold - current.threshold;
  const pct = span > 0 ? Math.max(0, Math.min(99, Math.floor(((value - current.threshold) / span) * 100))) : 0;
  return { current, next, pct, missing: Math.max(0, next.threshold - value), nudge: pct >= s.nudgeAtPct };
}

export const perksFor = (tierId: TierId, s: Pick<TierSettings, "tiers">) => s.tiers.find((t) => t.id === tierId)?.perks ?? null;

/** Free delivery for this tier on this basket? */
export function freeDelivery(tierId: TierId, basket: Units, s: Pick<TierSettings, "tiers">): boolean {
  const p = perksFor(tierId, s);
  return !!p && p.freeDeliveryMinSpend !== null && basket >= p.freeDeliveryMinSpend;
}

/** Surprise gift on a visit: deterministic draw, tier must allow it, monthly budget must cover the gift. */
export function surpriseGift(input: { customerId: string; visitId: string; tierId: TierId; giftCost: Units; spentThisMonth: Units }, s: TierSettings): boolean {
  if (!perksFor(input.tierId, s)?.surpriseGifts) return false;
  if (input.spentThisMonth + input.giftCost > s.surpriseMonthlyBudget) return false;
  return unit(`${input.customerId}:${input.visitId}`) * 100 < s.surpriseChancePct;
}

/* ───────────── streaks ───────────── */

/** Cairo week key: the Saturday that starts the week. */
export function weekKey(at: string): string {
  const p = cairoParts(at);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  d.setUTCDate(d.getUTCDate() - ((p.weekday + 1) % 7));
  return d.toISOString().slice(0, 10);
}

export interface Streak {
  current: number;
  best: number;
  freezesUsed: number;
  /** this week already has a visit */
  safeThisWeek: boolean;
  atRisk: boolean;
}

/**
 * Weekly visit streak. A missed week is bridged by a freeze token (`freezePerMonth` per Cairo month of the missed week).
 * The current (unfinished) week never breaks the streak.
 */
export function streak(visits: string[], now: Date, freezePerMonth: number): Streak {
  const weeks = new Set(visits.filter((v) => Date.parse(v) <= now.getTime()).map(weekKey));
  const thisWeek = weekKey(now.toISOString());
  const safeThisWeek = weeks.has(thisWeek);
  const usedPerMonth = new Map<string, number>();
  let current = 0;
  let freezesUsed = 0;
  let w = new Date(`${thisWeek}T00:00:00Z`);
  if (!safeThisWeek) w = new Date(w.getTime() - 7 * DAY_MS);
  // walk back
  for (let i = 0; i < 520; i++) {
    const k = w.toISOString().slice(0, 10);
    if (weeks.has(k)) current++;
    else {
      const month = k.slice(0, 7);
      const used = usedPerMonth.get(month) ?? 0;
      if (current > 0 && used < freezePerMonth && weeks.has(new Date(w.getTime() - 7 * DAY_MS).toISOString().slice(0, 10))) {
        usedPerMonth.set(month, used + 1);
        freezesUsed++;
      } else break;
    }
    w = new Date(w.getTime() - 7 * DAY_MS);
  }
  // best streak (no freezes) over history
  const sorted = [...weeks].sort();
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const k of sorted) {
    const t = Date.parse(`${k}T00:00:00Z`);
    run = prev !== null && t - prev === 7 * DAY_MS ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return { current, best: Math.max(best, current), freezesUsed, safeThisWeek, atRisk: current > 0 && !safeThisWeek };
}

/* ───────────── achievements ───────────── */

export interface AchievementInput {
  visits: { at: string; branchId: string; restaurantId: string; categories: string[] }[];
  referrals: number;
  tierId: TierId;
  streakBest: number;
}

export const ACHIEVEMENTS: { id: string; name: { ar: string; en: string }; icon: string; test: (x: AchievementInput) => boolean }[] = [
  { id: "first_visit", name: { ar: "أول زيارة", en: "First visit" }, icon: "👋", test: (x) => x.visits.length >= 1 },
  { id: "regular", name: { ar: "زبون دايم (٥ زيارات)", en: "Regular (5 visits)" }, icon: "⭐", test: (x) => x.visits.length >= 5 },
  { id: "family", name: { ar: "من أهل البيت (٢٠ زيارة)", en: "Family (20 visits)" }, icon: "🏠", test: (x) => x.visits.length >= 20 },
  { id: "branches", name: { ar: "لفّ ٣ فروع", en: "Visited 3 branches" }, icon: "🧭", test: (x) => new Set(x.visits.map((v) => v.branchId)).size >= 3 },
  { id: "explorer", name: { ar: "مستكشف شبكة سُفرة", en: "Sufra network explorer" }, icon: "🗺️", test: (x) => new Set(x.visits.map((v) => v.restaurantId)).size >= 3 },
  { id: "streak4", name: { ar: "٤ أسابيع ورا بعض", en: "4-week streak" }, icon: "🔥", test: (x) => x.streakBest >= 4 },
  { id: "foodie", name: { ar: "جرّب ٥ أقسام", en: "Tried 5 categories" }, icon: "🍽️", test: (x) => new Set(x.visits.flatMap((v) => v.categories)).size >= 5 },
  { id: "referrer", name: { ar: "جاب صاحبه", en: "Brought a friend" }, icon: "🤝", test: (x) => x.referrals >= 1 },
  { id: "gold", name: { ar: "وصل الذهبي", en: "Reached gold" }, icon: "🥇", test: (x) => x.tierId === "gold" || x.tierId === "platinum" },
  { id: "night_owl", name: { ar: "سهران (بعد ١١ بالليل)", en: "Night owl (after 11pm)" }, icon: "🦉", test: (x) => x.visits.some((v) => cairoParts(v.at).hour >= 23 || cairoParts(v.at).hour < 3) },
  { id: "early_bird", name: { ar: "فطار بدري (قبل ٩)", en: "Early bird (before 9am)" }, icon: "🌅", test: (x) => x.visits.some((v) => { const h = cairoParts(v.at).hour; return h >= 5 && h < 9; }) },
];

export const unlockedAchievements = (x: AchievementInput) => ACHIEVEMENTS.filter((a) => a.test(x)).map((a) => a.id);
