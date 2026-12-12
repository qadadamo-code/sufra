import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { PointsSettings, PointsTxn } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import {
  adjustNeedsApproval, applyCaps, BurnError, burnTxns, checkReward, computeEarn, dayPartMultiplier, eligibleSpend, expiryDue, inBirthdayWindow,
  lineMultiplier, planBurn, referralBonus, restoreBurn, reverseEarn, rewardValue, walletBalance, type EarnContext,
} from "./points";

const S: PointsSettings = { ...DEFAULT_SETTINGS.points, itemRules: [], dayParts: [], visitPoints: 0, firstOrderBonus: 0 };
const N = DEFAULT_SETTINGS.network;
// 2026-12-08 is a Tuesday; 12:00Z = 14:00 Cairo (UTC+2 in winter)
const AT = "2026-12-08T12:00:00.000Z";

const ctx = (x: Partial<EarnContext> = {}): EarnContext => ({
  restaurantId: "r1", branchId: "b1", customerId: "c1", checkId: "chk1", at: AT, channel: "dine_in",
  lines: [{ itemId: "i1", categoryId: "cat-grills", qty: 1, net: major(250) }],
  tierMultiplierBp: 10_000, birthday: null, birthdayUsedYear: null, isFirstOrder: false, inNetwork: false, history: [], ...x,
});

const txn = (x: Partial<PointsTxn>): PointsTxn => ({ id: "t", restaurantId: "r1", branchId: null, customerId: "c1", kind: "earn", wallet: "restaurant", points: 0, spend: 0, checkId: null, rule: "spend", at: AT, lockedUntil: null, expiresAt: null, ofTxnId: null, note: "", ...x });

