import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../../../../api/journeys-run";
import { buildSeed } from "./seed";
import { toDocs } from "./docs";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const req = (auth?: string, q = "") => new Request(`https://x/api/journeys-run${q}`, { method: "POST", headers: auth ? { authorization: auth } : {} });

describe("POST /api/journeys-run (Vercel schedule growth-journeys)", () => {
  it("without keys: dry run, reads nothing, names the missing setup", async () => {
    for (const k of ["CRON_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) vi.stubEnv(k, "");
    const f = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const res = await handler(req());
    expect(await res.json()).toMatchObject({ mode: "dry-run", setup: "needs owner setup: CRON_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY" });
    expect(f).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-s3cret-s3cret");
    expect((await handler(req("Bearer nope"))).status).toBe(401);
  });

  it("with data but JOURNEYS_LIVE unset: logs what it would send, queues nothing", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-s3cret-s3cret");
    vi.stubEnv("SUPABASE_URL", "https://p.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "svc");
    vi.stubEnv("JOURNEYS_LIVE", "");
    const s = buildSeed();
    const rows = toDocs(s).filter((d) => ["settings", "member", "tier", "send", "journey"].includes(d.kind)).map((d) => ({ restaurant_id: s.restaurantId, kind: d.kind, data: d.data }));
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(rows), { status: 200 }));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const body = await (await handler(req("Bearer s3cret-s3cret-s3cret"))).json();
    expect(body).toMatchObject({ ok: true, mode: "dry-run", queued: 0 });
    expect(body.counts.send).toBe(0);
    expect(body.counts.dry_run + body.counts.skipped).toBeGreaterThan(0);
    expect(f).toHaveBeenCalledTimes(1); // one read page, no writes
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.at(-1)).toContain("[journeys] dry-run");
    expect(lines.join("\n")).not.toMatch(/\+20\d{6}/);
  });

  it("live: queues send rows idempotently via on_conflict", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-s3cret-s3cret");
    vi.stubEnv("SUPABASE_URL", "https://p.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "svc");
    vi.stubEnv("JOURNEYS_LIVE", "1");
    vi.stubEnv("WHATSAPP_TOKEN", "t");
    vi.stubEnv("WHATSAPP_PHONE_ID", "p");
    const s = buildSeed();
    // make one member lapsed and consenting so at least one journey is due
    const m = { ...s.members[0], blocked: false, unsubscribed: [], consent: { whatsapp: true, sms: false, email: false, push: false }, visits: [s.members[0].visits[0] ?? { at: "2025-01-01T12:00:00Z", spend: 0, branchId: "b1", restaurantId: s.restaurantId, categories: [] }].map((v) => ({ ...v, at: "2025-01-01T12:00:00Z" })) };
    s.members = [m, { ...m, id: "zz", visits: [...m.visits, { ...m.visits[0], at: "2025-02-01T12:00:00Z" }] }];
    s.sends = [];
    s.settings.marketing = { ...s.settings.marketing, quietFrom: "03:00", quietTo: "03:01" };
    const rows = toDocs(s).filter((d) => ["settings", "member", "tier", "send", "journey"].includes(d.kind)).map((d) => ({ restaurant_id: s.restaurantId, kind: d.kind, data: d.data }));
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      calls.push({ url: String(u), init });
      return init?.method === "POST" ? new Response(null, { status: 201 }) : new Response(JSON.stringify(rows), { status: 200 });
    });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const body = await (await handler(req("Bearer s3cret-s3cret-s3cret"))).json();
    expect(body.mode).toBe("live");
    expect(body.queued).toBeGreaterThan(0);
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(post.url).toContain("on_conflict=restaurant_id,kind,key");
    const sent = JSON.parse(String(post.init!.body));
    expect(sent[0]).toMatchObject({ restaurant_id: "rest-demo", kind: "send", status: "queued" });
    expect(sent[0].key).toMatch(/^journey:/);
  });
});
