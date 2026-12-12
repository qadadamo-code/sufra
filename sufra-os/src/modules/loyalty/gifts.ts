/**
 * Gifts (pure), on top of src/lib/promo/giftcards (codes with check char, partial redeem, top-up): e-gift to a friend
 * with a WhatsApp link, scheduled delivery, referral gifts for both sides, corporate bulk codes with volume pricing,
 * an append-only redemption ledger and the liability report finance needs (aging, expiring, breakage, journal). Spec §4.
 */
import { giftCardCode, redeemCard, topUp, refundToCard, type GiftCardState } from "@/lib/promo";
import { roundMinor, type Units } from "@/lib/money";
import type { CorporateOrder, EGift, GiftCardRow, GiftLedgerKind, GiftLedgerRow, GiftSettings } from "@/data/loyaltyTypes";
import { normalizePhone } from "./cards";
import { addDays, addMonths, DAY_MS } from "./time";

export class GiftError extends Error {
  constructor(public code: "amount_range" | "velocity" | "schedule_range" | "bulk_range" | "pin_required" | "pin_wrong" | "bad_phone" | "topup_off" | "partial_off") {
    super(code);
  }
}

export function checkAmount(amount: Units, s: GiftSettings): void {
  if (!s.denominations.includes(amount) && (amount < s.customMin || amount > s.customMax)) throw new GiftError("amount_range");
}

export function issueCard(input: { restaurantId: string; amount: Units; at: string; source: GiftCardRow["source"]; purchaserPhone?: string | null; purchasesToday?: number; random?: () => number; corporateOrderId?: string | null }, s: GiftSettings): { card: GiftCardRow; ledger: GiftLedgerRow } {
  checkAmount(input.amount, s);
  if (input.source !== "corporate" && input.source !== "referral" && (input.purchasesToday ?? 0) >= s.maxPerPurchaserPerDay) throw new GiftError("velocity");
  const code = giftCardCode(input.random);
  const pin = input.amount >= s.pinAbove ? String(1000 + Math.floor((input.random ?? Math.random)() * 9000)) : null;
  const card: GiftCardRow = {
    code,
    restaurantId: input.restaurantId,
    initial: input.amount,
    balance: input.amount,
    status: "active",
    issuedAt: input.at,
    expiresAt: s.expiryMonths > 0 ? addMonths(input.at, s.expiryMonths) : null,
    source: input.source,
    corporateOrderId: input.corporateOrderId ?? null,
    pin,
    purchaserPhone: input.purchaserPhone ?? null,
  };
  return { card, ledger: ledgerRow(card, "issue", input.amount, input.at) };
}

const ledgerRow = (c: GiftCardRow, kind: GiftLedgerKind, amount: Units, at: string, actorId: string | null = null, branchId: string | null = null): GiftLedgerRow => ({ id: `gl-${c.code}-${kind}-${at}`, restaurantId: c.restaurantId, branchId, code: c.code, kind, amount, balanceAfter: c.balance, at, actorId });

const toState = (c: GiftCardRow): GiftCardState => ({ code: c.code, initial: c.initial, balance: c.balance, status: c.status, expiresAt: c.expiresAt });

/** Redeem as a tender (partial allowed unless switched off; PIN above the threshold). */
export function redeemGift(c: GiftCardRow, amount: Units, at: string, s: GiftSettings, pin?: string): { card: GiftCardRow; ledger: GiftLedgerRow; taken: Units } {
  if (c.pin) {
    if (!pin) throw new GiftError("pin_required");
    if (pin !== c.pin) throw new GiftError("pin_wrong");
  }
  if (!s.allowPartial && amount !== c.balance) throw new GiftError("partial_off");
  const r = redeemCard(toState(c), amount, new Date(at));
  const card = { ...c, balance: r.card.balance, status: r.card.status } as GiftCardRow;
  return { card, ledger: ledgerRow(card, "redeem", r.taken, at), taken: r.taken };
}

export function topUpGift(c: GiftCardRow, amount: Units, at: string, s: GiftSettings): { card: GiftCardRow; ledger: GiftLedgerRow } {
  if (!s.allowTopUp) throw new GiftError("topup_off");
  const r = topUp(toState(c), amount, new Date(at));
  const card = { ...c, balance: r.balance, status: r.status } as GiftCardRow;
  return { card, ledger: ledgerRow(card, "topup", amount, at) };
}

