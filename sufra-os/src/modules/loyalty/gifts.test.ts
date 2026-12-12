import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import { validGiftCode } from "@/lib/promo";
import type { GiftCardRow, GiftLedgerRow } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import { corporateCsv, corporateQuote, dueEGifts, eGiftText, expireGift, GiftError, issueCard, issueCorporate, ledgerBalance, liabilityReport, redeemGift, referralGifts, refundGift, scheduleEGift, topUpGift, waLink } from "./gifts";

const S = DEFAULT_SETTINGS.gifts;
const AT = "2026-12-12T10:00:00.000Z";
const seq = (seed = 1) => {
  let x = seed;
  return () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646;
};

describe("gift cards", () => {
  it("issue: valid code, expiry, PIN only above the threshold, amount range", () => {
    const { card, ledger } = issueCard({ restaurantId: "r", amount: major(250), at: AT, source: "pos", random: seq() }, S);
    expect(validGiftCode(card.code)).toBe(true);
    expect(card.expiresAt).toBe("2029-12-12T10:00:00.000Z");
    expect(card.pin).toBeNull();
    expect(ledger.kind).toBe("issue");
    expect(issueCard({ restaurantId: "r", amount: major(1000), at: AT, source: "pos", random: seq() }, S).card.pin).toMatch(/^\d{4}$/);
    expect(() => issueCard({ restaurantId: "r", amount: major(20), at: AT, source: "pos" }, S)).toThrowError("amount_range");
    expect(issueCard({ restaurantId: "r", amount: major(75), at: AT, source: "pos" }, S).card.initial).toBe(major(75));
  });
  it("purchase velocity limit", () => {
    expect(() => issueCard({ restaurantId: "r", amount: major(100), at: AT, source: "online", purchasesToday: 5 }, S)).toThrowError("velocity");
  });
  it("partial redeem, top-up, refund; ledger always equals the balance", () => {
    let { card } = issueCard({ restaurantId: "r", amount: major(500), at: AT, source: "pos", random: seq(3) }, S);
    const rows: GiftLedgerRow[] = [{ id: "i", restaurantId: "r", branchId: null, code: card.code, kind: "issue", amount: major(500), balanceAfter: major(500), at: AT, actorId: null }];
    const a = redeemGift(card, major(120), AT, S);
    card = a.card;
    rows.push(a.ledger);
    const b = topUpGift(card, major(100), AT, S);
    card = b.card;
    rows.push(b.ledger);
    const c = refundGift(card, major(20), AT);
    card = c.card;
    rows.push(c.ledger);
    expect(card.balance).toBe(major(500));
    expect(ledgerBalance(rows, card.code)).toBe(card.balance);
    const all = redeemGift(card, major(500), AT, S);
    expect(all.card.status).toBe("redeemed");
  });
  it("PIN required and checked; partial can be switched off", () => {
    const { card } = issueCard({ restaurantId: "r", amount: major(1000), at: AT, source: "pos", random: seq(5) }, S);
    expect(() => redeemGift(card, major(10), AT, S)).toThrowError("pin_required");
    expect(() => redeemGift(card, major(10), AT, S, "0000")).toThrowError(GiftError);
    expect(redeemGift(card, major(10), AT, S, card.pin!).taken).toBe(major(10));
    const small = issueCard({ restaurantId: "r", amount: major(100), at: AT, source: "pos", random: seq(6) }, S).card;
    expect(() => redeemGift(small, major(10), AT, { ...S, allowPartial: false })).toThrowError("partial_off");
    expect(() => topUpGift(small, major(10), AT, { ...S, allowTopUp: false })).toThrowError("topup_off");
  });
  it("expiry turns the remaining balance into breakage", () => {
    const { card } = issueCard({ restaurantId: "r", amount: major(100), at: "2023-01-01T00:00:00Z", source: "pos", random: seq(8) }, S);
    const x = expireGift(card, AT)!;
    expect(x.card).toMatchObject({ status: "expired", balance: 0 });
    expect(x.ledger).toMatchObject({ kind: "expire", amount: major(100) });
    expect(expireGift(issueCard({ restaurantId: "r", amount: major(100), at: AT, source: "pos" }, S).card, AT)).toBeNull();
  });
});

