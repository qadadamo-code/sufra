import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../../api/ads-event";
import { places } from "./data";

const slug = places[0].slug;
const post = (body: unknown, ip = "10.0.0.1") => new Request("http://x/api/ads-event", { method: "POST", headers: { "x-real-ip": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/ads-event", () => {
  it("dry-runs without keys and says which env is missing", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const res = await handler(post({ type: "impression", adId: "sp-1", slug }, "10.0.0.2"));
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ recorded: false, mode: "dry-run", setup: "needs owner setup: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY" });
    expect(log.mock.calls[0][0]).toContain("would record impression");
    expect(log.mock.calls[0][0]).not.toContain("10.0.0.2");
  });
  it("validates method, body and slug", async () => {
    expect((await handler(new Request("http://x/api/ads-event"))).status).toBe(405);
    expect((await handler(post({ type: "click", adId: "sp-1", slug: "not-a-real-place-xyz" }))).status).toBe(404);
    expect((await handler(post({ type: "click", adId: "sp-1", slug, email: "a@b.c" }))).status).toBe(400);
  });
  it("records through lg_record_ad_event when configured, with the service key only server-side", async () => {
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    const res = await handler(post({ type: "click", adId: "ad-7", slug }, "10.0.0.3"));
    expect(await res.json()).toMatchObject({ ok: true, recorded: true });
    // security (0170): the shared rate limiter (rpc/rate_hit) is asked first; the event is recorded after it
    const calls = f.mock.calls as [string, RequestInit][];
    expect(calls.map((c) => c[0])).toContain("https://proj.supabase.co/rest/v1/rpc/rate_hit");
    const [url, init] = calls.find((c) => c[0].endsWith("/rpc/lg_record_ad_event"))!;
    expect(url).toBe("https://proj.supabase.co/rest/v1/rpc/lg_record_ad_event");
    expect(JSON.parse(String(init.body))).toEqual({ p_ad: "ad-7", p_slug: slug, p_type: "click" });
    // same click again within the window → counted once
    expect(await (await handler(post({ type: "click", adId: "ad-7", slug }, "10.0.0.3"))).json()).toMatchObject({ recorded: false, reason: "duplicate" });
  });
  it("rate-limits a noisy client", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    let last = 0;
    for (let i = 0; i < 70; i++) last = (await handler(post({ type: "impression", adId: `ad-${i}`, slug }, "10.9.9.9"))).status;
    expect(last).toBe(429);
  });
});