export function refundGift(c: GiftCardRow, amount: Units, at: string): { card: GiftCardRow; ledger: GiftLedgerRow } {
  const r = refundToCard(toState(c), amount);
  const card = { ...c, balance: r.balance, status: r.status } as GiftCardRow;
  return { card, ledger: ledgerRow(card, "refund", amount, at) };
}

/** Expire a lapsed card: the remaining balance becomes breakage. */
export function expireGift(c: GiftCardRow, at: string): { card: GiftCardRow; ledger: GiftLedgerRow } | null {
  if (c.status !== "active" || !c.expiresAt || Date.parse(c.expiresAt) > Date.parse(at)) return null;
  const amount = c.balance;
  const card: GiftCardRow = { ...c, balance: 0, status: "expired" };
  return { card, ledger: ledgerRow(card, "expire", amount, at) };
}

/** Balance implied by the ledger (issue/topup/refund +, redeem/expire/void −). Must equal the card balance. */
export const ledgerBalance = (rows: GiftLedgerRow[], code: string) => rows.filter((r) => r.code === code).reduce((a, r) => a + (r.kind === "issue" || r.kind === "topup" || r.kind === "refund" ? r.amount : -r.amount), 0);

/* ───────────── e-gift ───────────── */

/** wa.me click-to-chat link (the WhatsApp Cloud API notifier replaces it once WHATSAPP_TOKEN is set). */
export function waLink(phone: string, text: string): string {
  const p = normalizePhone(phone);
  if (!p) throw new GiftError("bad_phone");
  return `https://wa.me/2${p}?text=${encodeURIComponent(text)}`;
}

export function eGiftText(lang: "ar" | "en", g: { fromName: string; toName: string; restaurant: string; amountLabel: string; code: string; message: string; link: string }) {
  return lang === "ar"
    ? `🎁 ${g.toName}، ${g.fromName} بعتلك هدية ${g.amountLabel} من ${g.restaurant}!\n${g.message ? `«${g.message}»\n` : ""}الكود: ${g.code}\n${g.link}`
    : `🎁 ${g.toName}, ${g.fromName} sent you a ${g.amountLabel} gift from ${g.restaurant}!\n${g.message ? `"${g.message}"\n` : ""}Code: ${g.code}\n${g.link}`;
}

export function scheduleEGift(input: { id: string; code: string; from: EGift["from"]; to: EGift["to"]; message: string; deliverAt: string | null; now: string; text: string }, s: GiftSettings): EGift {
  const deliverAt = !input.deliverAt || Date.parse(input.deliverAt) < Date.parse(input.now) ? input.now : input.deliverAt;
  if (Date.parse(deliverAt) - Date.parse(input.now) > s.scheduleMaxDays * DAY_MS) throw new GiftError("schedule_range");
  return { id: input.id, code: input.code, from: input.from, to: input.to, message: input.message.slice(0, 280), deliverAt, status: deliverAt === input.now ? "sent" : "scheduled", link: waLink(input.to.phone, input.text) };
}

/** E-gifts whose time has come. */
export const dueEGifts = (gifts: EGift[], now: string) => gifts.filter((g) => g.status === "scheduled" && Date.parse(g.deliverAt) <= Date.parse(now));

/* ───────────── corporate ───────────── */

export function corporateDiscount(qty: number, s: GiftSettings): number {
  let bp = 0;
  for (const t of s.corporateTiers) if (qty >= t.minQty) bp = Math.max(bp, t.discountBp);
  return bp;
}

export function corporateQuote(qty: number, faceValue: Units, s: GiftSettings): { discountBp: number; gross: Units; discount: Units; price: Units } {
  if (!Number.isInteger(qty) || qty < 1 || qty > s.corporateMaxCodes) throw new GiftError("bulk_range");
  checkAmount(faceValue, s);
  const gross = qty * faceValue;
  const discountBp = corporateDiscount(qty, s);
  const discount = roundMinor((gross * discountBp) / 10_000);
  return { discountBp, gross, discount, price: gross - discount };
}

/** Issue `qty` unique codes for a paid corporate order. Liability = face value; the discount is a marketing cost. */
export function issueCorporate(order: Omit<CorporateOrder, "codes" | "status" | "discountBp" | "price">, s: GiftSettings, random: () => number = Math.random): { order: CorporateOrder; cards: GiftCardRow[]; ledger: GiftLedgerRow[] } {
  const q = corporateQuote(order.qty, order.faceValue, s);
  const cards: GiftCardRow[] = [];
  const ledger: GiftLedgerRow[] = [];
  const seen = new Set<string>();
  while (cards.length < order.qty) {
    const r = issueCard({ restaurantId: order.restaurantId, amount: order.faceValue, at: order.at, source: "corporate", random, corporateOrderId: order.id }, s);
    if (seen.has(r.card.code)) continue;
    seen.add(r.card.code);
    cards.push(r.card);
    ledger.push(r.ledger);
  }
  return { order: { ...order, codes: cards.map((c) => c.code), status: "issued", discountBp: q.discountBp, price: q.price }, cards, ledger };
}

