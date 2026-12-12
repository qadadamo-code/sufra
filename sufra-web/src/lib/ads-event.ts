/**
 * Sponsored-ad event rules shared by api/ads-event.ts (server) and its tests (docs/spec/loyalty-growth.md §6).
 * No personal data: the client is identified only by a salted, truncated hash of its address that lives in
 * memory for the rate-limit window and is never logged or stored. Body = { type, adId, slug } — nothing else.
 */
export type AdEventType = "impression" | "click";
export interface AdEvent {
  type: AdEventType;
  adId: string;
  slug: string;
}

export const MAX_BODY_BYTES = 512;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const AD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type ParseResult = { ok: true; event: AdEvent } | { ok: false; status: 400 | 404 | 413; error: string };

/** Validate the JSON body; the slug must be a real marketplace place. Unknown keys are rejected (no extra data). */
export function parseAdEvent(raw: string, known: ReadonlySet<string>): ParseResult {
  if (raw.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "too_large" };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: "bad_json" };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, status: 400, error: "bad_body" };
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== "type" && k !== "adId" && k !== "slug")) return { ok: false, status: 400, error: "unexpected_field" };
  if (b.type !== "impression" && b.type !== "click") return { ok: false, status: 400, error: "bad_type" };
  if (typeof b.adId !== "string" || !AD_ID.test(b.adId)) return { ok: false, status: 400, error: "bad_ad" };
  if (typeof b.slug !== "string" || !SLUG.test(b.slug)) return { ok: false, status: 400, error: "bad_slug" };
  if (!known.has(b.slug)) return { ok: false, status: 404, error: "unknown_slug" };
  return { ok: true, event: { type: b.type, adId: b.adId, slug: b.slug } };
}

/** Limits: per client per minute, and one counted event per client × ad × type per window (dedupe repeats). */
export const RATE = { perClientPerMinute: 60, impressionDedupeMs: 60_000, clickDedupeMs: 10_000, maxKeys: 20_000 } as const;

export type RateVerdict = "ok" | "duplicate" | "limited";

/**
 * In-memory sliding-window limiter (one per Edge isolate; good enough to blunt bursts — billing also caps clicks
 * per day in SQL). Keys are opaque hashes; the map is bounded and pruned.
 */
export class AdRateLimiter {
  private hits = new Map<string, number[]>();
  private last = new Map<string, number>();
  constructor(private readonly limits: { perClientPerMinute: number; impressionDedupeMs: number; clickDedupeMs: number; maxKeys: number } = RATE) {}

  check(client: string, ev: AdEvent, now: number): RateVerdict {
    if (this.hits.size + this.last.size > this.limits.maxKeys) this.prune(now);
    const recent = (this.hits.get(client) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= this.limits.perClientPerMinute) {
      this.hits.set(client, recent);
      return "limited";
    }
    recent.push(now);
    this.hits.set(client, recent);
    const k = `${client}|${ev.adId}|${ev.type}`;
    const window = ev.type === "click" ? this.limits.clickDedupeMs : this.limits.impressionDedupeMs;
    const prev = this.last.get(k);
    if (prev !== undefined && now - prev < window) return "duplicate";
    this.last.set(k, now);
    return "ok";
  }

  prune(now: number) {
    for (const [k, ts] of this.hits) {
      const keep = ts.filter((t) => now - t < 60_000);
      if (keep.length) this.hits.set(k, keep);
      else this.hits.delete(k);
    }
    for (const [k, t] of this.last) if (now - t >= Math.max(this.limits.impressionDedupeMs, this.limits.clickDedupeMs)) this.last.delete(k);
    // still too big (attack): drop everything rather than grow without bound
    if (this.hits.size + this.last.size > this.limits.maxKeys) {
      this.hits.clear();
      this.last.clear();
    }
  }

  size() {
    return this.hits.size + this.last.size;
  }
}

/** Salted SHA-256 of the client address, truncated — the raw address is never kept. Salt rotates daily. */
export async function clientKey(address: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}|${address}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Server env needed to record events; anything missing → dry-run. */
export const AD_EVENT_ENV = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
export function missingAdEventEnv(env: Record<string, string | undefined>): string[] {
  return AD_EVENT_ENV.filter((k) => !env[k]);
}
