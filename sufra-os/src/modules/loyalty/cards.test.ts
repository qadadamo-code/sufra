import { describe, expect, it } from "vitest";
import type { LoyaltyCard, StampCardDef } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS, DEFAULT_TIERS, missingSetup } from "./settings";
import { addStamps, applePassJson, blockCard, cardNumber, formatCardNumber, googleLoyaltyObject, luhnDigit, maskPhone, normalizePhone, qrPayload, replaceCard, stampRewardsOpen, useStampReward, validCardNumber, verifyQr } from "./cards";

const NOW = new Date("2026-12-12T10:00:00Z");

describe("card numbers", () => {
  it("Luhn check digit", () => {
    expect(luhnDigit("7992739871")).toBe(3);
  });
  it("deterministic per customer, valid, typo caught", () => {
    const n = cardNumber("mem-001");
    expect(n).toBe(cardNumber("mem-001"));
    expect(n).toMatch(/^SUF\d{12}$/);
    expect(validCardNumber(n)).toBe(true);
    const typo = n.slice(0, -2) + ((Number(n.at(-2)) + 1) % 10) + n.at(-1);
    expect(validCardNumber(typo)).toBe(false);
    expect(validCardNumber(formatCardNumber(n))).toBe(true);
    expect(cardNumber("mem-002")).not.toBe(n);
  });
});

describe("rotating QR", () => {
  const n = cardNumber("mem-001");
  it("verifies inside the window ±1 and rejects stale/forged codes", () => {
    const p = qrPayload(n, NOW, "s3cret", 60);
    expect(verifyQr(p, NOW, "s3cret", 60)).toEqual({ ok: true, number: n });
    expect(verifyQr(p, new Date(NOW.getTime() + 60_000), "s3cret", 60).ok).toBe(true);
    expect(verifyQr(p, new Date(NOW.getTime() + 5 * 60_000), "s3cret", 60)).toEqual({ ok: false, reason: "expired" });
    expect(verifyQr(p, NOW, "other", 60)).toEqual({ ok: false, reason: "signature" });
    expect(verifyQr(p.replace(n, cardNumber("mem-009")), NOW, "s3cret", 60)).toEqual({ ok: false, reason: "signature" });
    expect(verifyQr("hello", NOW, "s3cret", 60)).toEqual({ ok: false, reason: "format" });
  });
  it("static code when rotation is 0", () => {
    const p = qrPayload(n, NOW, "k", 0);
    expect(verifyQr(p, new Date("2030-01-01"), "k", 0).ok).toBe(true);
  });
});

describe("phones", () => {
  it("normalises Egyptian mobiles in every common form", () => {
    for (const x of ["01005551201", "+201005551201", "00201005551201", "201005551201", "1005551201", "0100 555 1201", "٠١٠٠٥٥٥١٢٠١"]) expect(normalizePhone(x)).toBe("01005551201");
    expect(normalizePhone("01305551201")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
  });
  it("masks all but the last digits", () => {
    expect(maskPhone("01005551201", 4)).toBe("•••••••1201");
  });
});

describe("wallet passes", () => {
  const f = { card: { number: cardNumber("m") }, memberName: "منى", points: 420, tier: DEFAULT_TIERS[2], restaurantName: "Demo", qr: "SUFRA1.x" };
  it("apple pass.json carries points, tier and the QR", () => {
    const p = applePassJson(f, DEFAULT_SETTINGS.cards, { passTypeId: "pass.demo", teamId: "TEAM" });
    expect(p.storeCard.primaryFields[0].value).toBe(420);
    expect(p.barcodes[0]).toMatchObject({ format: "PKBarcodeFormatQR", message: "SUFRA1.x" });
    expect(p.serialNumber).toBe(f.card.number);
  });
  it("google loyalty object", () => {
    const g = googleLoyaltyObject(f, { issuerId: "338", classSuffix: "demo" });
    expect(g.id).toBe(`338.${f.card.number}`);
    expect(g.loyaltyPoints.balance.int).toBe(420);
  });
  it("gated on owner keys", () => {
    expect(missingSetup("appleWallet", new Set())).toBe("APPLE_PASS_TYPE_ID");
    expect(missingSetup("googleWallet", new Set(["GOOGLE_WALLET_ISSUER_ID"]))).toBe("GOOGLE_WALLET_SA_KEY");
    expect(missingSetup("googleWallet", new Set(["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SA_KEY"]))).toBeNull();
  });
});

describe("stamp cards", () => {
  const card: StampCardDef = { id: "st", name: { ar: "", en: "" }, itemIds: ["latte"], categoryIds: ["cat-coffee"], required: 9, rewardItemId: null, expiryDays: 180, maxPerVisit: 3, active: true };
  const latte = (qty: number) => [{ itemId: "latte", categoryId: "cat-coffee", qty }, { itemId: "cake", categoryId: "cat-dessert", qty: 5 }];
  it("buy 9 get the 10th: a reward at 9 stamps, extra rolls over", () => {
    const r = addStamps(card, { cardId: "st", stamps: 8, firstStampAt: "2026-12-01T00:00:00Z", rewardsIssued: 0, rewardsUsed: 0 }, latte(3), NOW.toISOString());
    expect(r).toMatchObject({ added: 3, rewards: 1 });
    expect(r.state.stamps).toBe(2);
    expect(stampRewardsOpen(r.state)).toBe(1);
    expect(useStampReward(r.state).rewardsUsed).toBe(1);
    expect(() => useStampReward(useStampReward(r.state))).toThrow();
  });
  it("caps stamps per visit and ignores other items", () => {
    expect(addStamps(card, null, latte(10), NOW.toISOString()).added).toBe(3);
    expect(addStamps(card, null, [{ itemId: "cake", categoryId: "cat-dessert", qty: 4 }], NOW.toISOString()).added).toBe(0);
  });
  it("expires a stale card before stamping", () => {
    const r = addStamps(card, { cardId: "st", stamps: 7, firstStampAt: "2026-01-01T00:00:00Z", rewardsIssued: 0, rewardsUsed: 0 }, latte(1), NOW.toISOString());
    expect(r.expired).toBe(true);
    expect(r.state.stamps).toBe(1);
  });
});

describe("card lifecycle", () => {
  const c: LoyaltyCard = { id: "c1", restaurantId: "r", customerId: "m1", number: cardNumber("m1"), status: "active", issuedAt: "", replacedBy: null, walletApple: "installed", walletGoogle: "none" };
  it("block and replace keep the member, change the number", () => {
    expect(blockCard(c).status).toBe("blocked");
    expect(() => blockCard(blockCard(c))).toThrow();
    const r = replaceCard(c, "c2", NOW.toISOString(), "SUF");
    expect(r.old).toMatchObject({ status: "replaced", replacedBy: "c2" });
    expect(r.fresh.customerId).toBe("m1");
    expect(r.fresh.number).not.toBe(c.number);
    expect(validCardNumber(r.fresh.number)).toBe(true);
  });
});
