/**
 * POS bridge — the ONE file the POS team imports for loyalty at the till (spec §3, C9).
 *
 *   import { posLookup, posQuote, posCommit, posReverse } from "@/modules/loyalty/posBridge";
 *
 *   const m = posLookup(state, "0100 555 1201", now)          // phone, card number or scanned QR
 *   const q = posQuote(state, { customerId, lines, due, channel: "dine_in", at })
 *   const r = posCommit(state, { checkId, customerId, lines, due, burnPoints: q.burn.maxPoints, at, branchId })
 *   setState(r.state)                                         // idempotent per checkId
 *   posReverse(state, { checkId, refundBp: 10000, at })       // void / refund
 *
 * Every function is pure (state in → state out) so it works offline and the same code can run in an Edge Function.
 * Hooks for live UI: `useGrowth()` / `growthStore` in ./store.
 */
import type { Units } from "@/lib/money";
import type { GrowthState, LoyaltyCard, Member, PointsTxn, StampState, TierDef, TierId } from "@/data/loyaltyTypes";
import { addStamps, normalizePhone, validCardNumber, verifyQr, maskPhone, stampRewardsOpen, type StampLine } from "./cards";
import { canBurnNetwork, canEarnNetwork } from "./network";
import { burnTxns, checkReward, computeEarn, planBurn, restoreBurn, reverseEarn, rewardValue, walletBalance, BurnError, type EarnLine, type OrderChannel } from "./points";
import { evaluateTier, perksFor, progress, qualifyingValue, sortedTiers } from "./tiers";
import { churnRisk, nextBestOffer } from "./smart";
import { cairoParts } from "./time";

export const DEV_QR_SECRET = "dev-only-loyalty-secret";

export interface PosMember {
  member: Member;
  card: LoyaltyCard | null;
  maskedPhone: string;
  tier: TierDef;
  restaurant: { balance: number; available: number; pending: number };
  network: { balance: number; available: number } | null;
  progress: { pct: number; missing: number; next: TierDef | null };
  perks: TierDef["perks"] | null;
  stamps: (StampState & { required: number; name: { ar: string; en: string }; open: number })[];
  suggestion: string | null;
  blocked: boolean;
}

export type LookupResult = { ok: true; member: PosMember } | { ok: false; reason: "not_found" | "bad_phone" | "qr_expired" | "qr_invalid" | "card_blocked" };

const tierOf = (state: GrowthState, customerId: string): TierId => state.tiers.find((t) => t.customerId === customerId)?.tierId ?? "bronze";

export function memberView(state: GrowthState, m: Member, now: Date): PosMember {
  const s = state.settings;
  const tierId = tierOf(state, m.id);
  const tier = sortedTiers(s.tiers).find((t) => t.id === tierId) ?? s.tiers.tiers[0];
  const rb = walletBalance(state.txns, m.id, "restaurant", now, s.points.expiryWarnDays);
  const nb = s.points.network !== "restaurant" ? walletBalance(state.txns, m.id, "network", now) : null;
  const value = qualifyingValue(
    state.txns.filter((t) => t.customerId === m.id && t.wallet === "restaurant" && (t.kind === "earn" || t.kind === "bonus")).map((t) => ({ at: t.at, points: t.points, spend: t.spend, visit: t.kind === "earn" })),
    s.tiers,
    now,
  );
  const pr = progress(value, s.tiers, tierId);
  const card = state.cards.find((c) => c.customerId === m.id && c.status !== "replaced") ?? null;
  const churn = churnRisk(m, now.toISOString(), s.smart);
  const nbo = nextBestOffer(m, tierId, churn.score, state.rewards.map((r) => ({ reward: r, cost: r.kind === "amount" ? r.value : 0, categories: r.itemId?.includes("coffee") ? ["cat-coffee"] : r.itemId?.includes("dessert") ? ["cat-dessert"] : [], baseUplift: 0.2 })), s.smart)[0];
  return {
    member: m,
    card,
    maskedPhone: maskPhone(m.phone, s.cards.maskDigits),
    tier,
    restaurant: { balance: rb.balance, available: rb.available, pending: rb.pending },
    network: nb ? { balance: nb.balance, available: nb.available } : null,
    progress: { pct: pr.pct, missing: pr.missing, next: pr.next },
    perks: perksFor(tierId, s.tiers),
    stamps: s.cards.stampCards
      .filter((c) => c.active)
      .map((c) => {
        const st = m.stamps.find((x) => x.cardId === c.id) ?? { cardId: c.id, stamps: 0, firstStampAt: null, rewardsIssued: 0, rewardsUsed: 0 };
        return { ...st, required: c.required, name: c.name, open: stampRewardsOpen(st) };
      }),
    suggestion: nbo?.rewardId ?? null,
    blocked: m.blocked || card?.status === "blocked",
  };
}