describe("earning", () => {
  it("earns 1 point per EGP 10 of eligible spend, floored", () => {
    const e = computeEarn(ctx({ lines: [{ itemId: "i", categoryId: null, qty: 1, net: major(259.9) }] }), S, N);
    expect(e.restaurantPoints).toBe(25);
    expect(e.txns).toHaveLength(1);
  });
  it("excludes categories and negative lines", () => {
    const s = { ...S, excludedCategoryIds: ["cat-tobacco"] };
    expect(eligibleSpend([{ itemId: "a", categoryId: "cat-tobacco", qty: 1, net: major(100) }, { itemId: "b", categoryId: null, qty: 1, net: major(-5) }, { itemId: "c", categoryId: null, qty: 1, net: major(50) }], s)).toBe(major(50));
  });
  it("adds per-visit points once", () => {
    expect(computeEarn(ctx(), { ...S, visitPoints: 5 }, N).restaurantPoints).toBe(30);
  });
  it("per item flat points × qty and category multiplier on that line only", () => {
    const s: PointsSettings = { ...S, itemRules: [{ id: "a", targetType: "item", targetId: "latte", points: 3, active: true }, { id: "b", targetType: "category", targetId: "cat-coffee", multiplierBp: 20_000, active: true }] };
    const e = computeEarn(ctx({ lines: [{ itemId: "latte", categoryId: "cat-coffee", qty: 2, net: major(100) }, { itemId: "x", categoryId: null, qty: 1, net: major(100) }] }), s, N);
    // spend 200 → 20 base; coffee line ×2 adds 10; flat 3×2 = 6
    expect(e.restaurantPoints).toBe(36);
    expect(e.breakdown.find((b) => b.rule === "item")?.points).toBe(16);
  });
  it("highest line multiplier wins (no stacking)", () => {
    const s: PointsSettings = { ...S, itemRules: [{ id: "a", targetType: "category", targetId: "c", multiplierBp: 15_000, active: true }, { id: "b", targetType: "item", targetId: "i", multiplierBp: 30_000, active: true }] };
    expect(lineMultiplier({ itemId: "i", categoryId: "c", qty: 1, net: 1 }, s)).toBe(30_000);
  });
  it("day-part multiplier in Cairo time, past-midnight windows", () => {
    const s: PointsSettings = { ...S, dayParts: [{ id: "x", days: [2], from: "13:00", to: "15:00", multiplierBp: 20_000, active: true }, { id: "late", days: [1], from: "23:00", to: "02:00", multiplierBp: 15_000, active: true }] };
    expect(dayPartMultiplier(AT, s)).toBe(20_000); // Tue 14:00 Cairo
    expect(dayPartMultiplier("2026-12-08T14:00:00Z", s)).toBe(10_000); // 16:00 Cairo
    // Tue 00:30 Cairo belongs to Monday's 23:00–02:00 window
    expect(dayPartMultiplier("2026-12-07T22:30:00Z", s)).toBe(15_000);
    expect(computeEarn(ctx(), s, N).restaurantPoints).toBe(50);
  });
  it("birthday multiplier within the window, once a year, not stacked with day-part", () => {
    const s: PointsSettings = { ...S, birthdayMultiplierBp: 20_000, birthdayWindowDays: 3, dayParts: [{ id: "x", days: [], from: "00:00", to: "23:59", multiplierBp: 15_000, active: true }] };
    const e = computeEarn(ctx({ birthday: "1990-12-10" }), s, N);
    expect(e.restaurantPoints).toBe(50);
    expect(e.birthdayApplied).toBe(true);
    expect(computeEarn(ctx({ birthday: "1990-12-10", birthdayUsedYear: 2026 }), s, N).restaurantPoints).toBe(37);
    expect(inBirthdayWindow("1990-12-20", AT, 3)).toBe(false);
    expect(inBirthdayWindow("1992-02-29", "2027-02-28T10:00:00Z", 0)).toBe(true);
    expect(inBirthdayWindow("1990-01-01", "2026-12-30T10:00:00Z", 3)).toBe(true); // across new year
  });
  it("tier multiplier applies after the promo multiplier", () => {
    expect(computeEarn(ctx({ tierMultiplierBp: 15_000 }), S, N).restaurantPoints).toBe(37);
  });
  it("first-order bonus is a separate bonus txn and is not multiplied", () => {
    const e = computeEarn(ctx({ isFirstOrder: true, tierMultiplierBp: 20_000 }), { ...S, firstOrderBonus: 50 }, N);
    expect(e.restaurantPoints).toBe(100);
    expect(e.txns.map((t) => t.kind).sort()).toEqual(["bonus", "earn"]);
  });
  it("referral rewards both sides only above min spend, never self", () => {
    const base = { referrerId: "a", refereeId: "b", refereeSpend: major(200), restaurantId: "r1", checkId: "k", at: AT, alreadyRewarded: false };
    expect(referralBonus(base, S).map((t) => [t.customerId, t.points])).toEqual([["a", 100], ["b", 50]]);
    expect(referralBonus({ ...base, refereeSpend: major(100) }, S)).toEqual([]);
    expect(referralBonus({ ...base, refereeId: "a" }, S)).toEqual([]);
    expect(referralBonus({ ...base, alreadyRewarded: true }, S)).toEqual([]);
  });
  it("locks delivery points for the return window and sets rolling expiry", () => {
    const e = computeEarn(ctx({ channel: "delivery" }), S, N);
    expect(e.lockedUntil).toBe("2026-12-10T12:00:00.000Z");
    expect(e.expiresAt).toBe("2027-12-08T12:00:00.000Z");
  });
});

describe("networks", () => {
  it("both: restaurant points at full rate + network points on base spend (default)", () => {
    const e = computeEarn(ctx({ inNetwork: true }), S, N);
    expect([e.restaurantPoints, e.networkPoints]).toEqual([25, 12]);
  });
  it("network only: everything goes to the network wallet", () => {
    const e = computeEarn(ctx({ inNetwork: true }), { ...S, network: "network" }, N);
    expect([e.restaurantPoints, e.networkPoints]).toEqual([0, 25]);
    expect(e.txns[0].wallet).toBe("network");
  });
  it("restaurant only: no network points even for members", () => {
    expect(computeEarn(ctx({ inNetwork: true }), { ...S, network: "restaurant" }, N).networkPoints).toBe(0);
  });
  it("a place outside the network never issues network points", () => {
    expect(computeEarn(ctx({ inNetwork: false }), S, N).networkPoints).toBe(0);
  });
});

