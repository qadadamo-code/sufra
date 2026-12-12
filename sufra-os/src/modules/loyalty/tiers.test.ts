import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { TierSettings } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS, DEFAULT_TIERS } from "./settings";
import { evaluateTier, freeDelivery, progress, qualifyingValue, reviewDue, streak, surpriseGift, tierForValue, unlockedAchievements, validateTiers, weekKey } from "./tiers";

const S: TierSettings = DEFAULT_SETTINGS.tiers;
const NOW = new Date("2026-12-12T10:00:00Z");

describe("tier calculation", () => {
  it("thresholds must start at 0 and increase", () => {
    expect(validateTiers(DEFAULT_TIERS)).toBeNull();
    expect(validateTiers([{ ...DEFAULT_TIERS[0], threshold: 10 }])).toBe("first_tier_must_start_at_0");
    expect(validateTiers([DEFAULT_TIERS[0], { ...DEFAULT_TIERS[1], threshold: 0 }])).toBe("thresholds_must_increase");
  });
  it("maps value to bronze/silver/gold/platinum", () => {
    expect([0, 499, 500, 1499, 1500, 3999, 4000, 99999].map((v) => tierForValue(v, S).id)).toEqual(["bronze", "bronze", "silver", "silver", "gold", "gold", "platinum", "platinum"]);
  });
  it("qualification windows: rolling 12m, calendar year, lifetime; metrics", () => {
    const ev = [
      { at: "2025-11-01T10:00:00Z", points: 300, spend: major(3000), visit: true },
      { at: "2026-01-05T10:00:00Z", points: 200, spend: major(2000), visit: true },
      { at: "2026-12-01T10:00:00Z", points: 100, spend: major(1000), visit: true },
    ];
    expect(qualifyingValue(ev, { metric: "points", window: "lifetime" }, NOW)).toBe(600);
    expect(qualifyingValue(ev, { metric: "points", window: "rolling_12m" }, NOW)).toBe(300);
    expect(qualifyingValue(ev, { metric: "points", window: "calendar_year" }, NOW)).toBe(300);
    expect(qualifyingValue(ev, { metric: "visits", window: "lifetime" }, NOW)).toBe(3);
    expect(qualifyingValue(ev, { metric: "spend", window: "rolling_12m" }, NOW)).toBe(major(3000));
  });
  it("upgrades instantly, even outside a review", () => {
    expect(evaluateTier({ tierId: "silver", graceUntil: null }, 1600, S, NOW, false)).toMatchObject({ tierId: "gold", change: "up" });
    expect(evaluateTier(null, 4200, S, NOW)).toMatchObject({ tierId: "platinum", change: "up" });
  });
  it("soft landing: grace first, keep tier during grace, then drop at most one tier", () => {
    const a = evaluateTier({ tierId: "platinum", graceUntil: null }, 100, S, NOW);
    expect(a.change).toBe("grace");
    expect(a.tierId).toBe("platinum");
    expect(a.graceUntil).toBe("2027-03-12T10:00:00.000Z");
    const b = evaluateTier({ tierId: "platinum", graceUntil: a.graceUntil }, 100, S, new Date("2027-02-01T00:00:00Z"));
    expect(b).toMatchObject({ tierId: "platinum", change: "grace" });
    const c = evaluateTier({ tierId: "platinum", graceUntil: a.graceUntil }, 100, S, new Date("2027-04-01T00:00:00Z"));
    expect(c).toMatchObject({ tierId: "gold", change: "down", qualifiesFor: "bronze" });
  });
  it("no soft landing drops straight to the qualifying tier; earns never downgrade", () => {
    expect(evaluateTier({ tierId: "platinum", graceUntil: null }, 100, { ...S, softLanding: false }, NOW).tierId).toBe("bronze");
    expect(evaluateTier({ tierId: "gold", graceUntil: null }, 10, S, NOW, false)).toMatchObject({ tierId: "gold", change: "hold" });
  });
  it("max drop of 2 tiers", () => {
    expect(evaluateTier({ tierId: "platinum", graceUntil: "2026-01-01T00:00:00Z" }, 0, { ...S, maxDropTiers: 2 }, NOW).tierId).toBe("silver");
  });
  it("review cadence", () => {
    expect(reviewDue(null, "monthly", NOW)).toBe(true);
    expect(reviewDue("2026-12-01T10:00:00Z", "monthly", NOW)).toBe(false);
    expect(reviewDue("2026-11-20T10:00:00Z", "monthly", NOW)).toBe(true);
    expect(reviewDue("2026-10-20T10:00:00Z", "quarterly", NOW)).toBe(false);
  });
  it("progress to next with nudge", () => {
    expect(progress(1300, S)).toMatchObject({ pct: 80, missing: 200, nudge: true });
    expect(progress(1300, S).next?.id).toBe("gold");
    expect(progress(5000, S)).toMatchObject({ pct: 100, next: null });
    // a member kept in gold by grace sees progress to platinum
    expect(progress(200, S, "gold").next?.id).toBe("platinum");
  });
});