/** Find a member by phone, card number or a scanned rotating QR. */
export function posLookup(state: GrowthState, query: string, now: Date, secret = DEV_QR_SECRET): LookupResult {
  const q = query.trim();
  const s = state.settings;
  let m: Member | undefined;
  if (q.startsWith("SUFRA1.")) {
    const v = verifyQr(q, now, secret, s.cards.qrRotationSeconds, s.cards.qrTolerance);
    if (!v.ok) return { ok: false, reason: v.reason === "expired" ? "qr_expired" : "qr_invalid" };
    const card = state.cards.find((c) => c.number === v.number);
    if (card?.status === "blocked") return { ok: false, reason: "card_blocked" };
    m = state.members.find((x) => x.id === card?.customerId);
  } else if (validCardNumber(q)) {
    const n = q.replace(/\s/g, "").toUpperCase();
    const card = state.cards.find((c) => c.number === n);
    if (card?.status === "blocked") return { ok: false, reason: "card_blocked" };
    m = state.members.find((x) => x.id === card?.customerId);
  } else {
    if (!s.cards.lookupByPhone) return { ok: false, reason: "not_found" };
    const p = normalizePhone(q);
    if (!p) return { ok: false, reason: "bad_phone" };
    m = state.members.find((x) => x.phone === p);
  }
  if (!m) return { ok: false, reason: "not_found" };
  return { ok: true, member: memberView(state, m, now) };
}

export interface QuoteInput {
  customerId: string;
  checkId?: string;
  lines: (EarnLine & StampLine)[];
  due: Units;
  channel: OrderChannel;
  at: string;
  branchId?: string | null;
}

export interface Quote {
  earn: { restaurant: number; network: number; breakdown: { rule: string; points: number }[]; flags: string[] };
  burn: { maxPoints: number; maxValue: Units; fromRestaurant: number; fromNetwork: number };
  rewards: { id: string; name: { ar: string; en: string }; cost: number; ok: boolean; reason: string | null }[];
  stamps: { cardId: string; added: number; rewards: number }[];
  otpRequiredAbove: number;
}

function earnCtx(state: GrowthState, m: Member, input: QuoteInput, checkId: string) {
  const tierId = tierOf(state, m.id);
  const tier = state.settings.tiers.tiers.find((t) => t.id === tierId);
  return {
    restaurantId: state.restaurantId,
    branchId: input.branchId ?? null,
    customerId: m.id,
    checkId,
    at: input.at,
    channel: input.channel,
    lines: input.lines,
    tierMultiplierBp: tier?.multiplierBp ?? 10_000,
    birthday: m.birthday,
    birthdayUsedYear: m.birthdayUsedYear,
    isFirstOrder: m.visits.filter((v) => v.restaurantId === state.restaurantId).length === 0,
    inNetwork: canEarnNetwork(state.networkMembers, state.restaurantId),
    history: state.txns.filter((t) => t.customerId === m.id),
  };
}

/** What this bill would earn and how much can be paid with points / rewards. No state change. */
export function posQuote(state: GrowthState, input: QuoteInput): Quote {
  const s = state.settings;
  const m = state.members.find((x) => x.id === input.customerId);
  if (!m) throw new Error("not_found");
  const now = new Date(input.at);
  const e = computeEarn(earnCtx(state, m, input, input.checkId ?? "quote"), s.points, s.network, { blocked: m.blocked });
  const rb = walletBalance(state.txns, m.id, "restaurant", now);
  const nb = walletBalance(state.txns, m.id, "network", now);
  const plan = planBurn({ restaurantAvailable: rb.available, networkAvailable: nb.available, due: input.due, networkAllowed: canBurnNetwork(state.networkMembers, state.restaurantId) }, s.points, s.network);
  const tierId = tierOf(state, m.id);
  const rewards = state.rewards.map((r) => {
    let reason: string | null = null;
    try {
      checkReward(r, rb.available, tierId, state.txns.filter((t) => t.customerId === m.id && t.note === `reward ${r.id}`).length);
    } catch (err) {
      reason = err instanceof BurnError ? err.code : "error";
    }
    return { id: r.id, name: r.name, cost: r.cost, ok: !reason, reason };
  });
  const stamps = s.cards.stampCards.map((c) => {
    const r = addStamps(c, m.stamps.find((x) => x.cardId === c.id) ?? null, input.lines, input.at);
    return { cardId: c.id, added: r.added, rewards: r.rewards };
  });
  return {
    earn: { restaurant: e.restaurantPoints, network: e.networkPoints, breakdown: e.breakdown, flags: e.flags.map((f) => f.code) },
    burn: { maxPoints: plan.fromRestaurant + plan.fromNetwork, maxValue: plan.value, fromRestaurant: plan.fromRestaurant, fromNetwork: plan.fromNetwork },
    rewards,
    stamps,
    otpRequiredAbove: s.cards.otpAbove,
  };
}

