import { describe, expect, it } from "vitest";
import { DEFAULT_CONVERSATIONS } from "./settings";
import { decide, routeSender, textFor, waReadiness, type AutoEvent } from "./waAutomations";

const now = new Date(2026, 11, 12, 20, 0, 0);
const ctx = (p: Partial<Parameters<typeof decide>[1]> = {}) => ({ now, cfg: DEFAULT_CONVERSATIONS, consent: () => "opted_in" as const, sent: new Set<string>(), ...p });
const ready: AutoEvent = { kind: "order_ready", key: "o1", phone: "+201005551201", name: "دينا", number: 42, mode: "takeaway" };
const review: AutoEvent = { kind: "review_ask", key: "o1", phone: "+201005551201", name: "دينا", number: 42, total: 300, closedAt: new Date(now.getTime() - 90 * 60_000).toISOString(), complained: false };

describe("automated WhatsApp messages", () => {
  it("sends service messages and words them", () => {
    const d = decide(ready, ctx());
    expect(d.send).toBe(true);
    expect(d.category).toBe("utility");
    expect(d.text).toContain("رقم 42 جاهز للاستلام");
    expect(textFor({ kind: "driver_on_way", key: "o", phone: "x", name: "a", number: 7, driver: "محمود", etaMin: 20 }, now)).toContain("محمود");
  });
  it("skips: disabled, opted out, duplicate, no consent for marketing", () => {
    expect(decide(ready, ctx({ cfg: { ...DEFAULT_CONVERSATIONS, automations: { ...DEFAULT_CONVERSATIONS.automations, orderReady: false } } })).reason).toBe("disabled");
    expect(decide(ready, ctx({ consent: () => "opted_out" })).reason).toBe("opted_out");
    expect(decide(ready, ctx({ sent: new Set(["order_ready:o1"]) })).reason).toBe("duplicate");
    expect(decide(ready, ctx({ consent: () => undefined })).send).toBe(true);
    expect(decide(review, ctx({ consent: () => undefined })).reason).toBe("no_consent");
  });
  it("review ask waits, respects complaints, min total and quiet hours", () => {
    expect(decide(review, ctx()).send).toBe(true);
    const early = decide({ ...review, closedAt: new Date(now.getTime() - 10 * 60_000).toISOString() }, ctx());
    expect(early.reason).toBe("too_early");
    expect(early.sendAt).not.toBeNull();
    expect(decide({ ...review, complained: true }, ctx()).reason).toBe("complained");
    expect(decide({ ...review, total: 10 }, ctx({ cfg: { ...DEFAULT_CONVERSATIONS, automations: { ...DEFAULT_CONVERSATIONS.automations, reviewMinTotal: 100 } } })).reason).toBe("below_min");
    expect(decide(review, ctx({ quiet: true })).reason).toBe("quiet_hours");
  });
  it("suppliers need no customer opt-in", () => {
    expect(decide({ kind: "supplier_po", key: "po1", phone: "+20100", supplier: "مورد الخضار", poNumber: "PO-12", deliveryDate: "بكرة", lines: 5 }, ctx({ consent: () => undefined })).send).toBe(true);
  });
});

describe("number strategy", () => {
  const env = (p: Partial<Parameters<typeof routeSender>[1]> = {}) => ({ platformDefault: false, ownConnected: false, webhook: { verifyToken: false, appSecret: false }, storage: "none" as const, ...p });
  it("routes by mode", () => {
    expect(routeSender("both", env({ ownConnected: true, platformDefault: true }), "service")).toBe("own");
    expect(routeSender("both", env({ platformDefault: true }), "service")).toBe("central");
    expect(routeSender("both", env({ ownConnected: true, platformDefault: true }), "supplier")).toBe("central");
    expect(routeSender("own", env({ platformDefault: true }), "service")).toBe("click_to_chat");
    expect(routeSender("central", env(), "service")).toBe("click_to_chat");
  });
  it("lists owner setup needs", () => {
    expect(waReadiness("both", null)).toContain("WHATSAPP_TOKEN");
    const r = waReadiness("central", env({ platformDefault: true, webhook: { verifyToken: true, appSecret: false }, storage: "supabase" }));
    expect(r).toEqual(["WHATSAPP_APP_SECRET"]);
  });
});
