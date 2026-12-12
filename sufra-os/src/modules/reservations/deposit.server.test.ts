/**
 * Guest booking deposits through /api/pay-intent (api/_lib/pay-handlers.ts, 0126_guest_deposits.sql):
 * the amount comes from the server's quote, one open intent per booking, paid / closed bookings refused,
 * and no gateway → 501 so the booking page falls back to "the restaurant sends a link".
 */
import { describe, expect, it } from "vitest";
import { handleIntent, type Deps } from "../../../../api/_lib/pay-handlers";
import type { BookingDepositQuote, IntentRecord, PayDb } from "../../../../api/_lib/pay-db";

const RID = "11111111-1111-4111-8111-111111111111";
const BID = "33333333-3333-4333-8333-333333333333";
const RES = "55555555-5555-4555-8555-555555555555";
const ENV = { PAYMOB_SECRET_KEY: "egy_sk_test_x", PAYMOB_PUBLIC_KEY: "egy_pk_test_x", PAYMOB_HMAC: "H", PAYMOB_INTEGRATION_CARD: "4097558", PAY_PUBLIC_BASE_URL: "https://sufra.example" };
const RET = "https://sufra.example/app/r/sufra-zamalek/book?paid={pi}";

function fake(quote: BookingDepositQuote | null) {
  const intents = new Map<string, IntentRecord>();
  const db: PayDb = {
    check: async () => null,
    order: async () => null,
    pendingOnCheck: async () => 0,
    settings: async () => ({ payments: { provider: "paymob", methods: ["card"] }, locale: { currency: "EGP" } }),
    account: async () => null,
    intent: async (id) => intents.get(id) ?? null,
    intentByProviderOrder: async () => null,
    insertIntent: async (row) => {
      // the partial unique index: one open deposit intent per booking
      if ([...intents.values()].some((i) => i.purpose_ref === row.purpose_ref && i.status === "requires_action")) throw new Error("duplicate key");
      intents.set(row.id!, row as IntentRecord);
      return row as IntentRecord;
    },
    patchIntent: async (id, patch) => {
      const r = intents.get(id);
      if (r) intents.set(id, { ...r, ...patch });
    },
    record: async () => ({ status: "succeeded", paymentId: null }),
    insertRefund: async () => ({ id: "rf" }),
    patchRefund: async () => undefined,
    hasRole: async () => false,
    membershipOf: async () => null,
    bookingDeposit: async (rid, id) => (rid === RID && id === RES ? quote : null),
    openIntentFor: async (_rid, ref) => [...intents.values()].find((i) => i.purpose_ref === ref && i.status === "requires_action") ?? null,
  };
  return { db, intents };
}

function deps(db: PayDb | null, env: Record<string, string> = ENV) {
  const calls: unknown[] = [];
  const d: Deps = {
    env, db, now: () => Date.parse("2026-12-12T12:00:00Z"), log: () => undefined,
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push(init?.body ? JSON.parse(String(init.body)) : null);
      if (String(url).endsWith("/v1/intention/")) return new Response(JSON.stringify({ id: `int_${calls.length}`, client_secret: "egy_csk_test_abc" }), { status: 201 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch,
  };
  return { d, calls };
}
const post = (body: unknown) => new Request("https://sufra.example/api/pay-intent", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const QUOTE: BookingDepositQuote = { amount: 60_000_000, paid: false, branchId: BID, status: "pending", name: "Mona", phone: "01012345678" };

describe("guest booking deposit intents", () => {
  it("charges the server's quote, not the amount the browser sent; no staff token needed", async () => {
    const f = fake(QUOTE);
    const { d, calls } = deps(f.db);
    const res = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, amount: 100, returnUrl: RET }), d);
    expect(res.status).toBe(201);
    const pi = await res.json();
    expect(pi.amount).toBe(60_000_000);
    expect(pi.tip).toBe(0);
    expect((calls[0] as { amount: number }).amount).toBe(60_000); // piastres
    const row = f.intents.get(pi.id)!;
    expect(row.purpose_ref).toBe(`booking:${RES}`);
    expect(row.branch_id).toBe(BID);
    expect(row.customer?.name).toBe("Mona");
    expect(row.expires_at).toBe("2026-12-12T12:30:00.000Z");
  });

  it("is idempotent: a second tap returns the open intent instead of a new charge", async () => {
    const f = fake(QUOTE);
    const { d } = deps(f.db);
    const a = await (await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), d)).json();
    const second = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), d);
    expect(second.status).toBe(200);
    expect((await second.json()).id).toBe(a.id);
    expect(f.intents.size).toBe(1);
  });

  it("refuses unknown, already-paid and closed bookings", async () => {
    expect((await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: "booking:66666666-6666-4666-8666-666666666666", returnUrl: RET }), deps(fake(QUOTE).db).d)).status).toBe(404);
    const paid = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), deps(fake({ ...QUOTE, paid: true }).db).d);
    expect(paid.status).toBe(409);
    expect((await paid.json()).error).toBe("deposit_already_paid");
    const none = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), deps(fake({ ...QUOTE, amount: 0 }).db).d);
    expect((await none.json()).error).toBe("no_deposit_due");
    const closed = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), deps(fake({ ...QUOTE, closed: true }).db).d);
    expect(closed.status).toBe(409);
  });

  it("deposits without a booking stay staff-only", async () => {
    const res = await handleIntent(post({ restaurantId: RID, kind: "deposit", amount: 5_000_000, returnUrl: RET }), deps(fake(QUOTE).db).d);
    expect(res.status).toBe(401);
  });

  it("no gateway configured → 501 (the page falls back to a staff payment link)", async () => {
    const res = await handleIntent(post({ restaurantId: RID, kind: "deposit", purposeRef: `booking:${RES}`, returnUrl: RET }), deps(fake(QUOTE).db, { PAY_PUBLIC_BASE_URL: "https://sufra.example" }).d);
    expect(res.status).toBe(501);
  });
});