export interface CommitInput extends QuoteInput {
  checkId: string;
  burnPoints?: number;
  rewardId?: string | null;
  rewardItemPrice?: Units;
  otpVerified?: boolean;
}

export interface CommitResult {
  state: GrowthState;
  earned: { restaurant: number; network: number };
  burned: { points: number; value: Units };
  rewardValue: Units;
  stampRewards: number;
  tierChange: { from: TierId; to: TierId } | null;
  duplicate: boolean;
}

/**
 * The check is paid: burn (if asked), earn on what was paid, add stamps, record the visit, refresh the tier.
 * Idempotent per checkId (a second call returns `duplicate: true` and the same state).
 */
export function posCommit(state: GrowthState, input: CommitInput): CommitResult {
  const s = state.settings;
  const none = { state, earned: { restaurant: 0, network: 0 }, burned: { points: 0, value: 0 }, rewardValue: 0, stampRewards: 0, tierChange: null, duplicate: true };
  if (state.txns.some((t) => t.checkId === input.checkId && (t.kind === "earn" || t.kind === "redeem"))) return none;
  const m = state.members.find((x) => x.id === input.customerId);
  if (!m) throw new Error("not_found");
  const now = new Date(input.at);
  const newTxns: PointsTxn[] = [];
  let burnedValue = 0;
  let burnedPts = 0;
  let rValue = 0;
  // reward
  if (input.rewardId) {
    const reward = state.rewards.find((r) => r.id === input.rewardId);
    if (!reward) throw new Error("reward_not_found");
    const rb = walletBalance(state.txns, m.id, "restaurant", now);
    checkReward(reward, rb.available, tierOf(state, m.id), state.txns.filter((t) => t.customerId === m.id && t.note === `reward ${reward.id}`).length);
    if (reward.cost > s.cards.otpAbove && !input.otpVerified) throw new Error("otp_required");
    rValue = rewardValue(reward, input.due, input.rewardItemPrice ?? 0);
    newTxns.push(...burnTxns({ fromRestaurant: reward.cost, fromNetwork: 0, value: rValue, remainingDue: input.due - rValue, maxValue: rValue }, { restaurantId: state.restaurantId, branchId: input.branchId ?? null, customerId: m.id, checkId: input.checkId, at: input.at, rewardId: reward.id }, state.txns));
    burnedPts += reward.cost;
  }
  // partial pay with points
  if (input.burnPoints && input.burnPoints > 0) {
    if (input.burnPoints > s.cards.otpAbove && !input.otpVerified) throw new Error("otp_required");
    const after = [...state.txns, ...newTxns];
    const rb = walletBalance(after, m.id, "restaurant", now);
    const nb = walletBalance(after, m.id, "network", now);
    const plan = planBurn({ restaurantAvailable: rb.available, networkAvailable: nb.available, due: input.due - rValue, requested: input.burnPoints, networkAllowed: canBurnNetwork(state.networkMembers, state.restaurantId) }, s.points, s.network);
    newTxns.push(...burnTxns(plan, { restaurantId: state.restaurantId, branchId: input.branchId ?? null, customerId: m.id, checkId: input.checkId, at: input.at }, after).map((t) => ({ ...t, id: `${t.id}-pp` })));
    burnedValue = plan.value;
    burnedPts += plan.fromRestaurant + plan.fromNetwork;
  }
  // earn on what is paid in money (lines scaled down by the points/reward value)
  const paidShare = input.due > 0 ? Math.max(0, (input.due - burnedValue - rValue) / input.due) : 0;
  const lines = input.lines.map((l) => ({ ...l, net: Math.floor(l.net * paidShare) }));
  const e = computeEarn(earnCtx({ ...state, txns: [...state.txns, ...newTxns] }, m, { ...input, lines }, input.checkId), s.points, s.network, { blocked: m.blocked });
  newTxns.push(...e.txns);
  // stamps
  let stampRewards = 0;
  const stamps = s.cards.stampCards.map((c) => {
    const r = addStamps(c, m.stamps.find((x) => x.cardId === c.id) ?? null, input.lines, input.at);
    stampRewards += r.rewards;
    return r.state;
  });
  const spend = input.lines.reduce((a, l) => a + Math.max(0, l.net), 0);
  const year = cairoParts(input.at).y;
  const updated: Member = {
    ...m,
    stamps: stamps.filter((x) => x.stamps > 0 || x.rewardsIssued > 0 || m.stamps.some((y) => y.cardId === x.cardId)),
    visits: [...m.visits, { at: input.at, spend, branchId: input.branchId ?? "", restaurantId: state.restaurantId, categories: [...new Set(input.lines.map((l) => l.categoryId).filter((x): x is string => !!x))] }],
    birthdayUsedYear: e.birthdayApplied ? year : m.birthdayUsedYear,
  };
  const txns = [...state.txns, ...newTxns];
  // tier (instant upgrade only — downgrades happen at the periodic review)
  const cur = state.tiers.find((t) => t.customerId === m.id) ?? null;
  const value = qualifyingValue(
    txns.filter((t) => t.customerId === m.id && t.wallet === "restaurant" && (t.kind === "earn" || t.kind === "bonus")).map((t) => ({ at: t.at, points: t.points, spend: t.spend, visit: t.kind === "earn" })),
    s.tiers,
    now,
  );
  const ev = evaluateTier(cur, value, s.tiers, now, false);
  let tierChange: CommitResult["tierChange"] = null;
  let tiers = state.tiers;
  if (!cur || ev.tierId !== cur.tierId) {
    tierChange = cur ? { from: cur.tierId, to: ev.tierId } : null;
    const row = { customerId: m.id, tierId: ev.tierId, since: input.at, graceUntil: null, lastReviewAt: cur?.lastReviewAt ?? null, history: [...(cur?.history ?? []), { at: input.at, from: cur?.tierId ?? null, to: ev.tierId, reason: "upgrade" as const }] };
    tiers = cur ? state.tiers.map((t) => (t.customerId === m.id ? row : t)) : [...state.tiers, row];
  }
  const rewards = input.rewardId ? state.rewards.map((r) => (r.id === input.rewardId && r.stock !== null ? { ...r, stock: r.stock - 1 } : r)) : state.rewards;
  return {
    state: { ...state, txns, members: state.members.map((x) => (x.id === m.id ? updated : x)), tiers, rewards, audit: [...state.audit, { at: input.at, actor: "pos", action: "loyalty.commit", detail: `${input.checkId}: +${e.restaurantPoints}/${e.networkPoints} −${burnedPts}` }] },
    earned: { restaurant: e.restaurantPoints, network: e.networkPoints },
    burned: { points: burnedPts, value: burnedValue + rValue },
    rewardValue: rValue,
    stampRewards,
    tierChange,
    duplicate: false,
  };
}

