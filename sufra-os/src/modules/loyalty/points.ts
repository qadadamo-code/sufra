/**
 * Points engine (pure). Earn rules (per EGP, per visit, per item/category, day-part, birthday, first order, referral,
 * tier), caps, fraud limits, burn (partial pay, rewards), expiry (rolling / inactivity) and returns/voids reversal.
 * Balances reuse the FIFO lot ledger of src/lib/promo (`computeBalance`). Spec: docs/spec/loyalty-growth.md §1.
 */
import { computeBalance, type PointsEntry } from "@/lib/promo";
import type { Units } from "@/lib/money";
import type { EarnRuleTag, NetworkSettings, PointsSettings, PointsTxn, Reward, TierId, Wallet } from "@/data/loyaltyTypes";
import { addHours, addMonths, cairoParts, inWindow } from "./time";

export type OrderChannel = "dine_in" | "delivery" | "online";

export interface EarnLine {
  itemId: string;
  categoryId: string | null;
  qty: number;
  /** line net after discounts, before service & VAT */
  net: Units;
}

export interface EarnContext {
  restaurantId: string;
  branchId: string | null;
  customerId: string;
  checkId: string;
  at: string;
  channel: OrderChannel;
  lines: EarnLine[];
  tierMultiplierBp: number;
  birthday: string | null;
  birthdayUsedYear: number | null;
  isFirstOrder: boolean;
  /** the restaurant is an active Sufra-network member that earns */
  inNetwork: boolean;
  /** this customer's earlier txns (caps & fraud) */
  history: PointsTxn[];
}

export type FraudCode = "too_many_earns" | "too_soon" | "spend_too_high" | "blocked_member";
export interface FraudFlag {
  code: FraudCode;
  severity: "block" | "review";
}

export interface EarnBreakdown {
  rule: EarnRuleTag;
  points: number;
}

export interface EarnResult {
  eligibleSpend: Units;
  restaurantPoints: number;
  networkPoints: number;
  breakdown: EarnBreakdown[];
  capped: number;
  flags: FraudFlag[];
  heldForReview: boolean;
  birthdayApplied: boolean;
  lockedUntil: string | null;
  expiresAt: string | null;
  txns: PointsTxn[];
}

const EARN_KINDS = new Set(["earn", "bonus"]);

/** Spend that earns: positive line nets outside excluded categories. */
export function eligibleSpend(lines: EarnLine[], s: Pick<PointsSettings, "excludedCategoryIds">): Units {
  return lines.reduce((a, l) => a + (l.categoryId && s.excludedCategoryIds.includes(l.categoryId) ? 0 : Math.max(0, l.net)), 0);
}

/** Highest active item/category multiplier for a line (bp, 10000 = none). */
export function lineMultiplier(line: EarnLine, s: Pick<PointsSettings, "itemRules">): number {
  let m = 10_000;
  for (const r of s.itemRules) {
    if (!r.active || !r.multiplierBp) continue;
    const hit = r.targetType === "item" ? r.targetId === line.itemId : r.targetId === line.categoryId;
    if (hit) m = Math.max(m, r.multiplierBp);
  }
  return m;
}

/** Highest matching day-part multiplier at `at` (Cairo), bp. */
export function dayPartMultiplier(at: string, s: Pick<PointsSettings, "dayParts">): number {
  const p = cairoParts(at);
  const t = p.hour * 60 + p.minute;
  let m = 10_000;
  for (const r of s.dayParts) {
    if (!r.active) continue;
    // a window past midnight belongs to the day it started on
    const startedYesterday = hmLess(r.to, r.from) && t < toMin(r.to);
    const day = startedYesterday ? (p.weekday + 6) % 7 : p.weekday;
    if (r.days.length && !r.days.includes(day)) continue;
    if (inWindow(t, r.from, r.to)) m = Math.max(m, r.multiplierBp);
  }
  return m;
}
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const hmLess = (a: string, b: string) => toMin(a) < toMin(b);

