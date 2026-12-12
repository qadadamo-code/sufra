import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { CampaignSend, Member } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";
import { assignVariant, attribute, campaignRoi, frequencyGate, inQuietHours, isUnsubscribe, journeyDue, matchesAudience, messageCost, needsOwnerApproval, nextAllowed, pickWinner, renderText, resolveAudience, transition, unsubscribe } from "./campaigns";

const S = DEFAULT_SETTINGS.marketing;
const NOW = "2026-12-12T12:00:00.000Z"; // 14:00 Cairo
const member = (id: string, x: Partial<Member> = {}): Member => ({ id, restaurantId: "r", name: id, phone: "01005551201", birthday: null, joinedAt: "", visits: [{ at: "2026-12-01T10:00:00Z", spend: major(200), branchId: "b", restaurantId: "r", categories: [] }], consent: { whatsapp: true, sms: false, email: false, push: true }, unsubscribed: [], stamps: [], birthdayUsedYear: null, openHours: [], referredBy: null, blocked: false, ...x });
const send = (customerId: string, at: string, x: Partial<CampaignSend> = {}): CampaignSend => ({ campaignId: "c0", customerId, variantId: "A", channel: "whatsapp", at, marketing: true, ...x });

describe("consent & unsubscribe", () => {
  it("recognises Arabic and English stop words", () => {
    for (const t of ["STOP", "الغاء", "إلغاء", " وقف ", "stop please"]) expect(isUnsubscribe(t, S)).toBe(true);
    expect(isUnsubscribe("عايز احجز", S)).toBe(false);
  });
  it("unsubscribe turns the channel off", () => {
    const m = unsubscribe(member("a"), "whatsapp");
    expect(m.consent.whatsapp).toBe(false);
    expect(m.unsubscribed).toEqual(["whatsapp"]);
  });
});

describe("frequency caps & quiet hours", () => {
  it("min hours between, per week, per month; transactional sends do not count", () => {
    expect(frequencyGate([send("a", "2026-12-11T20:00:00Z")], "a", NOW, S)).toBe("too_soon");
    expect(frequencyGate([send("a", "2026-12-11T20:00:00Z", { marketing: false })], "a", NOW, S)).toBeNull();
    expect(frequencyGate([send("a", "2026-12-07T10:00:00Z"), send("a", "2026-12-09T10:00:00Z")], "a", NOW, S)).toBe("freq_week");
    const month = ["11-15", "11-18", "11-21", "11-24", "11-27", "12-01"].map((d) => send("a", `2026-${d}T10:00:00Z`));
    expect(frequencyGate(month, "a", NOW, S)).toBe("freq_month");
    expect(frequencyGate(month, "b", NOW, S)).toBeNull();
    // holdout "sends" are not real messages
    expect(frequencyGate([send("a", "2026-12-11T20:00:00Z", { variantId: null })], "a", NOW, S)).toBeNull();
  });
  it("quiet hours 22:00–10:00 Cairo defer to the next allowed minute", () => {
    expect(inQuietHours("2026-12-12T21:00:00Z", S)).toBe(true); // 23:00
    expect(inQuietHours(NOW, S)).toBe(false);
    expect(nextAllowed("2026-12-12T21:00:00Z", S)).toBe("2026-12-13T08:00:00.000Z"); // 10:00 Cairo
    expect(nextAllowed(NOW, S)).toBe(NOW);
  });
});

