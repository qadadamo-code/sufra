/** autoCore — events from rows, consent, run planning (shared by the Automations page and the server schedule). */
import { describe, expect, it } from "vitest";
import { DEFAULT_CONVERSATIONS } from "./settings";
import { collectEvents, consentLookup, decide, eventKey, runActions, textFor, type AutoRows } from "./autoCore";

const now = new Date("2026-12-12T12:00:00Z");
const rows: AutoRows = {
  reservations: [
    { id: "r1", phone: "+201001112233", name: "هبة", party: 4, startsAt: "2026-12-12T18:00:00Z", branchId: "b1", status: "confirmed", createdAt: "2026-12-12T10:00:00Z" },
    { id: "r-old", phone: "+201001112244", name: "قديم", party: 2, startsAt: "2026-12-13T18:00:00Z", branchId: "b1", status: "confirmed", createdAt: "2026-12-01T10:00:00Z" },
    { id: "r-past", phone: "+201001112255", name: "فات", party: 2, startsAt: "2026-12-12T08:00:00Z", branchId: "b1", status: "confirmed", createdAt: "2026-12-12T07:00:00Z" },
    { id: "r-cancel", phone: "+201001112266", name: "ملغي", party: 2, startsAt: "2026-12-12T20:00:00Z", branchId: "b1", status: "cancelled", createdAt: "2026-12-12T07:00:00Z" },
  ],
  orders: [
    { id: "o1", number: 12, mode: "takeaway", status: "ready", customerId: "c1", openedAt: "2026-12-12T11:00:00Z" },
    { id: "o2", number: 13, mode: "dine_in", status: "ready", customerId: "c1", openedAt: "2026-12-12T11:00:00Z" },
    { id: "o3", number: 14, mode: "delivery", status: "sent", customerId: "c2", deliveryStatus: "picked_up", driverId: "m1", openedAt: "2026-12-12T11:30:00Z" },
    { id: "o4", number: 15, mode: "takeaway", status: "closed", customerId: "c1", openedAt: "2026-12-12T09:00:00Z", closedAt: "2026-12-12T09:30:00Z" },
    { id: "o-old", number: 3, mode: "takeaway", status: "ready", customerId: "c1", openedAt: "2026-12-10T09:00:00Z" },
  ],
  customers: [
    { id: "c1", phone: "+201005551201", name: "كريم" },
    { id: "c2", phone: "+201005551202", name: "منى" },
  ],
  branches: [{ id: "b1", name: { ar: "فرع الدقي", en: "Dokki" } }],
  members: [{ id: "m1", name: "سيد" }],
};

describe("collectEvents", () => {
  it("picks upcoming fresh bookings, ready pickups, drivers on the way and closed orders", () => {
    const evs = collectEvents(rows, now);
    expect(evs.map(eventKey).sort()).toEqual(["booking_confirmed:r1", "driver_on_way:o3", "order_ready:o1", "review_ask:o4"]);
    const drv = evs.find((e) => e.kind === "driver_on_way");
    expect(drv && "driver" in drv && drv.driver).toBe("سيد");
    const b = evs.find((e) => e.kind === "booking_confirmed");
    expect(b && "branch" in b && b.branch).toBe("فرع الدقي");
  });
  it("since: 0 shows all upcoming bookings (the page preview)", () => {
    expect(collectEvents(rows, now, { since: 0 }).filter((e) => e.kind === "booking_confirmed")).toHaveLength(2);
  });
});

describe("consent + run planning", () => {
  it("latest consent wins", () => {
    const c = consentLookup([
      { phone: "+1", status: "opted_in", createdAt: "2026-01-01" },
      { phone: "+1", status: "opted_out", createdAt: "2026-02-01" },
      { phone: "+2", status: "opted_in", createdAt: "2026-01-01" },
    ]);
    expect(c("+1")).toBe("opted_out");
    expect(c("+2")).toBe("opted_in");
    expect(c("+3")).toBeUndefined();
  });
  it("send / final skip / later; duplicates and the send cap", () => {
    const cfg = { ...DEFAULT_CONVERSATIONS, automations: { ...DEFAULT_CONVERSATIONS.automations, reviewDelayMin: 60 } };
    const consent = consentLookup([{ phone: "+201005551201", status: "opted_in", createdAt: "2026-01-01" }]);
    const ds = collectEvents(rows, now).map((e) => decide(e, { now, cfg, consent, sent: new Set(["order_ready:o1"]) }));
    const plan = runActions([...ds, ...ds]);
    expect(plan.send.map((d) => eventKey(d.event)).sort()).toEqual(["booking_confirmed:r1", "driver_on_way:o3", "review_ask:o4"]);
    expect(plan.later.map((d) => d.reason)).toEqual(["duplicate"]);
    const capped = runActions(ds, 1);
    expect(capped.send).toHaveLength(1);
    expect(capped.later.length).toBeGreaterThan(1);
    const noConsent = collectEvents(rows, now).map((e) => decide(e, { now, cfg, consent: () => undefined, sent: new Set() }));
    expect(runActions(noConsent).skip.map((d) => d.reason)).toEqual(["no_consent"]);
  });
  it("texts use the restaurant's time zone (the server runs in UTC)", () => {
    const e = { kind: "booking_confirmed" as const, key: "r", phone: "+2010", name: "هبة", party: 2, startsAt: "2026-12-12T18:00:00Z", branch: "الدقي" };
    expect(textFor(e, now, "Africa/Cairo")).toContain("الساعة 8 م");
    expect(textFor(e, now, "Asia/Riyadh")).toContain("الساعة 9 م");
    expect(textFor(e, now, "Africa/Cairo")).toContain("النهارده");
  });
});