/** Is `at` within ±window days of the birthday (Cairo)? Feb-29 birthdays fall on Feb-28 in other years. */
export function inBirthdayWindow(birthday: string | null, at: string, windowDays: number): boolean {
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return false;
  const p = cairoParts(at);
  let [, mm, dd] = birthday.split("-").map(Number);
  const leap = (p.y % 4 === 0 && p.y % 100 !== 0) || p.y % 400 === 0;
  if (mm === 2 && dd === 29 && !leap) dd = 28;
  const today = Date.UTC(p.y, p.m - 1, p.d);
  for (const y of [p.y - 1, p.y, p.y + 1]) {
    const b = Date.UTC(y, mm - 1, dd);
    if (Math.abs(today - b) <= windowDays * 86_400_000) return true;
  }
  return false;
}

const sameCairoDay = (a: string, b: string) => cairoParts(a).date === cairoParts(b).date;
const sameCairoMonth = (a: string, b: string) => cairoParts(a).date.slice(0, 7) === cairoParts(b).date.slice(0, 7);

/** Fraud checks for an earn at `at`. */
export function fraudCheck(ctx: Pick<EarnContext, "at" | "history">, spend: Units, s: PointsSettings, blocked = false): FraudFlag[] {
  const flags: FraudFlag[] = [];
  if (blocked) flags.push({ code: "blocked_member", severity: "block" });
  const earns = ctx.history.filter((t) => t.kind === "earn" && t.rule === "spend");
  const today = earns.filter((t) => sameCairoDay(t.at, ctx.at));
  if (s.fraud.maxEarnsPerDay > 0 && today.length >= s.fraud.maxEarnsPerDay) flags.push({ code: "too_many_earns", severity: "block" });
  const last = earns.map((t) => Date.parse(t.at)).filter((t) => t <= Date.parse(ctx.at)).sort((a, b) => b - a)[0];
  if (last !== undefined && s.fraud.minMinutesBetween > 0 && Date.parse(ctx.at) - last < s.fraud.minMinutesBetween * 60_000) flags.push({ code: "too_soon", severity: "block" });
  if (s.fraud.maxSpendPerEarn > 0 && spend > s.fraud.maxSpendPerEarn) flags.push({ code: "spend_too_high", severity: "review" });
  return flags;
}

/** Trim `points` to the per-txn / per-day / per-month caps given what was already earned (restaurant wallet). */
export function applyCaps(points: number, at: string, history: PointsTxn[], s: Pick<PointsSettings, "caps">): { points: number; capped: number } {
  const earned = history.filter((t) => EARN_KINDS.has(t.kind) && t.wallet === "restaurant" && t.points > 0);
  const day = earned.filter((t) => sameCairoDay(t.at, at)).reduce((a, t) => a + t.points, 0);
  const month = earned.filter((t) => sameCairoMonth(t.at, at)).reduce((a, t) => a + t.points, 0);
  const room = Math.max(0, Math.min(s.caps.perTxn > 0 ? s.caps.perTxn : Infinity, s.caps.perDay > 0 ? s.caps.perDay - day : Infinity, s.caps.perMonth > 0 ? s.caps.perMonth - month : Infinity));
  const p = Math.min(points, room);
  return { points: p, capped: points - p };
}

let seq = 0;
const txnId = (ctx: { checkId: string }, tag: string) => `pt-${ctx.checkId}-${tag}-${(seq++).toString(36)}`;

