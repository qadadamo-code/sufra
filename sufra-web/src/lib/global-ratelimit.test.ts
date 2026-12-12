import { describe, expect, it, vi } from "vitest";
import { hashKey, limiterBackend, makeGlobalLimiter } from "./global-ratelimit";

const env = { SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "service" };

describe("global rate limiter", () => {
  it("picks the backend from env, with an explicit local override", () => {
    expect(limiterBackend({})).toBe("local");
    expect(limiterBackend(env)).toBe("supabase");
    expect(limiterBackend({ ...env, RATE_LIMIT_BACKEND: "local" })).toBe("local");
    expect(limiterBackend({ RATE_LIMIT_BACKEND: "supabase" })).toBe("local");
  });

  it("hashes keys (no raw IP leaves the function) and keeps them apart per limiter", async () => {
    const k = await hashKey("ai-waiter", "203.0.113.9");
    expect(k).toMatch(/^ai-waiter:[0-9a-f]{40}$/);
    expect(k).not.toContain("203.0.113.9");
    expect(await hashKey("ads-event", "203.0.113.9")).not.toBe(k.replace("ai-waiter", "ads-event"));
  });

  it("asks the shared counter and honours its verdict", async () => {
    let n = 0;
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      expect(b.p_limit).toBe(2);
      expect(b.p_key).not.toContain("1.2.3.4");
      n++;
      return new Response(JSON.stringify(n <= 2 ? { ok: true, remaining: 2 - n } : { ok: false, retry_after: 42 }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = makeGlobalLimiter({ name: "t", limit: 2, windowSec: 60, env, fetch: f });
    expect((await g.hit("1.2.3.4")).ok).toBe(true);
    expect((await g.hit("1.2.3.4")).ok).toBe(true);
    expect(await g.hit("1.2.3.4")).toEqual({ ok: false, retryAfterSec: 42, source: "global" });
    expect(f).toHaveBeenCalledWith("https://x.supabase.co/rest/v1/rpc/rate_hit", expect.objectContaining({ method: "POST" }));
  });

  it("the local limiter answers first; a failing or slow database falls back to it", async () => {
    const never = vi.fn() as unknown as typeof fetch;
    const blocked = makeGlobalLimiter({ name: "t", limit: 5, windowSec: 60, env, fetch: never, local: () => ({ ok: false, retryAfterSec: 7 }) });
    expect(await blocked.hit("k")).toEqual({ ok: false, retryAfterSec: 7, source: "local" });
    expect(never).not.toHaveBeenCalled();
    const down = makeGlobalLimiter({ name: "t", limit: 5, windowSec: 60, env, fetch: (async () => new Response("x", { status: 503 })) as unknown as typeof fetch });
    expect(await down.hit("k")).toEqual({ ok: true, retryAfterSec: 0, source: "local" });
    const slow = makeGlobalLimiter({ name: "t", limit: 5, windowSec: 60, env, timeoutMs: 20, fetch: ((_u: unknown, i?: RequestInit) => new Promise((_r, rej) => i?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch });
    expect((await slow.hit("k")).source).toBe("local");
  });
});
