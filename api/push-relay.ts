/**
 * /api/push-relay — تنبيه الزبون والموبايل مقفول (Saqr 2026-11-29). A signed-in staff device has already encrypted and
 * signed a Web Push message (src/lib/webpush.ts); browsers can't post to push services, so this forwards it.
 * Holds no keys: it checks the caller's Supabase session and that the target is a real push service.
 */
import { RateLimiter } from "./_lib/wa-ratelimit";
import { clientIp, readJsonLimited, withTimeout } from "./_lib/security";

// per signed-in account and per IP (in-memory per instance: a first line, the push services rate-limit too)
const limiter = new RateLimiter(60, 1);
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const HEADERS = ["Content-Encoding", "Content-Type", "TTL", "Urgency", "Authorization"];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method" });
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const anon = (process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  const auth = req.headers.get("authorization") ?? "";
  if (!url || !anon) return json(500, { error: "not_configured" });
  if (!/^Bearer \S{1,4096}$/.test(auth)) return json(401, { error: "auth" });
  if (!limiter.take(`ip:${clientIp(req)}`).ok) return json(429, { error: "rate_limited" });
  const me = await withTimeout(fetch, `${url}/auth/v1/user`, { headers: { apikey: anon, authorization: auth } }, 8_000).catch(() => null);
  if (!me?.ok) return json(401, { error: "auth" });
  const uid = String(((await me.json().catch(() => ({}))) as { id?: string }).id ?? "");
  if (!uid || !limiter.take(`u:${uid}`).ok) return json(429, { error: "rate_limited" });

  const p = (await readJsonLimited(req, 16_000)) as { endpoint?: string; headers?: Record<string, string>; body?: string } | null;
  if (!p) return json(400, { error: "body" });
  let target: URL;
  try {
    target = new URL(String(p.endpoint));
  } catch {
    return json(400, { error: "endpoint" });
  }
  if (target.protocol !== "https:" || !PUSH_HOSTS.some((r) => r.test(target.hostname))) return json(400, { error: "endpoint" });
  if (typeof p.body !== "string" || p.body.length > 8000) return json(400, { error: "body" });
  const headers: Record<string, string> = {};
  for (const h of HEADERS) if (typeof p.headers?.[h] === "string") headers[h] = p.headers[h].slice(0, 2000);
  const b = p.body.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "===".slice((b.length + 3) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const res = await withTimeout(fetch, target, { method: "POST", headers, body: bytes, redirect: "manual" }, 10_000).catch(() => null);
  if (!res) return json(504, { error: "push_timeout" });
  // 404/410 = the customer's subscription is gone
  return json(200, { status: res.status, gone: res.status === 404 || res.status === 410, detail: res.ok ? null : (await res.text()).slice(0, 300) });
}
// must be a literal here: Vercel reads the runtime statically from the entry file
export const config = { runtime: "edge" };