/** Everything a paid check earns. Deterministic given the context and settings. */
export function computeEarn(ctx: EarnContext, s: PointsSettings, net: NetworkSettings, opts: { blocked?: boolean } = {}): EarnResult {
  const spend = eligibleSpend(ctx.lines, s);
  const flags = fraudCheck(ctx, spend, s, opts.blocked);
  const blockedNow = flags.some((f) => f.severity === "block");
  const heldForReview = flags.some((f) => f.severity === "review");
  const breakdown: EarnBreakdown[] = [];
  const add = (rule: EarnRuleTag, points: number) => {
    if (points) breakdown.push({ rule, points });
  };

  const empty: EarnResult = { eligibleSpend: spend, restaurantPoints: 0, networkPoints: 0, breakdown, capped: 0, flags, heldForReview, birthdayApplied: false, lockedUntil: null, expiresAt: null, txns: [] };
  if (blockedNow || s.earnSpend <= 0) return empty;

  // 1. spend, with per-line item/category multipliers (fractions carried across lines, floored once)
  const eligible = ctx.lines.filter((l) => !(l.categoryId && s.excludedCategoryIds.includes(l.categoryId)) && l.net > 0);
  const baseSpendPts = Math.floor((spend * s.earnPoints) / s.earnSpend);
  const weighted = eligible.reduce((a, l) => a + (Math.max(0, l.net) * lineMultiplier(l, s)) / 10_000, 0);
  const weightedPts = Math.floor((weighted * s.earnPoints) / s.earnSpend);
  add("spend", baseSpendPts);
  // 2. flat item points
  let itemFlat = 0;
  for (const l of eligible) for (const r of s.itemRules) if (r.active && r.points && (r.targetType === "item" ? r.targetId === l.itemId : r.targetId === l.categoryId)) itemFlat += r.points * l.qty;
  add("item", weightedPts - baseSpendPts + itemFlat);
  // 3. visit
  const visit = spend > 0 ? s.visitPoints : 0;
  add("visit", visit);
  const subtotal = weightedPts + itemFlat + visit;
  // 4. promo multiplier: the larger of day-part and birthday (no stacking); then the tier multiplier
  const dp = dayPartMultiplier(ctx.at, s);
  const year = cairoParts(ctx.at).y;
  const bdayOk = ctx.birthdayUsedYear !== year && inBirthdayWindow(ctx.birthday, ctx.at, s.birthdayWindowDays);
  const bday = bdayOk ? s.birthdayMultiplierBp : 10_000;
  const promo = Math.max(dp, bday);
  const afterPromo = Math.floor((subtotal * promo) / 10_000);
  add(bday >= dp && bday > 10_000 ? "birthday" : "daypart", afterPromo - subtotal);
  const afterTier = Math.floor((afterPromo * Math.max(10_000, ctx.tierMultiplierBp)) / 10_000);
  add("tier", afterTier - afterPromo);
  // 5. first order bonus (not multiplied)
  const first = ctx.isFirstOrder ? s.firstOrderBonus : 0;
  add("first_order", first);

  const total = afterTier + first;
  const { points: capped, capped: trimmed } = applyCaps(total, ctx.at, ctx.history, s);

  // network points (funded by this restaurant) — on base spend only
  const networkBase = ctx.inNetwork && net.networkEarnSpend > 0 ? Math.floor((spend * net.networkEarnPoints) / net.networkEarnSpend) : 0;
  let restaurantPoints = capped;
  let networkPoints = 0;
  if (s.network === "network") {
    networkPoints = ctx.inNetwork ? capped : 0;
    restaurantPoints = ctx.inNetwork ? 0 : capped;
  } else if (s.network === "both") networkPoints = networkBase;

  const lockH = s.lockHours[ctx.channel] ?? 0;
  const lockedUntil = heldForReview ? addHours(ctx.at, 24 * 365 * 10) : lockH > 0 ? addHours(ctx.at, lockH) : null;
  const expiresAt = s.expiryMode === "rolling" && s.expiryMonths > 0 ? addMonths(ctx.at, s.expiryMonths) : null;

  const base = { restaurantId: ctx.restaurantId, branchId: ctx.branchId, customerId: ctx.customerId, spend, checkId: ctx.checkId, at: ctx.at, lockedUntil, expiresAt, ofTxnId: null } as const;
  const txns: PointsTxn[] = [];
  if (restaurantPoints > 0) {
    const bonusPart = Math.min(first, restaurantPoints);
    const earnPart = restaurantPoints - bonusPart;
    if (earnPart > 0) txns.push({ ...base, id: txnId(ctx, "e"), kind: "earn", wallet: "restaurant", points: earnPart, rule: "spend", note: trimmed ? `capped ${trimmed}` : heldForReview ? "held for review" : "" });
    if (bonusPart > 0) txns.push({ ...base, id: txnId(ctx, "b"), kind: "bonus", wallet: "restaurant", points: bonusPart, rule: "first_order", note: "" });
  }
  if (networkPoints > 0) txns.push({ ...base, id: txnId(ctx, "n"), kind: "earn", wallet: "network", points: networkPoints, rule: "spend", note: "" });
  return { eligibleSpend: spend, restaurantPoints, networkPoints, breakdown, capped: trimmed, flags, heldForReview, birthdayApplied: bdayOk && bday >= dp, lockedUntil, expiresAt, txns };
}

