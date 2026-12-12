import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { AdCampaign } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import { adInvoice, adKpis, adTransition, billableClicks, charge, dayElapsedShare, effectiveCpc, HOUR_CURVE, labelOk, pacing, policyCheck, qualityScore, runAuction, suggestBid, targets, underFreqCap, validateCampaign, type Bidder } from "./ads";

const S = DEFAULT_SETTINGS.ads;
const creative = (h: string, b = "") => ({ creative: { headline: { ar: h, en: "" }, body: { ar: b, en: "" }, imageUrl: null } });

describe("approval state machine", () => {
  it("advertiser submits, only the platform approves/rejects", () => {
    expect(adTransition("draft", "submit", "advertiser")).toBe("pending_review");
    expect(() => adTransition("pending_review", "approve", "advertiser")).toThrowError("forbidden");
    expect(adTransition("pending_review", "approve", "platform")).toBe("approved");
    expect(adTransition("pending_review", "reject", "platform")).toBe("rejected");
    expect(adTransition("rejected", "edit", "advertiser")).toBe("draft");
    expect(adTransition("approved", "start", "system")).toBe("live");
    expect(adTransition("live", "pause", "advertiser")).toBe("paused");
    expect(adTransition("paused", "resume", "advertiser")).toBe("live");
    expect(() => adTransition("ended", "resume", "advertiser")).toThrow();
  });
});

describe("policy", () => {
  it("flags banned claims, phones, length, caps, price claims; normalises Arabic", () => {
    expect(policyCheck(creative("كشري سخن في وسط البلد"), S)).toEqual([]);
    expect(policyCheck(creative("الأفضل في مصر"), S)).toContain("banned_word");
    expect(policyCheck(creative("الافضل في مصر"), S)).toContain("banned_word");
    expect(policyCheck(creative("اطلب", "كلمنا ٠١٠١٢٣٤٥٦٧٨"), S)).toContain("phone_in_text");
    expect(policyCheck(creative("x".repeat(61)), S)).toContain("headline_length");
    expect(policyCheck({ creative: { headline: { ar: "", en: "BEST COFFEE" }, body: { ar: "", en: "" }, imageUrl: null } }, S)).toEqual(expect.arrayContaining(["all_caps", "empty"].slice(0, 1)));
    expect(policyCheck(creative("أرخص شاورما"), S)).toContain("price_claim");
    expect(policyCheck(creative(""), S)).toContain("empty");
  });
  it("the sponsored label cannot be removed", () => {
    expect(labelOk("مُموَّل", S)).toBe(true);
    expect(labelOk("Sponsored", S)).toBe(true);
    expect(labelOk("", S)).toBe(false);
  });
});

describe("targeting", () => {
  const c = { placement: "search_top" as const, targeting: { cities: ["cairo"], areas: ["zamalek"], cuisines: ["egyptian"] } };
  it("city/area/cuisine must match; search needs a query", () => {
    expect(targets(c, { placement: "search_top", city: "cairo", area: "zamalek", cuisine: null, date: "" })).toBe(true);
    expect(targets(c, { placement: "search_top", city: "cairo", area: "maadi", cuisine: null, date: "" })).toBe(false);
    expect(targets(c, { placement: "search_top", city: "alex", area: "zamalek", cuisine: null, date: "" })).toBe(false);
    expect(targets(c, { placement: "search_top", city: "cairo", area: null, cuisine: "italian", date: "" })).toBe(false);
    expect(targets(c, { placement: "search_top", city: "cairo", area: null, cuisine: null, date: "" })).toBe(false);
    expect(targets(c, { placement: "home_banner", city: "cairo", area: "zamalek", cuisine: null, date: "" })).toBe(false);
    expect(targets({ placement: "home_banner", targeting: { cities: [], areas: [], cuisines: [] } }, { placement: "home_banner", city: "alex", area: null, cuisine: null, date: "" })).toBe(true);
  });
});