describe("audience", () => {
  const facts = [
    { member: member("ok"), tierId: "gold" as const, churn: 70 },
    { member: member("noconsent", { consent: { whatsapp: false, sms: false, email: false, push: false } }), tierId: "gold" as const, churn: 70 },
    { member: member("unsub", { unsubscribed: ["whatsapp"] }), tierId: "gold" as const, churn: 70 },
    { member: member("capped"), tierId: "gold" as const, churn: 70 },
    { member: member("blocked", { blocked: true }), tierId: "gold" as const, churn: 70 },
    { member: member("bronze"), tierId: "bronze" as const, churn: 70 },
    { member: member("happy"), tierId: "gold" as const, churn: 10 },
  ];
  const aud = { tierIds: ["gold" as const], minVisits: null, lastVisitOlderThanDays: null, churnAbove: 50 };
  it("filters by tier/churn and excludes with a reason", () => {
    const r = resolveAudience(facts, aud, "whatsapp", [send("capped", "2026-12-11T20:00:00Z")], NOW, S);
    expect(r.matched).toBe(5);
    expect(r.eligible.map((m) => m.id)).toEqual(["ok"]);
    expect(Object.fromEntries(r.excluded.map((e) => [e.customerId, e.reason]))).toEqual({ noconsent: "no_consent", unsub: "unsubscribed", capped: "too_soon", blocked: "blocked" });
    expect(resolveAudience(facts, aud, "sms", [], NOW, S).excluded.every((e) => e.reason === "channel_off")).toBe(true);
  });
  it("last-visit and min-visit filters", () => {
    expect(matchesAudience(facts[0], { tierIds: [], minVisits: 2, lastVisitOlderThanDays: null, churnAbove: null }, NOW)).toBe(false);
    expect(matchesAudience(facts[0], { tierIds: [], minVisits: null, lastVisitOlderThanDays: 7, churnAbove: null }, NOW)).toBe(true);
    expect(matchesAudience(facts[0], { tierIds: [], minVisits: null, lastVisitOlderThanDays: 30, churnAbove: null }, NOW)).toBe(false);
  });
  it("big audiences need the owner", () => {
    expect(needsOwnerApproval(2001, S)).toBe(true);
    expect(needsOwnerApproval(2000, S)).toBe(false);
  });
});

describe("A/B split", () => {
  const v = [{ id: "A", share: 50 }, { id: "B", share: 50 }];
  it("stable, respects the holdout and shares", () => {
    const arms = Array.from({ length: 4000 }, (_, i) => assignVariant(`m${i}`, "cmp", v, 10));
    const count = (x: string | null) => arms.filter((a) => a === x).length;
    expect(count(null) / 4000).toBeGreaterThan(0.08);
    expect(count(null) / 4000).toBeLessThan(0.12);
    expect(Math.abs(count("A") - count("B"))).toBeLessThan(300);
    expect(assignVariant("m7", "cmp", v, 10)).toBe(arms[7]);
    expect(assignVariant("m7", "cmp", [{ id: "A", share: 100 }], 0)).toBe("A");
  });
  it("auto-winner after the wait, by the metric, no winner on a tie", () => {
    const pv = [{ id: "A", sent: 100, clicks: 10, redemptions: 4, revenue: major(800) }, { id: "B", sent: 100, clicks: 20, redemptions: 3, revenue: major(900) }];
    expect(pickWinner(pv, "2026-12-12T00:00:00Z", NOW, S)).toBeNull();
    expect(pickWinner(pv, "2026-12-10T00:00:00Z", NOW, S)).toBe("A");
    expect(pickWinner(pv, "2026-12-10T00:00:00Z", NOW, { ...S, winnerMetric: "clicks" })).toBe("B");
    expect(pickWinner([pv[0], { ...pv[0], id: "C" }], "2026-12-10T00:00:00Z", NOW, S)).toBeNull();
  });
});

describe("state machine", () => {
  it("allowed and forbidden transitions", () => {
    expect(transition("draft", "submit")).toBe("awaiting_owner");
    expect(transition("awaiting_owner", "approve")).toBe("scheduled");
    expect(transition("scheduled", "send")).toBe("sending");
    expect(transition("sending", "finish")).toBe("sent");
    expect(() => transition("sent", "cancel")).toThrow();
    expect(() => transition("draft", "approve")).toThrow();
  });
});