describe("caps & fraud", () => {
  it("trims to per-txn, per-day and per-month caps", () => {
    const h = [txn({ points: 1900, at: "2026-12-08T08:00:00Z" }), txn({ points: 7000, at: "2026-12-01T08:00:00Z" })];
    expect(applyCaps(5000, AT, [], S)).toEqual({ points: 1000, capped: 4000 });
    expect(applyCaps(500, AT, h, S)).toEqual({ points: 100, capped: 400 });
    expect(applyCaps(500, AT, [txn({ points: 9950, at: "2026-12-02T08:00:00Z" })], S)).toEqual({ points: 50, capped: 450 });
  });
  it("blocks too many earns a day and earns too close together", () => {
    const h = [0, 1, 2, 3].map((i) => txn({ id: `h${i}`, points: 10, at: `2026-12-08T0${i}:00:00Z` }));
    const e = computeEarn(ctx({ history: h }), S, N);
    expect(e.restaurantPoints).toBe(0);
    expect(e.flags.map((f) => f.code)).toContain("too_many_earns");
    const soon = computeEarn(ctx({ history: [txn({ points: 5, at: "2026-12-08T11:50:00Z" })] }), S, N);
    expect(soon.flags.map((f) => f.code)).toEqual(["too_soon"]);
  });
  it("holds very large spends for review instead of releasing points", () => {
    const e = computeEarn(ctx({ lines: [{ itemId: "x", categoryId: null, qty: 1, net: major(25_000) }] }), S, N);
    expect(e.heldForReview).toBe(true);
    expect(e.restaurantPoints).toBe(1000);
    expect(walletBalance(e.txns, "c1", "restaurant", new Date(AT)).available).toBe(0);
  });
  it("blocked members earn nothing; big manual adjustments need approval", () => {
    expect(computeEarn(ctx(), S, N, { blocked: true }).restaurantPoints).toBe(0);
    expect(adjustNeedsApproval(600, S)).toBe(true);
    expect(adjustNeedsApproval(-200, S)).toBe(false);
  });
});

describe("burning", () => {
  it("partial pay: capped at 50% of the bill and whole points", () => {
    const p = planBurn({ restaurantAvailable: 5000, networkAvailable: 0, due: major(300), networkAllowed: true }, S, N);
    expect(p.fromRestaurant).toBe(1500);
    expect(p.value).toBe(major(150));
    expect(p.remainingDue).toBe(major(150));
  });
  it("restaurant wallet first, then network; network_first reverses", () => {
    const a = planBurn({ restaurantAvailable: 300, networkAvailable: 500, due: major(1000), networkAllowed: true }, S, N);
    expect([a.fromRestaurant, a.fromNetwork]).toEqual([300, 500]);
    const b = planBurn({ restaurantAvailable: 300, networkAvailable: 500, due: major(1000), requested: 600, networkAllowed: true }, { ...S, burnOrder: "network_first" }, N);
    expect([b.fromRestaurant, b.fromNetwork]).toEqual([100, 500]);
    const c = planBurn({ restaurantAvailable: 300, networkAvailable: 500, due: major(1000), networkAllowed: false }, S, N);
    expect(c.fromNetwork).toBe(0);
  });
  it("rejects below minimum, more than available and over the bill limit", () => {
    const base = { restaurantAvailable: 1000, networkAvailable: 0, due: major(100), networkAllowed: true };
    expect(() => planBurn({ ...base, requested: 50 }, S, N)).toThrow(BurnError);
    expect(() => planBurn({ ...base, requested: 2000 }, S, N)).toThrowError("insufficient");
    expect(() => planBurn({ ...base, requested: 600 }, S, N)).toThrowError("over_bill_limit");
    expect(planBurn({ ...base, restaurantAvailable: 60 }, S, N).value).toBe(0);
  });
  it("reward checks: inactive, tier, stock, per-customer limit, balance", () => {
    const r = { id: "r", name: { ar: "", en: "" }, cost: 100, kind: "amount" as const, value: major(10), itemId: null, stock: 1, perCustomerLimit: 1, tierIds: ["gold" as const], active: true };
    expect(() => checkReward({ ...r, active: false }, 500, "gold", 0)).toThrowError("reward_inactive");
    expect(() => checkReward(r, 500, "silver", 0)).toThrowError("reward_tier");
    expect(() => checkReward({ ...r, stock: 0 }, 500, "gold", 0)).toThrowError("reward_stock");
    expect(() => checkReward(r, 500, "gold", 1)).toThrowError("reward_limit");
    expect(() => checkReward(r, 50, "gold", 0)).toThrowError("insufficient");
    expect(() => checkReward(r, 500, "gold", 0)).not.toThrow();
    expect(rewardValue(r, major(5))).toBe(major(5));
    expect(rewardValue({ ...r, kind: "percent", value: 1500 }, major(200))).toBe(major(30));
  });
});