describe("quality score & auction", () => {
  it("quality rises with CTR, bookings and rating; priors keep newcomers above zero", () => {
    const fresh = qualityScore({ impressions: 0, clicks: 0, bookings: 0, rating: 4, relevance: 1 }, S);
    const good = qualityScore({ impressions: 1000, clicks: 50, bookings: 12, rating: 4.7, relevance: 1 }, S);
    const bad = qualityScore({ impressions: 1000, clicks: 3, bookings: 0, rating: 2.5, relevance: 0.2 }, S);
    expect(fresh).toBeGreaterThan(0.3);
    expect(good).toBeGreaterThan(fresh);
    expect(bad).toBeLessThan(fresh);
    expect(good).toBeLessThanOrEqual(1);
  });
  const field: Bidder[] = [
    { id: "a", bidModel: "cpc", bid: major(5), qs: 0.5, bookingRate: 0.1 },
    { id: "b", bidModel: "cpc", bid: major(3), qs: 0.9, bookingRate: 0.1 },
    { id: "c", bidModel: "cpc", bid: major(4), qs: 0.4, bookingRate: 0.1 },
    { id: "low", bidModel: "cpc", bid: major(1), qs: 0.9, bookingRate: 0.1 },
    { id: "junk", bidModel: "cpc", bid: major(20), qs: 0.2, bookingRate: 0.1 },
  ];
  it("ranks by bid × quality, second-price, reserve and min QS", () => {
    const w = runAuction(field, 2, S);
    expect(w.map((x) => x.id)).toEqual(["b", "a"]); // 2.7 vs 2.5 vs 1.6
    // b pays just enough to beat a: 2.5 / 0.9 + 0.01
    expect(w[0].price).toBe(major(2.79));
    // a pays to beat c: 1.6 / 0.5 + 0.01 = 3.21
    expect(w[1].price).toBe(major(3.21));
    expect(w.every((x) => x.price <= major(5))).toBe(true);
    // last in line pays the reserve
    expect(runAuction([field[1]], 2, S)[0].price).toBe(S.reserveCpc);
  });
  it("never charges above the own bid", () => {
    const w = runAuction([{ id: "x", bidModel: "cpc", bid: major(2.5), qs: 0.5, bookingRate: 0.1 }, { id: "y", bidModel: "cpc", bid: major(10), qs: 0.12 + 0.3, bookingRate: 0.1 }], 1, S);
    expect(w[0].price).toBeLessThanOrEqual(major(10));
  });
  it("per-booking bids compete through the booking rate", () => {
    expect(effectiveCpc({ bidModel: "cpb", bid: major(30), bookingRate: 0.1 })).toBe(major(3));
    const w = runAuction([{ id: "cpb", bidModel: "cpb", bid: major(30), qs: 0.8, bookingRate: 0.1 }, field[2]], 1, S);
    expect(w[0].id).toBe("cpb");
    expect(w[0].price).toBeGreaterThanOrEqual(S.reserveCpb);
    expect(w[0].price).toBeLessThanOrEqual(major(30));
  });
  it("bid suggestion to reach a position", () => {
    expect(suggestBid(field, 0.5, 1, S)).toBe(major(5.41)); // beat b's 2.7 at QS .5
  });
});

describe("pacing & billing", () => {
  it("hour curve sums to 1 and elapsed share is monotone", () => {
    expect(HOUR_CURVE.reduce((a, x) => a + x, 0)).toBeCloseTo(1);
    expect(dayElapsedShare("2026-12-12T10:00:00Z")).toBeLessThan(dayElapsedShare("2026-12-12T18:00:00Z"));
  });
  const c = { dailyBudget: major(100), totalBudget: major(1000), pacing: "even" as const, spentTotal: major(100) };
  it("even pacing throttles when ahead of plan, full speed when behind, stops at the cap", () => {
    const noon = "2026-12-12T10:00:00Z"; // 12:00 Cairo
    expect(pacing({ ...c, spentToday: major(5) }, noon, S).throttle).toBe(1);
    const ahead = pacing({ ...c, spentToday: major(60) }, noon, S);
    expect(ahead.throttle).toBeLessThan(0.5);
    expect(ahead.projected).toBeGreaterThan(major(100));
    expect(pacing({ ...c, spentToday: major(100) }, noon, S)).toMatchObject({ throttle: 0, exhausted: true });
    expect(pacing({ ...c, pacing: "accelerated", spentToday: major(90) }, noon, S).throttle).toBe(1);
    expect(pacing({ ...c, spentToday: 0, spentTotal: major(850) }, noon, S).alert).toBe(true);
  });
  it("invalid clicks: repeats within 30s and over the per-device daily max are free", () => {
    const k = (s: number, dev = "d1") => ({ adId: "a", deviceId: dev, at: new Date(Date.parse("2026-12-12T10:00:00Z") + s * 1000).toISOString() });
    const r = billableClicks([k(0), k(10), k(100), k(200), k(300), k(400), k(500), k(5, "d2")], S);
    expect(r.valid).toHaveLength(6);
    expect(r.invalid).toHaveLength(2);
  });
  it("charges only the model's event, capped by what is left", () => {
    const x = { bidModel: "cpc" as const, dailyBudget: major(100), totalBudget: major(1000), spentToday: major(99), spentTotal: major(500) };
    expect(charge(x, "click", major(3))).toBe(major(1));
    expect(charge(x, "booking", major(3))).toBe(0);
    expect(charge({ ...x, bidModel: "cpb" }, "booking", major(20))).toBe(major(1));
  });
  it("frequency cap, VAT invoice, KPIs and validation", () => {
    expect(underFreqCap(2, S)).toBe(true);
    expect(underFreqCap(3, S)).toBe(false);
    expect(adInvoice(major(1000), S)).toEqual({ net: major(1000), vat: major(140), total: major(1140) });
    const k = adKpis({ stats: { impressions: 1000, clicks: 40, bookings: 8, spend: major(120), spentToday: 0 } } as Pick<AdCampaign, "stats">, major(400));
    expect(k).toMatchObject({ ctr: 0.04, cpc: major(3), costPerBooking: major(15), bookingRate: 0.2 });
    expect(k.roas).toBeCloseTo(26.67, 1);
    expect(validateCampaign({ dailyBudget: major(20), totalBudget: major(10), bid: major(1), bidModel: "cpc", startsOn: "2026-12-10", endsOn: "2026-12-01" }, S)).toEqual(["daily_budget_low", "total_below_daily", "bid_below_reserve", "bad_dates"]);
  });
});
