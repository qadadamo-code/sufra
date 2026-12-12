import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { GrowthState } from "@/data/loyaltyTypes";
import { buildSeed } from "./seed";
import { DEV_QR_SECRET, posCommit, posEnroll, posLookup, posQuote, posReverse } from "./posBridge";
import { qrPayload } from "./cards";
import { walletBalance } from "./points";
import { ledgerBalance } from "./gifts";

const NOW = "2026-12-12T12:00:00.000Z";
const fresh = (): GrowthState => buildSeed(NOW);

describe("seed", () => {
  it("is deterministic, generic and internally consistent", () => {
    const a = fresh();
    expect(JSON.stringify(buildSeed(NOW).members.slice(0, 3))).toBe(JSON.stringify(a.members.slice(0, 3)));
    expect(a.members.length).toBeGreaterThanOrEqual(40);
    expect(new Set(a.tiers.map((t) => t.tierId)).size).toBeGreaterThanOrEqual(3);
    for (const c of a.giftCards) expect(ledgerBalance(a.giftLedger, c.code)).toBe(c.balance);
  });
});

describe("POS bridge", () => {
  it("looks up by phone in any format, card number and rotating QR; blocks blocked cards", () => {
    const s = fresh();
    const m = s.members[0];
    const r = posLookup(s, `+2${m.phone}`, new Date(NOW));
    expect(r.ok && r.member.member.id).toBe(m.id);
    expect(r.ok && r.member.maskedPhone.endsWith(m.phone.slice(-4))).toBe(true);
    const card = s.cards.find((c) => c.customerId === m.id)!;
    expect(posLookup(s, card.number, new Date(NOW)).ok).toBe(true);
    const qr = qrPayload(card.number, new Date(NOW), DEV_QR_SECRET, s.settings.cards.qrRotationSeconds);
    expect(posLookup(s, qr, new Date(NOW)).ok).toBe(true);
    expect(posLookup(s, qr, new Date(Date.parse(NOW) + 10 * 60_000))).toEqual({ ok: false, reason: "qr_expired" });
    const blocked = s.cards.find((c) => c.status === "blocked")!;
    expect(posLookup(s, blocked.number, new Date(NOW))).toEqual({ ok: false, reason: "card_blocked" });
    expect(posLookup(s, "01299999999", new Date(NOW))).toEqual({ ok: false, reason: "not_found" });
    expect(posLookup(s, "12", new Date(NOW))).toEqual({ ok: false, reason: "bad_phone" });
  });

  it("quote → commit (burn + earn on the paid part + stamps) → idempotent → full void restores", () => {
    let s = fresh();
    const m = s.members.find((x) => walletBalance(s.txns, x.id, "restaurant", new Date(NOW)).available >= 400)!;
    const before = walletBalance(s.txns, m.id, "restaurant", new Date(NOW)).balance;
    const lines = [{ itemId: "latte", categoryId: "cat-coffee", qty: 2, net: major(120) }, { itemId: "kofta", categoryId: "cat-grills", qty: 1, net: major(280) }];
    const at = "2026-12-12T12:30:00.000Z";
    const q = posQuote(s, { customerId: m.id, lines, due: major(400), channel: "dine_in", at });
    expect(q.earn.restaurant).toBeGreaterThan(0);
    expect(q.burn.maxValue).toBeLessThanOrEqual(major(200));
    expect(q.stamps.find((x) => x.cardId === "st-coffee")?.added).toBe(2);
    const r = posCommit(s, { checkId: "chk-test", customerId: m.id, lines, due: major(400), channel: "dine_in", at, burnPoints: 300 });
    expect(r.burned).toEqual({ points: 300, value: major(30) });
    expect(r.earned.restaurant).toBeGreaterThan(0);
    s = r.state;
    const mid = walletBalance(s.txns, m.id, "restaurant", new Date(at)).balance;
    expect(mid).toBe(before - 300 + r.earned.restaurant);
    expect(posCommit(s, { checkId: "chk-test", customerId: m.id, lines, due: major(400), channel: "dine_in", at }).duplicate).toBe(true);
    const v = posReverse(s, { checkId: "chk-test", refundBp: 10_000, at });
    expect(v.reversed).toBe(r.earned.restaurant + r.earned.network);
    expect(v.restored).toBe(300);
    expect(walletBalance(v.state.txns, m.id, "restaurant", new Date(at)).balance).toBe(before);
    expect(v.state.audit.at(-1)?.action).toBe("loyalty.reverse");
  });

  it("large burns need the guest's OTP", () => {
    const s = fresh();
    const m = s.members.find((x) => walletBalance(s.txns, x.id, "restaurant", new Date(NOW)).available >= 700);
    if (!m) return;
    const lines = [{ itemId: "x", categoryId: null, qty: 1, net: major(2000) }];
    expect(() => posCommit(s, { checkId: "k", customerId: m.id, lines, due: major(2000), channel: "dine_in", at: NOW, burnPoints: 600 })).toThrowError("otp_required");
    expect(posCommit(s, { checkId: "k", customerId: m.id, lines, due: major(2000), channel: "dine_in", at: NOW, burnPoints: 600, otpVerified: true }).burned.points).toBe(600);
  });

  it("enrolls a walk-in by phone; first order bonus on the first paid check", () => {
    const e = posEnroll(fresh(), { phone: "0111 222 3333", name: "زبون جديد", at: NOW, consentWhatsapp: true });
    expect(e.member.phone).toBe("01112223333");
    expect(posEnroll(e.state, { phone: "+201112223333", name: "x", at: NOW, consentWhatsapp: false }).member.id).toBe(e.member.id);
    const r = posCommit(e.state, { checkId: "first", customerId: e.member.id, lines: [{ itemId: "x", categoryId: null, qty: 1, net: major(100) }], due: major(100), channel: "dine_in", at: NOW });
    expect(r.earned.restaurant).toBe(10 + 5 + 50);
    expect(() => posEnroll(fresh(), { phone: "123", name: "", at: NOW, consentWhatsapp: false })).toThrowError("bad_phone");
  });
});