/** CSV the company receives (code, amount, PIN, expiry). */
export const corporateCsv = (cards: GiftCardRow[]) => ["code,amount_egp,pin,expires", ...cards.map((c) => `${c.code},${c.initial / 100_000},${c.pin ?? ""},${c.expiresAt?.slice(0, 10) ?? ""}`)].join("\n");

/* ───────────── referral gifts (both sides) ───────────── */

export interface ReferralGift {
  referrerPoints: number;
  refereeGift: Units;
}

export function referralGifts(input: { refereeFirstSpend: Units; minSpend: Units; referrerPoints: number; alreadyRewarded: boolean; selfReferral: boolean }, s: GiftSettings): ReferralGift | null {
  if (input.alreadyRewarded || input.selfReferral || input.refereeFirstSpend < input.minSpend) return null;
  return { referrerPoints: input.referrerPoints, refereeGift: s.referralRefereeGift };
}

/* ───────────── liability report ───────────── */

export interface LiabilityReport {
  outstanding: Units;
  cards: number;
  aging: { bucket: "0-90" | "91-180" | "181-365" | "365+"; amount: Units; cards: number }[];
  expiring30: Units;
  breakageRate: number;
  breakageEstimate: Units;
  recognizedBreakage: Units;
  sold: Units;
  redeemed: Units;
  journal: { account: string; name: string; debit: Units; credit: Units }[];
}

/**
 * Outstanding gift-card liability (account 2204), aged by issue date, what expires in 30 days, and a breakage estimate:
 * historic breakage rate (expired ÷ (expired + redeemed) on closed cards) × what is still outstanding.
 */
export function liabilityReport(cards: GiftCardRow[], ledger: GiftLedgerRow[], now: string, s: GiftSettings): LiabilityReport {
  const t = Date.parse(now);
  const open = cards.filter((c) => c.status === "active" && (!c.expiresAt || Date.parse(c.expiresAt) > t));
  const outstanding = open.reduce((a, c) => a + c.balance, 0);
  const bucketOf = (c: GiftCardRow) => {
    const d = (t - Date.parse(c.issuedAt)) / DAY_MS;
    return d <= 90 ? "0-90" : d <= 180 ? "91-180" : d <= 365 ? "181-365" : "365+";
  };
  const aging = (["0-90", "91-180", "181-365", "365+"] as const).map((bucket) => {
    const xs = open.filter((c) => bucketOf(c) === bucket);
    return { bucket, amount: xs.reduce((a, c) => a + c.balance, 0), cards: xs.length };
  });
  const in30 = Date.parse(addDays(now, 30));
  const expiring30 = open.filter((c) => c.expiresAt && Date.parse(c.expiresAt) <= in30).reduce((a, c) => a + c.balance, 0);
  const sum = (k: GiftLedgerKind) => ledger.filter((r) => r.kind === k).reduce((a, r) => a + r.amount, 0);
  const recognizedBreakage = sum("expire");
  const redeemed = sum("redeem") - sum("refund");
  const sold = sum("issue") + sum("topup");
  const closedRedeemed = ledger.filter((r) => r.kind === "redeem" && cards.find((c) => c.code === r.code && c.status !== "active")).reduce((a, r) => a + r.amount, 0);
  const breakageRate = recognizedBreakage + closedRedeemed > 0 ? recognizedBreakage / (recognizedBreakage + closedRedeemed) : 0.05;
  const breakageEstimate = s.breakage === "proportional" ? Math.round(outstanding * breakageRate) : Math.round(expiring30 * breakageRate);
  const journal = [
    { account: "1101", name: "Cash / card (sales of gift cards)", debit: sold, credit: 0 },
    { account: "2204", name: "Deposits & gift cards", debit: redeemed + recognizedBreakage, credit: sold },
    { account: "4xxx", name: "Revenue on redemption", debit: 0, credit: redeemed },
    { account: "4910", name: "Breakage (other income)", debit: 0, credit: recognizedBreakage },
  ];
  return { outstanding, cards: open.length, aging, expiring30, breakageRate, breakageEstimate, recognizedBreakage, sold, redeemed, journal };
}