describe("perks", () => {
  it("free delivery by tier and basket", () => {
    expect(freeDelivery("platinum", major(10), S)).toBe(true);
    expect(freeDelivery("gold", major(299), S)).toBe(false);
    expect(freeDelivery("gold", major(300), S)).toBe(true);
    expect(freeDelivery("silver", major(1000), S)).toBe(false);
  });
  it("surprise gifts: deterministic, tier-gated and within the monthly budget", () => {
    const base = { customerId: "c", tierId: "gold" as const, giftCost: major(40), spentThisMonth: 0 };
    const hits = Array.from({ length: 2000 }, (_, i) => surpriseGift({ ...base, visitId: `v${i}` }, S)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(60);
    expect(hits).toBeLessThan(140);
    expect(surpriseGift({ ...base, visitId: "v1" }, S)).toBe(surpriseGift({ ...base, visitId: "v1" }, S));
    expect(Array.from({ length: 500 }, (_, i) => surpriseGift({ ...base, tierId: "bronze", visitId: `v${i}` }, S)).some(Boolean)).toBe(false);
    expect(Array.from({ length: 500 }, (_, i) => surpriseGift({ ...base, spentThisMonth: major(1990), visitId: `v${i}` }, S)).some(Boolean)).toBe(false);
  });
});

describe("streaks & achievements", () => {
  it("Cairo weeks start on Saturday", () => {
    expect(weekKey("2026-12-12T10:00:00Z")).toBe("2026-12-12"); // Saturday
    expect(weekKey("2026-12-11T10:00:00Z")).toBe("2026-12-05"); // Friday
  });
  it("counts consecutive weeks; current week does not break; freeze bridges one gap", () => {
    const visits = ["2026-11-14", "2026-11-21", "2026-11-28", "2026-12-05"].map((d) => `${d}T10:00:00Z`);
    expect(streak(visits, NOW, 0)).toMatchObject({ current: 4, safeThisWeek: false, atRisk: true });
    expect(streak([...visits, "2026-12-12T09:00:00Z"], NOW, 0)).toMatchObject({ current: 5, safeThisWeek: true, atRisk: false });
    const gap = ["2026-11-07", "2026-11-14", "2026-11-28", "2026-12-05"].map((d) => `${d}T10:00:00Z`);
    expect(streak(gap, NOW, 0).current).toBe(2);
    expect(streak(gap, NOW, 1)).toMatchObject({ current: 4, freezesUsed: 1 });
    expect(streak(gap, NOW, 0).best).toBe(2);
  });
  it("unlocks achievements", () => {
    const visits = Array.from({ length: 6 }, (_, i) => ({ at: `2026-11-0${i + 1}T21:30:00Z`, branchId: `b${i % 3}`, restaurantId: i < 4 ? "r1" : `r${i}`, categories: [`c${i}`] }));
    const got = unlockedAchievements({ visits, referrals: 1, tierId: "gold", streakBest: 4 });
    expect(got).toEqual(expect.arrayContaining(["first_visit", "regular", "branches", "explorer", "streak4", "foodie", "referrer", "gold", "night_owl"]));
    expect(got).not.toContain("family");
    expect(got).not.toContain("early_bird");
  });
});