/** Referral bonus txns for both sides once the referee's first paid visit qualifies. */
export function referralBonus(input: { referrerId: string; refereeId: string; refereeSpend: Units; restaurantId: string; checkId: string; at: string; alreadyRewarded: boolean }, s: PointsSettings): PointsTxn[] {
  if (input.alreadyRewarded || input.referrerId === input.refereeId || input.refereeSpend < s.referralMinSpend) return [];
  const exp = s.expiryMode === "rolling" && s.expiryMonths > 0 ? addMonths(input.at, s.expiryMonths) : null;
  const mk = (customerId: string, points: number, tag: string): PointsTxn => ({ id: `pt-${input.checkId}-ref-${tag}`, restaurantId: input.restaurantId, branchId: null, customerId, kind: "bonus", wallet: "restaurant", points, spend: 0, checkId: input.checkId, rule: "referral", at: input.at, lockedUntil: null, expiresAt: exp, ofTxnId: null, note: "referral" });
  return [mk(input.referrerId, s.referralReferrerPoints, "r"), mk(input.refereeId, s.referralRefereePoints, "f")].filter((t) => t.points > 0);
}

/* ───────────── balances & expiry ───────────── */

const toEntry = (t: PointsTxn): PointsEntry => ({
  id: t.id,
  at: t.at,
  points: t.points,
  expiresAt: t.expiresAt,
  kind: t.kind === "earn" || t.kind === "bonus" ? t.kind : t.kind === "redeem" ? "redeem" : t.kind === "expire" ? "expire" : "adjust",
});

export interface WalletBalance {
  balance: number;
  available: number;
  pending: number;
  lifetime: number;
  redeemed: number;
  expired: number;
  expiringSoon: { points: number; at: string } | null;
}

export function walletBalance(txns: PointsTxn[], customerId: string, wallet: Wallet, now: Date, warnDays = 30): WalletBalance {
  const mine = txns.filter((t) => t.customerId === customerId && t.wallet === wallet);
  const b = computeBalance(mine.map(toEntry), now, warnDays);
  const pendingLots = new Set(mine.filter((t) => t.lockedUntil && Date.parse(t.lockedUntil) > now.getTime()).map((t) => t.id));
  const pending = b.lots.filter((l) => pendingLots.has(l.id)).reduce((a, l) => a + l.remaining, 0);
  return { balance: b.balance, available: Math.max(0, b.balance - pending), pending, lifetime: b.lifetime, redeemed: b.redeemed, expired: b.expired, expiringSoon: b.expiringSoon };
}

/** Points that must expire now: rolling = lapsed lots; inactivity = the whole balance after N months without activity. */
export function expiryDue(txns: PointsTxn[], customerId: string, wallet: Wallet, s: Pick<PointsSettings, "expiryMode" | "expiryMonths">, now: Date): number {
  const mine = txns.filter((t) => t.customerId === customerId && t.wallet === wallet);
  if (!mine.length || s.expiryMode === "never") return 0;
  const b = computeBalance(mine.map(toEntry), now);
  if (s.expiryMode === "rolling") return b.lots.filter((l) => l.remaining > 0 && l.expiresAt && Date.parse(l.expiresAt) <= now.getTime()).reduce((a, l) => a + l.remaining, 0);
  const lastActivity = mine.filter((t) => t.kind === "earn" || t.kind === "redeem").map((t) => t.at).sort().pop();
  if (!lastActivity) return 0;
  return Date.parse(addMonths(lastActivity, s.expiryMonths)) <= now.getTime() ? Math.max(0, b.balance) : 0;
}

