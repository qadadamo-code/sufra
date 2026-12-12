/** The daily run on a schedule (/api/partners-daily → ./cron.ts): auth, dry run, idempotency per Cairo day, writes. */
import { afterEach, describe, expect, it } from "vitest";
import { cairoDay, claimId, cronAuth, handlePartnersDaily, safeEqual } from "./cron";
import { seedPartners } from "./seed";
import { toRows } from "./rows";
import { setClock } from "./store";

const NOW = new Date("2026-12-12T23:30:00.000Z"); // 01:30 on the 13th in Cairo (UTC+2)
const ENV = { CRON_SECRET: "s3cret-value", SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "svc" };
const req = (auth?: string, q = "") => new Request(`https://app/api/partners-daily${q}`, { headers: auth ? { authorization: auth } : {} });
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });

/** a tiny partner_docs table behind PostgREST-shaped fetches */
function fakeDb(o: { failWrites?: boolean } = {}) {
  const at = "2026-12-01T08:00:00.000Z";
  const table = new Map<string, Record<string, unknown>>();
  for (const r of toRows(seedPartners(at))) table.set(r.id, { id: r.id, org_id: r.orgId, kind: r.kind, status: r.status, data: r.data, created_at: at });
  const calls: { method: string; url: string }[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method === "GET") {
      const kinds = /kind=in\.\(([^)]+)\)/.exec(url)?.[1].split(",") ?? [];
      const range = new Headers(init?.headers).get("range") ?? "0-999";
      const [from, to] = range.split("-").map(Number);
      return json([...table.values()].filter((r) => kinds.includes(String(r.kind))).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(from, to + 1));
    }
    if (method === "POST") {
      const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
      const prefer = new Headers(init?.headers).get("prefer") ?? "";
      if (prefer.includes("ignore-duplicates")) {
        const fresh = rows.filter((r) => !table.has(String(r.id)));
        for (const r of fresh) table.set(String(r.id), { ...r, created_at: NOW.toISOString() });
        return json(fresh, 201);
      }
      if (o.failWrites) return json({ message: "nope" }, 500);
      for (const r of rows) table.set(String(r.id), { ...(table.get(String(r.id)) ?? { created_at: NOW.toISOString() }), ...r });
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      const one = /id=eq\.([0-9a-f-]+)/.exec(url)?.[1];
      const many = /id=in\.\(([^)]+)\)/.exec(url)?.[1].split(",") ?? [];
      for (const id of one ? [one] : many) table.delete(id);
      return new Response(null, { status: 204 });
    }
    return json({}, 400);
  }) as typeof globalThis.fetch;
  return { table, calls, fetch };
}

afterEach(() => setClock(() => new Date().toISOString()));

describe("cron auth", () => {
  it("compares in constant time (all positions, length folded in)", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
    expect(safeEqual("", "a")).toBe(false);
  });
  it("needs CRON_SECRET; a wrong or missing bearer is refused", async () => {
    expect(cronAuth(req("Bearer x"), undefined)).toBe("not_configured");
    expect(cronAuth(req("Bearer x"), "  ")).toBe("not_configured");
    expect(cronAuth(req(), "s")).toBe("denied");
    expect(cronAuth(req("Bearer s3cret-valuE"), ENV.CRON_SECRET)).toBe("denied");
    expect(cronAuth(req("bearer s3cret-value"), ENV.CRON_SECRET)).toBe("ok");
    const db = fakeDb();
    const r501 = await handlePartnersDaily(req("Bearer x"), { env: {}, fetch: db.fetch, now: () => NOW });
    expect(r501.status).toBe(501);
    expect((await r501.json()).message).toContain("needs owner setup: CRON_SECRET");
    const r401 = await handlePartnersDaily(req("Bearer wrong"), { env: ENV, fetch: db.fetch, now: () => NOW });
    expect(r401.status).toBe(401);
    expect(db.calls).toHaveLength(0);
    expect((await handlePartnersDaily(new Request("https://app/api/partners-daily", { method: "PUT" }), { env: ENV, fetch: db.fetch })).status).toBe(405);
  });
  it("the day key is the Cairo calendar day", () => {
    expect(cairoDay(NOW)).toBe("2026-12-13");
    expect(cairoDay(new Date("2026-12-12T21:59:00.000Z"))).toBe("2026-12-12");
    expect(claimId("2026-12-13")).toBe(claimId("2026-12-13"));
    expect(claimId("2026-12-13")).not.toBe(claimId("2026-12-14"));
  });
});

describe("the daily run", () => {
  it("without Supabase keys: a dry run on the demo seed, nothing fetched", async () => {
    const db = fakeDb();
    const r = await handlePartnersDaily(req("Bearer s3cret-value"), { env: { CRON_SECRET: ENV.CRON_SECRET }, fetch: db.fetch, now: () => NOW });
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.mode).toBe("dry-run");
    expect(j.setup).toBe("needs owner setup: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
    expect(j.report).toHaveProperty("escrowsReleased");
    expect(db.calls).toHaveLength(0);
  });

  it("live: claims the day, writes only changed rows, and a second run the same day is skipped", async () => {
    const db = fakeDb();
    const before = new Map([...db.table].map(([k, v]) => [k, JSON.stringify(v)]));
    const r = await handlePartnersDaily(req("Bearer s3cret-value"), { env: ENV, fetch: db.fetch, now: () => NOW });
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.mode).toBe("live");
    expect(j.day).toBe("2026-12-13");
    expect(db.table.get(claimId("2026-12-13"))).toMatchObject({ kind: "audit" });
    // the run's own audit line was appended; changed rows were written, nothing else
    expect([...db.table.values()].some((x) => (x.data as { action?: string }).action === "daily.run")).toBe(true);
    const changed = [...db.table].filter(([k, v]) => before.get(k) !== JSON.stringify(v)).length;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(db.table.size);
    expect(db.calls.every((c) => c.url.startsWith("https://x.supabase.co/rest/v1/partner_docs"))).toBe(true);
    // same Cairo day → skipped, no reads or writes after the claim attempt
    const n = db.calls.length;
    const again = await (await handlePartnersDaily(req("Bearer s3cret-value"), { env: ENV, fetch: db.fetch, now: () => new Date("2026-12-13T09:00:00.000Z") })).json();
    expect(again.mode).toBe("skipped");
    expect(db.calls.length).toBe(n + 1);
    // the next day runs again
    expect((await (await handlePartnersDaily(req("Bearer s3cret-value"), { env: ENV, fetch: db.fetch, now: () => new Date("2026-12-13T23:30:00.000Z") })).json()).mode).toBe("live");
  });

  it("?dry=1 reads and computes but writes nothing and does not claim the day", async () => {
    const db = fakeDb();
    const j = await (await handlePartnersDaily(req("Bearer s3cret-value", "?dry=1"), { env: ENV, fetch: db.fetch, now: () => NOW })).json();
    expect(j.mode).toBe("dry-run");
    expect(j.changes.updates + j.changes.inserts).toBeGreaterThan(0);
    expect(db.calls.every((c) => c.method === "GET")).toBe(true);
    expect(db.table.has(claimId("2026-12-13"))).toBe(false);
  });

  it("a failed write gives back the claim so a retry can run", async () => {
    const db = fakeDb({ failWrites: true });
    const r = await handlePartnersDaily(req("Bearer s3cret-value"), { env: ENV, fetch: db.fetch, now: () => NOW });
    expect(r.status).toBe(502);
    expect(db.table.has(claimId("2026-12-13"))).toBe(false);
  });
});