describe("expiry", () => {
  const lots = [txn({ id: "a", points: 100, at: "2025-01-01T10:00:00Z", expiresAt: "2026-01-01T10:00:00Z" }), txn({ id: "b", points: 50, at: "2026-06-01T10:00:00Z", expiresAt: "2027-06-01T10:00:00Z" })];
  it("rolling: lapsed lots expire FIFO after redemptions", () => {
    const t = [...lots, txn({ id: "r", kind: "redeem", points: -30, at: "2025-06-01T10:00:00Z", rule: null })];
    expect(expiryDue(t, "c1", "restaurant", { expiryMode: "rolling", expiryMonths: 12 }, new Date(AT))).toBe(70);
  });
  it("inactivity: everything expires after N months without activity", () => {
    expect(expiryDue(lots, "c1", "restaurant", { expiryMode: "inactivity", expiryMonths: 6 }, new Date(AT))).toBe(150);
    expect(expiryDue(lots, "c1", "restaurant", { expiryMode: "inactivity", expiryMonths: 12 }, new Date(AT))).toBe(0);
    expect(expiryDue(lots, "c1", "restaurant", { expiryMode: "never", expiryMonths: 12 }, new Date(AT))).toBe(0);
  });
  it("warns about points expiring soon", () => {
    const b = walletBalance([txn({ points: 80, expiresAt: "2026-12-20T00:00:00Z" })], "c1", "restaurant", new Date(AT), 30);
    expect(b.expiringSoon?.points).toBe(80);
  });
});

describe("returns & voids", () => {
  const earned = [txn({ id: "e1", checkId: "k", points: 100 }), txn({ id: "e2", checkId: "k", kind: "bonus", points: 50, rule: "first_order" })];
  it("partial refunds reverse proportionally and never more than earned", () => {
    const r1 = reverseEarn(earned, "k", 5000, AT);
    expect(r1.map((t) => t.points)).toEqual([-50, -25]);
    const r2 = reverseEarn([...earned, ...r1], "k", 10_000, AT);
    expect(r2.map((t) => t.points)).toEqual([-50, -25]);
    expect(reverseEarn([...earned, ...r1, ...r2], "k", 10_000, AT)).toEqual([]);
  });
  it("reversing spent points leaves a debt paid by the next earn", () => {
    const t = [txn({ id: "e", checkId: "k", points: 100, at: "2026-12-01T10:00:00Z" }), txn({ id: "b", kind: "redeem", points: -100, rule: null, at: "2026-12-02T10:00:00Z" })];
    const rev = reverseEarn(t, "k", 10_000, "2026-12-03T10:00:00Z");
    expect(walletBalance([...t, ...rev], "c1", "restaurant", new Date(AT)).balance).toBe(-100);
    expect(walletBalance([...t, ...rev, txn({ id: "n", points: 130, at: "2026-12-04T10:00:00Z" })], "c1", "restaurant", new Date(AT)).balance).toBe(30);
  });
  it("voiding a burn restores the points with the original expiry, once", () => {
    const t = [txn({ id: "e", points: 300, expiresAt: "2027-03-01T00:00:00Z", at: "2026-11-01T00:00:00Z" })];
    const burn = burnTxns({ fromRestaurant: 200, fromNetwork: 0, value: major(20), remainingDue: 0, maxValue: 0 }, { restaurantId: "r1", branchId: null, customerId: "c1", checkId: "k2", at: AT }, t);
    expect(burn[0].expiresAt).toBe("2027-03-01T00:00:00Z");
    const all = [...t, ...burn];
    const back = restoreBurn(all, "k2", AT);
    expect(back[0].points).toBe(200);
    expect(back[0].expiresAt).toBe("2027-03-01T00:00:00Z");
    expect(walletBalance([...all, ...back], "c1", "restaurant", new Date(AT)).balance).toBe(300);
    expect(restoreBurn([...all, ...back], "k2", AT)).toEqual([]);
  });
});