export function expireTxn(customerId: string, restaurantId: string, wallet: Wallet, points: number, at: string): PointsTxn {
  return { id: `pt-exp-${customerId}-${wallet}-${at}`, restaurantId, branchId: null, customerId, kind: "expire", wallet, points: -points, spend: 0, checkId: null, rule: null, at, lockedUntil: null, expiresAt: null, ofTxnId: null, note: "expired" };
}

/* ───────────── burn ───────────── */

export class BurnError extends Error {
  constructor(public code: "below_min" | "insufficient" | "over_bill_limit" | "bad_points" | "reward_inactive" | "reward_tier" | "reward_stock" | "reward_limit") {
    super(code);
  }
}

export interface BurnPlan {
  fromRestaurant: number;
  fromNetwork: number;
  value: Units;
  remainingDue: Units;
  maxValue: Units;
}

/**
 * Partial pay with points. Uses up to `requested` points (or the most allowed), never more than the cap
 * (`maxRedeemPctOfBill` of the bill), whole points only, ≥ minRedeem in total.
 */
export function planBurn(input: { restaurantAvailable: number; networkAvailable: number; due: Units; requested?: number; networkAllowed: boolean }, s: PointsSettings, net: NetworkSettings): BurnPlan {
  const maxValue = Math.floor((input.due * s.maxRedeemPctOfBill) / 10_000);
  const wallets: { w: Wallet; avail: number; value: Units }[] = [
    { w: "restaurant" as Wallet, avail: s.network === "network" ? 0 : Math.max(0, input.restaurantAvailable), value: s.pointValue },
    { w: "network" as Wallet, avail: input.networkAllowed && s.network !== "restaurant" ? Math.max(0, input.networkAvailable) : 0, value: net.networkPointValue },
  ];
  if (s.burnOrder === "network_first") wallets.reverse();
  const totalAvail = wallets.reduce((a, x) => a + x.avail, 0);
  if (input.requested !== undefined) {
    if (!Number.isInteger(input.requested) || input.requested <= 0) throw new BurnError("bad_points");
    if (input.requested > totalAvail) throw new BurnError("insufficient");
  }
  let want = input.requested ?? totalAvail;
  let value = 0;
  const used: Record<Wallet, number> = { restaurant: 0, network: 0 };
  for (const x of wallets) {
    if (want <= 0 || x.value <= 0) continue;
    const byValue = Math.floor((maxValue - value) / x.value);
    const n = Math.max(0, Math.min(x.avail, want, byValue));
    used[x.w] += n;
    value += n * x.value;
    want -= n;
  }
  const pts = used.restaurant + used.network;
  if (input.requested !== undefined && pts < input.requested) throw new BurnError("over_bill_limit");
  if (pts > 0 && pts < s.minRedeem) {
    if (input.requested !== undefined) throw new BurnError("below_min");
    return { fromRestaurant: 0, fromNetwork: 0, value: 0, remainingDue: input.due, maxValue };
  }
  return { fromRestaurant: used.restaurant, fromNetwork: used.network, value, remainingDue: input.due - value, maxValue };
}

/** Can this member take this reward now? Throws BurnError. */
export function checkReward(reward: Reward, available: number, tierId: TierId, usedByCustomer: number): void {
  if (!reward.active) throw new BurnError("reward_inactive");
  if (reward.tierIds.length && !reward.tierIds.includes(tierId)) throw new BurnError("reward_tier");
  if (reward.stock !== null && reward.stock <= 0) throw new BurnError("reward_stock");
  if (reward.perCustomerLimit !== null && usedByCustomer >= reward.perCustomerLimit) throw new BurnError("reward_limit");
  if (reward.cost > available) throw new BurnError("insufficient");
}

