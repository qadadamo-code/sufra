/**
 * POST /api/ads-event — counts an impression or a click on a sponsored («مُموَّل») slot (Vercel Edge Function).
 *
 * Request JSON: { "type": "impression" | "click", "adId": "<ad key>", "slug": "<marketplace slug>" } — nothing else
 * is accepted (no user id, no device id, no location). The slug must be a real place on the marketplace.
 * Rate-limited per client (salted hash of the address, kept in memory only) and de-duplicated per ad.
 *
 * Recording: with SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (server env vars, never shipped to the browser) the
 * event goes to `lg_record_ad_event` (sufra-os migration 0150), which also checks the ad is live for that slug.
 * Without them it answers 202 in dry-run mode and logs what it would have recorded —
 * "needs owner setup: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY". The website treats any failure as a no-op.
 */
import { places } from "../src/lib/data";
import { AdRateLimiter, clientKey, missingAdEventEnv, parseAdEvent } from "../src/lib/ads-event";
import { makeGlobalLimiter } from "../src/lib/global-ratelimit";

export const config = { runtime: "edge" };

const KNOWN = new Set(places.map((p) => p.slug));
const limiter = new AdRateLimiter();

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const cairoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
  const raw = await req.text();
  const parsed = parseAdEvent(raw, KNOWN);
  if (!parsed.ok) return json(parsed.status, { ok: false, error: parsed.error });
  const ev = parsed.event;

  const address = (req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "anon").trim();
  const env = typeof process !== "undefined" ? process.env : {};
  const key = await clientKey(address, `${env.ADS_EVENT_SALT ?? "sufra"}|${cairoDay(new Date())}`);
  const verdict = limiter.check(key, ev, Date.now());
  if (verdict === "limited") return json(429, { ok: false, error: "rate_limited" });
  if (verdict === "duplicate") return json(202, { ok: true, recorded: false, reason: "duplicate" });
  // security: one shared counter across every instance (Supabase rate_hit) when configured; per-instance otherwise
  const global = makeGlobalLimiter({ name: "ads-event", limit: Number(env.ADS_EVENT_GLOBAL_PER_MINUTE) || 120, windowSec: 60, env });
  if (!(await global.hit(key)).ok) return json(429, { ok: false, error: "rate_limited" });

  const missing = missingAdEventEnv(env);
  if (missing.length) {
    console.log(`[ads-event] dry-run: would record ${ev.type} ad=${ev.adId} slug=${ev.slug} — needs owner setup: ${missing.join(", ")}`);
    return json(202, { ok: true, recorded: false, mode: "dry-run", setup: `needs owner setup: ${missing.join(", ")}` });
  }

  try {
    const url = `${env.SUPABASE_URL!.replace(/\/$/, "")}/rest/v1/rpc/lg_record_ad_event`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
      body: JSON.stringify({ p_ad: ev.adId, p_slug: ev.slug, p_type: ev.type }),
      signal: AbortSignal.timeout(4000),
    });
    // unknown / not-live ad → 4xx from PostgREST; the browser doesn't care, so answer 202 either way
    return json(202, { ok: true, recorded: res.ok, ...(res.ok ? {} : { reason: "rejected" }) });
  } catch {
    return json(202, { ok: true, recorded: false, reason: "unreachable" });
  }
}
