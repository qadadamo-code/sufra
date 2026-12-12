/**
 * Global (cross-instance) rate limiter, shared by /api/ai-waiter (repo-root api/) and /api/ads-event (sufra-web/api/).
 *
 * In-function limiters only see the requests that reach one warm instance; under load Vercel runs many instances,
 * so an abuser gets N × the limit. This limiter counts in Supabase (`public.rate_hit`, sufra-os migration
 * 0122_security_sessions.sql, service role only) so every instance shares one counter per key and window.
 *
 *   RATE_LIMIT_BACKEND = "supabase" (default when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set) | "local"
 *
 * Always checks the local (per-instance) limiter first — free, and it keeps working when the database is slow.
 * If the global check fails or takes longer than `timeoutMs` (default 800 ms) the local verdict stands: a database
 * hiccup never blocks guests and never turns the limiter off. Keys are SHA-256 hashed with the limiter name, so no
 * raw IP address is stored. Edge-safe (Web Crypto + fetch only).
 */

export interface GlobalLimiterEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RATE_LIMIT_BACKEND?: string;
}

export interface LimitVerdict {
  ok: boolean;
  retryAfterSec: number;
  /** who decided: the shared counter, or this instance only */
  source: "global" | "local";
}

export interface GlobalLimiterOptions {
  /** short name, part of the key (e.g. "ai-waiter") */
  name: string;
  /** requests allowed per key per window, across every instance */
  limit: number;
  windowSec: number;
  env: GlobalLimiterEnv;
  fetch?: typeof fetch;
  /** the per-instance limiter (already used by the endpoint); null = none */
  local?: ((key: string) => { ok: boolean; retryAfterSec: number }) | null;
  timeoutMs?: number;
}

export interface GlobalLimiter {
  readonly backend: "supabase" | "local";
  hit(key: string): Promise<LimitVerdict>;
}

export function limiterBackend(env: GlobalLimiterEnv): "supabase" | "local" {
  const want = (env.RATE_LIMIT_BACKEND ?? "").trim().toLowerCase();
  const can = !!env.SUPABASE_URL?.trim() && !!env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (want === "local") return "local";
  return can ? "supabase" : "local";
}

export async function hashKey(name: string, key: string): Promise<string> {
  const data = new TextEncoder().encode(`${name}|${key}`);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return `${name}:${s.slice(0, 40)}`;
}

export function makeGlobalLimiter(o: GlobalLimiterOptions): GlobalLimiter {
  const backend = limiterBackend(o.env);
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const timeoutMs = o.timeoutMs ?? 800;
  return {
    backend,
    async hit(key: string): Promise<LimitVerdict> {
      const loc = o.local ? o.local(key) : { ok: true, retryAfterSec: 0 };
      if (!loc.ok) return { ...loc, source: "local" };
      if (backend === "local") return { ok: true, retryAfterSec: 0, source: "local" };
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const url = `${o.env.SUPABASE_URL!.trim().replace(/\/$/, "")}/rest/v1/rpc/rate_hit`;
        const sk = o.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
        const res = await f(url, {
          method: "POST",
          headers: { "content-type": "application/json", apikey: sk, authorization: `Bearer ${sk}` },
          body: JSON.stringify({ p_key: await hashKey(o.name, key), p_limit: o.limit, p_window_s: o.windowSec }),
          signal: ctl.signal,
        });
        if (!res.ok) return { ok: true, retryAfterSec: 0, source: "local" };
        const v = (await res.json()) as { ok?: boolean; retry_after?: number };
        if (typeof v?.ok !== "boolean") return { ok: true, retryAfterSec: 0, source: "local" };
        return { ok: v.ok, retryAfterSec: v.ok ? 0 : Math.max(1, Math.ceil(Number(v.retry_after) || 1)), source: "global" };
      } catch {
        return { ok: true, retryAfterSec: 0, source: "local" };
      } finally {
        clearTimeout(t);
      }
    },
  };
}
