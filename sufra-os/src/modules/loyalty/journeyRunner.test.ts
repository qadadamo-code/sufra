import { describe, expect, it } from "vitest";
import { buildSeed } from "./seed";
import { OWNER_SETUP } from "./settings";
import { CHANNEL_SETUP, describeItem, inputFromDocs, planJourneyRun, type JourneyRunInput } from "./journeyRunner";
import { toDocs } from "./docs";
import type { Member } from "@/data/loyaltyTypes";

// 14:00 Cairo (outside 22:00–10:00 quiet hours)
const NOW = "2026-12-12T12:00:00.000Z";
const WA = new Set(["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID"]);

function base(): JourneyRunInput {
  const s = buildSeed(NOW);
  return { restaurantId: s.restaurantId, marketing: { ...s.settings.marketing, maxPerWeek: 10, maxPerMonth: 20, minHoursBetween: 0 }, members: [], tiers: [], sends: [], journeys: s.journeys };
}
const member = (over: Partial<Member> = {}): Member => ({
  id: "c1", restaurantId: "rest-demo", name: "منى علي", phone: "+201000000001", birthday: null, joinedAt: "2026-01-01T10:00:00Z",
  visits: [{ at: "2026-09-01T12:00:00Z", spend: 0, branchId: "b1", restaurantId: "rest-demo", categories: [] }, { at: "2026-10-01T12:00:00Z", spend: 0, branchId: "b1", restaurantId: "rest-demo", categories: [] }],
  consent: { whatsapp: true, sms: false, email: false, push: false }, unsubscribed: [], stamps: [], birthdayUsedYear: null, openHours: [], referredBy: null, blocked: false, ...over,
});

describe("journey runner", () => {
  it("channel env names match OWNER_SETUP", () => {
    for (const ch of ["whatsapp", "sms", "email", "push"] as const) expect(CHANNEL_SETUP[ch]).toEqual(OWNER_SETUP[ch]);
  });

  it("dry-runs without keys and says which env is missing", () => {
    const r = planJourneyRun({ ...base(), members: [member()] }, NOW, { env: new Set() });
    const win = r.items.find((i) => i.trigger === "winback")!;
    expect(win.status).toBe("dry_run");
    expect(win.setup).toBe("needs owner setup: WHATSAPP_TOKEN, WHATSAPP_PHONE_ID");
    expect(win.text.startsWith("منى")).toBe(true);
    expect(r.sends).toEqual([]);
    expect(describeItem(win)).toContain("would send winback");
    expect(describeItem(win)).not.toContain("+2010");
    expect(describeItem(win)).not.toContain("منى");
  });

  it("queues with keys, once per lapse (idempotent across runs)", () => {
    const first = planJourneyRun({ ...base(), members: [member()] }, NOW, { env: WA });
    expect(first.counts.send).toBe(1);
    expect(first.items[0].key).toBe(`journey:jr-winback:c1:${NOW}`);
    const again = planJourneyRun({ ...base(), members: [member()], sends: first.sends }, "2026-12-12T13:00:00.000Z", { env: WA });
    expect(again.items.filter((i) => i.trigger === "winback")).toEqual([]);
  });

  it("forced dry run never queues", () => {
    expect(planJourneyRun({ ...base(), members: [member()] }, NOW, { env: WA, dryRun: true }).counts.send).toBe(0);
  });

  it("respects consent, unsubscribe, blocked, phone and channel switches", () => {
    const r = planJourneyRun(
      { ...base(), members: [member({ id: "a", consent: { whatsapp: false, sms: false, email: false, push: false } }), member({ id: "b", unsubscribed: ["whatsapp"] }), member({ id: "c", blocked: true }), member({ id: "d", phone: "" })] },
      NOW,
      { env: WA },
    );
    expect(Object.fromEntries(r.items.map((i) => [i.customerId, i.reason]))).toEqual({ a: "no_consent", b: "unsubscribed", c: "blocked", d: "no_phone" });
    const off = base();
    off.marketing = { ...off.marketing, channels: { ...off.marketing.channels, whatsapp: false } };
    expect(planJourneyRun({ ...off, members: [member()] }, NOW, { env: WA }).items[0].reason).toBe("channel_off");
  });

  it("defers marketing in quiet hours (Cairo 23:00) but not service notices", () => {
    const night = "2026-12-12T21:00:00.000Z";
    const r = planJourneyRun({ ...base(), members: [member()] }, night, { env: WA });
    expect(r.items.find((i) => i.trigger === "winback")?.reason).toBe("quiet_hours");
    const grace = planJourneyRun(
      { ...base(), members: [member({ visits: [{ at: "2026-12-10T12:00:00Z", spend: 0, branchId: "b1", restaurantId: "rest-demo", categories: [] }] })], tiers: [{ customerId: "c1", tierId: "gold", since: "2026-06-01T00:00:00Z", graceUntil: "2026-12-31T00:00:00Z", lastReviewAt: null, history: [{ at: "2026-12-01T00:00:00Z", from: "gold", to: "gold", reason: "grace" }] }] },
      night,
      { env: WA },
    );
    expect(grace.items.find((i) => i.trigger === "tier_grace")?.status).toBe("send");
  });

  it("applies the frequency cap across journeys in the same run", () => {
    const b = base();
    const m = member({ birthday: "1990-12-13" });
    const capped = planJourneyRun({ ...b, marketing: { ...b.marketing, maxPerWeek: 1 }, members: [m] }, NOW, { env: WA });
    expect(capped.counts.send).toBe(1);
    expect(capped.items.some((i) => i.reason === "freq_week")).toBe(true);
  });

  it("rebuilds its input from lg_docs rows", () => {
    const s = buildSeed(NOW);
    const rows = toDocs(s).map((d) => ({ kind: d.kind, data: d.data }));
    const input = inputFromDocs(s.restaurantId, rows)!;
    expect(input.members.length).toBe(s.members.length);
    expect(input.journeys.length).toBe(s.journeys.length);
    expect(inputFromDocs("x", [])).toBeNull();
    const r = planJourneyRun(input, NOW, { env: new Set() });
    expect(r.counts.send).toBe(0);
    expect(r.items.every((i) => i.status !== "send")).toBe(true);
  });
});
