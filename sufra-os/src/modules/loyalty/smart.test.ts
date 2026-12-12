import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { Member, Reward } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import { churnRisk, nextBestOffer, optimalSendHour, rewardLift, suggestThresholds } from "./smart";

const S = DEFAULT_SETTINGS.smart;
const NOW = "2026-12-12T12:00:00.000Z";
const day = 86_400_000;
const visits = (gapDays: number, n: number, lastDaysAgo: number, spend = 300, cats = ["cat-coffee"]): Member["visits"] =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(Date.parse(NOW) - (lastDaysAgo + (n - 1 - i) * gapDays) * day).toISOString(), spend: major(spend), branchId: "b", restaurantId: "r", categories: cats }));

describe("churn risk", () => {
  it("a weekly regular seen yesterday is low risk; gone 5 weeks is high", () => {
    expect(churnRisk({ visits: visits(7, 10, 1) }, NOW, S).band).toBe("low");
    const gone = churnRisk({ visits: visits(7, 10, 35) }, NOW, S);
    expect(gone.band).toBe("high");
    expect(gone.reasons).toContain("overdue");
  });
  it("relative to the member's own cadence", () => {
    const monthly = churnRisk({ visits: visits(30, 6, 25) }, NOW, S).score;
    const weekly = churnRisk({ visits: visits(7, 6, 25) }, NOW, S).score;
    expect(weekly).toBeGreaterThan(monthly);
  });
  it("bad last rating, falling spend and grace raise it", () => {
    const v = visits(10, 8, 5);
    const base = churnRisk({ visits: v }, NOW, S).score;
    const rated = churnRisk({ visits: v.map((x, i) => (i === v.length - 1 ? { ...x, rating: 1 } : x)) }, NOW, S);
    expect(rated.score).toBeGreaterThan(base);
    expect(rated.reasons).toContain("bad_rating");
    const cheaper = churnRisk({ visits: v.map((x, i) => (i >= v.length - 3 ? { ...x, spend: major(50) } : x)) }, NOW, S);
    expect(cheaper.reasons).toContain("lower_spend");
    expect(churnRisk({ visits: v }, NOW, S, { inGrace: true }).score).toBe(base + 5);
    expect(churnRisk({ visits: [] }, NOW, S).reasons).toEqual(["no_visits"]);
  });
});

describe("next best offer", () => {
  const reward = (id: string, x: Partial<Reward> = {}): Reward => ({ id, name: { ar: id, en: id }, cost: 100, kind: "amount", value: 0, itemId: null, stock: null, perCustomerLimit: null, tierIds: [], active: true, ...x });
  const opts = [
    { reward: reward("coffee"), cost: major(15), categories: ["cat-coffee"], baseUplift: 0.2 },
    { reward: reward("grill"), cost: major(15), categories: ["cat-grills"], baseUplift: 0.2 },
    { reward: reward("big"), cost: major(200), categories: [], baseUplift: 0.5 },
    { reward: reward("vip", { tierIds: ["platinum"] }), cost: 0, categories: [], baseUplift: 0.4 },
  ];
  it("prefers the guest's favourite category, skips too-expensive and tier-locked offers", () => {
    const r = nextBestOffer({ visits: visits(7, 6, 3) }, "gold", 20, opts, S);
    expect(r[0].rewardId).toBe("coffee");
    expect(r[0].why).toContain("loves_category");
    expect(r.map((x) => x.rewardId)).not.toContain("big");
    expect(r.map((x) => x.rewardId)).not.toContain("vip");
    expect(nextBestOffer({ visits: visits(7, 6, 3) }, "platinum", 20, opts, S).map((x) => x.rewardId)).toContain("vip");
  });
  it("higher churn → higher expected value (more to win back)", () => {
    const low = nextBestOffer({ visits: visits(7, 6, 3) }, "gold", 0, opts, S)[0].expectedValue;
    const high = nextBestOffer({ visits: visits(7, 6, 3) }, "gold", 90, opts, S)[0].expectedValue;
    expect(high).toBeGreaterThan(low);
  });
});

describe("send time", () => {
  it("uses opens and the hour before visits, inside 10–21", () => {
    expect(optimalSendHour({ openHours: [13, 13, 13, 13], visits: [] }, S)).toBe(13);
    expect(optimalSendHour({ openHours: [], visits: [] }, S)).toBe(19);
    expect(optimalSendHour({ openHours: [3, 3, 3, 3, 3, 3], visits: [] }, S)).toBeGreaterThanOrEqual(10);
    // dinner visits at 21:00 Cairo (19:00Z) → message at 20
    const v = Array.from({ length: 8 }, (_, i) => ({ at: `2026-11-0${i + 1}T19:00:00Z`, spend: 1, branchId: "", restaurantId: "", categories: [] }));
    expect(optimalSendHour({ openHours: [], visits: v }, S)).toBe(20);
  });
});

describe("reward cost vs lift", () => {
  it("keep / tune / stop / need data", () => {
    const base = { treatedRevenue: major(100_000), treatedMembers: 100, holdoutRevenue: major(8_000), holdoutMembers: 40, rewardCost: major(5_000), marginPct: 65 };
    const keep = rewardLift(base, S);
    expect(keep.incrementalRevenue).toBe(major(80_000));
    expect(keep.profit).toBe(major(80_000 * 0.65 - 5_000));
    expect(keep.verdict).toBe("keep");
    expect(rewardLift({ ...base, rewardCost: major(40_000) }, S).verdict).toBe("tune");
    expect(rewardLift({ ...base, rewardCost: major(80_000) }, S).verdict).toBe("stop");
    expect(rewardLift({ ...base, holdoutMembers: 10 }, S).verdict).toBe("need_data");
  });
});

describe("tier threshold suggestion", () => {
  it("defaults on thin data, percentiles otherwise, strictly increasing", () => {
    expect(suggestThresholds([1, 2, 3])).toEqual([0, 500, 1500, 4000]);
    const t = suggestThresholds(Array.from({ length: 100 }, (_, i) => (i + 1) * 50));
    expect(t[0]).toBe(0);
    expect(t[1]).toBeLessThan(t[2]);
    expect(t[2]).toBeLessThan(t[3]);
    expect(t[1]).toBe(3050);
  });
});