/** Refund / void: reverse the earn proportionally; a full void also gives back the points that were burned. */
export function posReverse(state: GrowthState, input: { checkId: string; refundBp: number; at: string }): { state: GrowthState; reversed: number; restored: number } {
  const rev = reverseEarn(state.txns, input.checkId, input.refundBp, input.at);
  const back = input.refundBp >= 10_000 ? restoreBurn(state.txns, input.checkId, input.at) : [];
  return {
    state: { ...state, txns: [...state.txns, ...rev, ...back], audit: [...state.audit, { at: input.at, actor: "pos", action: "loyalty.reverse", detail: `${input.checkId} ${input.refundBp / 100}%` }] },
    reversed: -rev.reduce((a, t) => a + t.points, 0),
    restored: back.reduce((a, t) => a + t.points, 0),
  };
}

/** Quick-create a member from the till (phone + name). */
export function posEnroll(state: GrowthState, input: { phone: string; name: string; at: string; consentWhatsapp: boolean }): { state: GrowthState; member: Member } {
  const phone = normalizePhone(input.phone);
  if (!phone) throw new Error("bad_phone");
  const existing = state.members.find((m) => m.phone === phone);
  if (existing) return { state, member: existing };
  const id = `mem-${phone}`;
  const member: Member = { id, restaurantId: state.restaurantId, name: input.name.trim() || phone, phone, birthday: null, joinedAt: input.at, visits: [], consent: { whatsapp: input.consentWhatsapp, sms: false, email: false, push: false }, unsubscribed: [], stamps: [], birthdayUsedYear: null, openHours: [], referredBy: null, blocked: false };
  return { state: { ...state, members: [...state.members, member], audit: [...state.audit, { at: input.at, actor: "pos", action: "loyalty.enroll", detail: maskPhone(phone) }] }, member };
}