describe("e-gift", () => {
  it("WhatsApp link with the normalised number and encoded text", () => {
    expect(waLink("+20 100 555 1201", "هدية 🎁")).toBe(`https://wa.me/201005551201?text=${encodeURIComponent("هدية 🎁")}`);
    expect(() => waLink("123", "x")).toThrowError("bad_phone");
    expect(eGiftText("ar", { fromName: "منى", toName: "سارة", restaurant: "Demo", amountLabel: "٢٥٠ ج", code: "GC-1", message: "", link: "https://x" })).toContain("منى بعتلك هدية");
  });
  it("schedules in the future, sends now for past times, refuses too far", () => {
    const base = { id: "g", code: "GC-1", from: { name: "a", phone: "01005551201" }, to: { name: "b", phone: "01115551202" }, message: "x".repeat(400), now: AT, text: "hi" };
    const later = scheduleEGift({ ...base, deliverAt: "2026-12-24T08:00:00.000Z" }, S);
    expect(later.status).toBe("scheduled");
    expect(later.message).toHaveLength(280);
    expect(scheduleEGift({ ...base, deliverAt: "2020-01-01T00:00:00Z" }, S).status).toBe("sent");
    expect(() => scheduleEGift({ ...base, deliverAt: "2028-12-24T08:00:00Z" }, S)).toThrowError("schedule_range");
    expect(dueEGifts([later], "2026-12-24T08:00:00.000Z")).toHaveLength(1);
    expect(dueEGifts([later], AT)).toHaveLength(0);
  });
});

describe("corporate & referral", () => {
  it("volume tiers", () => {
    expect(corporateQuote(10, major(100), S).discountBp).toBe(0);
    expect(corporateQuote(50, major(100), S)).toMatchObject({ discountBp: 500, gross: major(5000), price: major(4750) });
    expect(corporateQuote(250, major(100), S).discountBp).toBe(1000);
    expect(() => corporateQuote(1001, major(100), S)).toThrowError("bulk_range");
    expect(() => corporateQuote(0, major(100), S)).toThrowError("bulk_range");
  });
  it("issues unique valid codes at face value and a CSV", () => {
    const r = issueCorporate({ id: "co1", restaurantId: "r", company: "شركة النور", taxId: "123-456-789", qty: 60, faceValue: major(250), invoiceNo: null, at: AT }, S, seq(11));
    expect(new Set(r.order.codes).size).toBe(60);
    expect(r.cards.every((c) => validGiftCode(c.code) && c.initial === major(250) && c.corporateOrderId === "co1")).toBe(true);
    expect(r.order).toMatchObject({ status: "issued", discountBp: 500, price: major(14_250) });
    expect(corporateCsv(r.cards).split("\n")).toHaveLength(61);
  });
  it("referral gifts both sides after a qualifying first visit", () => {
    const base = { refereeFirstSpend: major(200), minSpend: major(150), referrerPoints: 100, alreadyRewarded: false, selfReferral: false };
    expect(referralGifts(base, S)).toEqual({ referrerPoints: 100, refereeGift: major(50) });
    expect(referralGifts({ ...base, refereeFirstSpend: major(100) }, S)).toBeNull();
    expect(referralGifts({ ...base, selfReferral: true }, S)).toBeNull();
  });
});

describe("liability report", () => {
  const card = (code: string, issuedAt: string, balance: number, status: GiftCardRow["status"], expiresAt: string | null): GiftCardRow => ({ code, restaurantId: "r", initial: major(100), balance: major(balance), status, issuedAt, expiresAt, source: "pos", corporateOrderId: null, pin: null, purchaserPhone: null });
  const cards = [
    card("A", "2026-11-01T00:00:00Z", 100, "active", "2029-11-01T00:00:00Z"),
    card("B", "2026-05-01T00:00:00Z", 40, "active", "2026-12-30T00:00:00Z"),
    card("C", "2025-01-01T00:00:00Z", 0, "redeemed", null),
    card("D", "2023-01-01T00:00:00Z", 0, "expired", "2025-01-01T00:00:00Z"),
  ];
  const L = (code: string, kind: GiftLedgerRow["kind"], amount: number): GiftLedgerRow => ({ id: code + kind, restaurantId: "r", branchId: null, code, kind, amount: major(amount), balanceAfter: 0, at: AT, actorId: null });
  const ledger = [L("A", "issue", 100), L("B", "issue", 100), L("B", "redeem", 60), L("C", "issue", 100), L("C", "redeem", 100), L("D", "issue", 100), L("D", "redeem", 75), L("D", "expire", 25)];
  it("outstanding, aging, expiring in 30 days, breakage and a balanced journal", () => {
    const r = liabilityReport(cards, ledger, AT, S);
    expect(r.outstanding).toBe(major(140));
    expect(r.aging.find((a) => a.bucket === "0-90")?.amount).toBe(major(100));
    expect(r.aging.find((a) => a.bucket === "181-365")?.amount).toBe(major(40));
    expect(r.expiring30).toBe(major(40));
    expect(r.breakageRate).toBeCloseTo(25 / 200);
    expect(r.breakageEstimate).toBe(major(5));
    expect(r.recognizedBreakage).toBe(major(25));
    const dr = r.journal.reduce((a, j) => a + j.debit, 0);
    const cr = r.journal.reduce((a, j) => a + j.credit, 0);
    expect(dr).toBe(cr);
    expect(liabilityReport(cards, ledger, AT, { ...S, breakage: "proportional" }).breakageEstimate).toBe(Math.round(major(140) * 0.125));
  });
});
