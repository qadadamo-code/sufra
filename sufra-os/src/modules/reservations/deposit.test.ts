import { describe, expect, it } from "vitest";
import { depositOutcome, depositStatus, startBookingDeposit } from "./deposit";

const X = { restaurantId: "r1", reservationId: "55555555-5555-4555-8555-555555555555", returnUrl: "https://x/app/r/s/book?paid={pi}", lang: "ar" as const, cloud: true };
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

describe("startBookingDeposit", () => {
  it("never sends an amount, only the booking reference", async () => {
    let sent: Record<string, unknown> = {};
    const r = await startBookingDeposit(X, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "pi_abcdef123", redirectUrl: "https://accept.paymob.com/x" }), { status: 201 });
    }, "/api");
    expect(r).toEqual({ kind: "redirect", url: "https://accept.paymob.com/x", intentId: "pi_abcdef123" });
    expect(sent.amount).toBeUndefined();
    expect(sent.purposeRef).toBe(`booking:${X.reservationId}`);
    expect(sent.kind).toBe("deposit");
  });
  it("falls back to a staff payment link without a gateway, payments off, or in local mode", async () => {
    expect(await startBookingDeposit(X, reply(501, { error: "not_configured" }), "/api")).toEqual({ kind: "staff_link" });
    expect(await startBookingDeposit(X, reply(201, {}), null)).toEqual({ kind: "staff_link" });
    expect(await startBookingDeposit({ ...X, cloud: false }, reply(201, {}), "/api")).toEqual({ kind: "staff_link" });
  });
  it("maps already-paid / nothing-due / bad redirects", async () => {
    expect(await startBookingDeposit(X, reply(409, { error: "deposit_already_paid" }), "/api")).toEqual({ kind: "paid" });
    expect(await startBookingDeposit(X, reply(409, { error: "no_deposit_due" }), "/api")).toEqual({ kind: "none" });
    expect((await startBookingDeposit(X, reply(201, { id: "pi_abcdef123", redirectUrl: "javascript:alert(1)" }), "/api")).kind).toBe("error");
    expect((await startBookingDeposit(X, async () => Promise.reject(new Error("offline")), "/api")).kind).toBe("error");
  });
  it("reads the status back after the gateway", async () => {
    expect(await depositStatus("pi_abcdef123", reply(200, { kind: "deposit", status: "succeeded" }), "/api")).toBe("succeeded");
    expect(await depositStatus("pi_abcdef123", reply(200, { kind: "deposit", status: "requires_action" }), "/api")).toBe("pending");
    expect(await depositStatus("pi_abcdef123", reply(200, { kind: "guest", status: "succeeded" }), "/api")).toBeNull();
    expect(await depositStatus("../etc", reply(200, {}), "/api")).toBeNull();
  });
});

describe("depositOutcome (the no-show policy)", () => {
  const startsAt = "2026-12-20T18:00:00Z";
  it("refunds early cancellations, forfeits late ones and no-shows", () => {
    expect(depositOutcome({ paid: true, status: "cancelled", startsAt, at: new Date("2026-12-19T17:00:00Z"), refundHours: 24 })).toBe("refund_due");
    expect(depositOutcome({ paid: true, status: "cancelled", startsAt, at: new Date("2026-12-19T19:00:00Z"), refundHours: 24 })).toBe("forfeited");
    expect(depositOutcome({ paid: true, status: "no_show", startsAt, at: new Date("2026-12-20T19:00:00Z"), refundHours: 24 })).toBe("forfeited");
    expect(depositOutcome({ paid: false, status: "no_show", startsAt, at: new Date(), refundHours: 24 })).toBeNull();
    expect(depositOutcome({ paid: true, status: "seated", startsAt, at: new Date(), refundHours: 24 })).toBeNull();
  });
});