describe("journeys", () => {
  const none = () => null;
  it("win-back after N days, once per lapse", () => {
    const m = member("a", { visits: [{ at: "2026-10-01T10:00:00Z", spend: 1, branchId: "", restaurantId: "r", categories: [] }] });
    expect(journeyDue("winback", { member: m, now: NOW, lastSentFor: none }, S)).toBe(true);
    expect(journeyDue("winback", { member: m, now: NOW, lastSentFor: () => "2026-11-20T10:00:00Z" }, S)).toBe(false);
    expect(journeyDue("winback", { member: member("b"), now: NOW, lastSentFor: none }, S)).toBe(false);
  });
  it("birthday N days before, once a year", () => {
    const m = member("a", { birthday: "1990-12-14" });
    expect(journeyDue("birthday", { member: m, now: NOW, lastSentFor: none }, S)).toBe(true);
    expect(journeyDue("birthday", { member: m, now: NOW, lastSentFor: () => "2026-12-11T10:00:00Z" }, S)).toBe(false);
    expect(journeyDue("birthday", { member: member("b", { birthday: "1990-12-20" }), now: NOW, lastSentFor: none }, S)).toBe(false);
    expect(journeyDue("birthday", { member: member("c", { birthday: "1990-01-01" }), now: "2026-12-30T10:00:00Z", lastSentFor: none }, S)).toBe(true);
  });
  it("review ask 2h after the visit within a day; abandoned cart after 60 min", () => {
    const m = member("a", { visits: [{ at: "2026-12-12T09:00:00Z", spend: 1, branchId: "", restaurantId: "r", categories: [] }] });
    expect(journeyDue("post_visit_review", { member: m, now: NOW, lastSentFor: none }, S)).toBe(true);
    expect(journeyDue("post_visit_review", { member: m, now: "2026-12-12T10:00:00Z", lastSentFor: none }, S)).toBe(false);
    expect(journeyDue("abandoned_cart", { member: m, now: NOW, cartAbandonedAt: "2026-12-12T10:30:00Z", lastSentFor: none }, S)).toBe(true);
    expect(journeyDue("abandoned_cart", { member: m, now: NOW, cartAbandonedAt: "2026-12-12T11:30:00Z", lastSentFor: none }, S)).toBe(false);
    expect(journeyDue("welcome", { member: m, now: NOW, lastSentFor: none }, S)).toBe(true);
    expect(journeyDue("tier_grace", { member: m, now: NOW, tierGraceStartedAt: "2026-12-01T00:00:00Z", lastSentFor: none }, S)).toBe(true);
  });
});

describe("attribution & ROI", () => {
  it("last touch within the window; holdout tracked separately", () => {
    const sends = [send("a", "2026-12-01T10:00:00Z", { campaignId: "c1" }), send("a", "2026-12-05T10:00:00Z", { campaignId: "c2" }), send("b", "2026-12-01T10:00:00Z", { campaignId: "c1", variantId: null })];
    const orders = [{ customerId: "a", at: "2026-12-06T10:00:00Z", revenue: major(300) }, { customerId: "a", at: "2026-12-30T10:00:00Z", revenue: major(999) }, { customerId: "b", at: "2026-12-02T10:00:00Z", revenue: major(100) }];
    const r = attribute(sends, orders, 7);
    expect(r.get("c2")).toEqual({ orders: 1, revenue: major(300) });
    expect(r.get("c1")).toBeUndefined();
    expect(r.get("c1:holdout")).toEqual({ orders: 1, revenue: major(100) });
  });
  it("ROI against the holdout baseline", () => {
    const roi = campaignRoi({ stats: { targeted: 110, sent: 100, excluded: 0, clicked: 0, converted: 0, revenue: major(5000), cost: major(85), holdoutRevenue: major(200), holdoutSize: 10 } }, major(300), S);
    expect(roi.incrementalRevenue).toBe(major(3000));
    expect(roi.cost).toBe(major(385));
    expect(roi.profit).toBe(major(3000 * 0.65 - 385));
    expect(roi.liftPct).toBeCloseTo(150);
    expect(messageCost(100, "whatsapp", S)).toBe(major(85));
    expect(renderText("يا {name} معاك {points}", { name: "منى", points: 120 })).toBe("يا منى معاك 120");
  });
});