/** Money off a reward gives on a bill (free item = its price). */
export function rewardValue(reward: Reward, due: Units, itemPrice: Units = 0): Units {
  if (reward.kind === "amount") return Math.min(due, reward.value);
  if (reward.kind === "percent") return Math.floor((due * reward.value) / 10_000);
  return Math.min(due, itemPrice);
}

/** Earliest open-lot expiry (for restoring a voided burn with its original expiry). */
export function earliestExpiry(txns: PointsTxn[], customerId: string, wallet: Wallet, now: Date): string | null {
  const b = computeBalance(txns.filter((t) => t.customerId === customerId && t.wallet === wallet).map(toEntry), now);
  return b.lots.filter((l) => l.remaining > 0 && l.expiresAt).map((l) => l.expiresAt!).sort()[0] ?? null;
}

export function burnTxns(plan: BurnPlan, ctx: { restaurantId: string; branchId: string | null; customerId: string; checkId: string; at: string; rewardId?: string | null }, txns: PointsTxn[]): PointsTxn[] {
  const out: PointsTxn[] = [];
  const now = new Date(ctx.at);
  for (const [wallet, pts] of [["restaurant", plan.fromRestaurant], ["network", plan.fromNetwork]] as const) {
    if (pts <= 0) continue;
    out.push({ id: `pt-${ctx.checkId}-burn-${wallet}`, restaurantId: ctx.restaurantId, branchId: ctx.branchId, customerId: ctx.customerId, kind: "redeem", wallet, points: -pts, spend: 0, checkId: ctx.checkId, rule: null, at: ctx.at, lockedUntil: null, expiresAt: earliestExpiry(txns, ctx.customerId, wallet, now), ofTxnId: null, note: ctx.rewardId ? `reward ${ctx.rewardId}` : "partial pay" });
  }
  return out;
}

/* ───────────── returns & voids ───────────── */

/**
 * Reverse what a check earned, proportional to the refunded share (bp, 10000 = full). Repeated partial refunds never
 * reverse more than was earned; a full refund reverses exactly the remainder. Spent points leave a debt (negative
 * balance) that the next earn pays off (FIFO ledger).
 */
export function reverseEarn(txns: PointsTxn[], checkId: string, refundBp: number, at: string): PointsTxn[] {
  const ratio = Math.max(0, Math.min(10_000, refundBp));
  const earned = txns.filter((t) => t.checkId === checkId && (t.kind === "earn" || t.kind === "bonus") && t.points > 0);
  const out: PointsTxn[] = [];
  for (const e of earned) {
    const already = -txns.filter((t) => t.kind === "reverse" && t.ofTxnId === e.id).reduce((a, t) => a + t.points, 0);
    const left = e.points - already;
    if (left <= 0) continue;
    const n = ratio === 10_000 ? left : Math.min(left, Math.floor((e.points * ratio) / 10_000));
    if (n <= 0) continue;
    out.push({ ...e, id: `${e.id}-rev-${already}`, kind: "reverse", points: -n, at, ofTxnId: e.id, lockedUntil: null, expiresAt: null, note: `refund ${ratio / 100}%` });
  }
  return out;
}

/** Void of a burn: the points come back as a lot with the expiry of the lots they were taken from. */
export function restoreBurn(txns: PointsTxn[], checkId: string, at: string): PointsTxn[] {
  const burns = txns.filter((t) => t.checkId === checkId && t.kind === "redeem");
  return burns
    .filter((b) => !txns.some((t) => t.ofTxnId === b.id))
    .map((b) => ({ ...b, id: `${b.id}-void`, kind: "reverse" as const, points: -b.points, at, ofTxnId: b.id, note: "burn voided" }));
}

/** Manual adjustments above the threshold need a manager's approval. */
export const adjustNeedsApproval = (points: number, s: PointsSettings) => Math.abs(points) > s.fraud.adjustApprovalAbove;
