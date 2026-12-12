/**
 * Shared server-side security helpers for every api/* function (Edge and Node safe: no Node built-ins here — the
 * Node-only DNS check takes the resolver as a parameter). Rules and the per-endpoint matrix: docs/SECURITY.md.
 *
 *   safeEqual          constant-time string compare (secrets, signatures, cron tokens)
 *   bearer / clientIp  request parsing (Vercel sets x-real-ip / x-forwarded-for; never trusted for authorization)
 *   readJsonLimited    JSON body with a hard byte cap, streamed (a lying Content-Length can't exhaust memory)
 *   isPrivateAddress   IPv4/IPv6 ranges that must never be fetched server-side (SSRF)
 *   assertPublicHost   resolve a host and refuse it when any address is private / loopback / link-local / metadata
 *   readBodyCapped     fetch Response body with a byte cap (stops reading as soon as the cap is passed)
 *   withTimeout        fetch with an AbortController deadline
 *   SECURE_JSON_HEADERS  no-store + nosniff for JSON answers
 */

const enc = new TextEncoder();

/** constant-time compare of two strings (time depends only on the longer length, not on where they differ) */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && a.length > 0;
}

export function bearer(req: Request): string | null {
  const m = /^Bearer\s+(\S{1,4096})$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

/** best-effort caller IP for rate limiting / logs only (Vercel overwrites x-real-ip; it is not proof of identity) */
export function clientIp(req: Request): string {
  const v = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  return v.trim().slice(0, 64) || "unknown";
}

export const SECURE_JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export function secureJson(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...SECURE_JSON_HEADERS, ...extra } });
}

/** reads a Response/Request body, refusing as soon as more than `max` bytes arrived */
export async function readBodyCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

/** JSON object body with a byte cap: null when too big, not JSON, or not an object */
export async function readJsonLimited(req: Request, max = 64_000): Promise<Record<string, unknown> | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) return null;
  const bytes = await readBodyCapped(req.body, max);
  if (!bytes) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function withTimeout(f: typeof fetch, input: string | URL, init: RequestInit = {}, ms = 10_000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await f(input, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/* ───────────────────────── SSRF ───────────────────────── */

const v4 = (ip: string): number[] | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((x) => x <= 255) ? o : null;
};

function privateV4([a, b, c]: number[]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||                 // this-net, private, loopback, multicast/reserved
    (a === 100 && b >= 64 && b <= 127) ||                            // CGNAT
    (a === 169 && b === 254) ||                                      // link-local + cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || // private
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||                // IETF protocol / TEST-NET-1
    (a === 198 && (b === 18 || b === 19)) ||                          // benchmarking
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // TEST-NET-2/3
  );
}

/** expands an IPv6 literal to 8 hextets (null when it isn't one) */
function v6(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!s.includes(":")) return null;
  // trailing dotted IPv4 (::ffff:1.2.3.4)
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const o = v4(tail[1]);
    if (!o) return null;
    s = s.slice(0, -tail[1].length) + `${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const [head, rest] = s.split("::");
  if (s.split("::").length > 2) return null;
  const h = head ? head.split(":") : [];
  const r = rest !== undefined ? (rest ? rest.split(":") : []) : null;
  const fill = r === null ? 0 : 8 - h.length - r.length;
  if (fill < 0 || (r === null && h.length !== 8)) return null;
  const all = [...h, ...Array(fill).fill("0"), ...(r ?? [])];
  if (all.length !== 8 || all.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return all.map((x) => parseInt(x, 16));
}

export function isPrivateAddress(ip: string): boolean {
  const a = v4(ip);
  if (a) return privateV4(a);
  const h = v6(ip);
  if (!h) return true; // not an IP we understand: refuse
  if (h.every((x) => x === 0)) return true; // ::
  if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true; // ::1
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xff00) === 0xff00) return true; // multicast
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // discard
  const embedded = (hi: number, lo: number) => privateV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return embedded(h[6], h[7]); // v4-mapped / compatible
  if (h[0] === 0x64 && h[1] === 0xff9b) return embedded(h[6], h[7]); // NAT64
  if (h[0] === 0x2002) return embedded(h[1], h[2]); // 6to4
  return false;
}

export type Lookup = (host: string) => Promise<{ address: string }[]>;

/** refuses a host that resolves (any of its addresses) to a private/internal network — DNS-based SSRF guard */
export async function assertPublicHost(host: string, lookup: Lookup): Promise<void> {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (v4(h) || h.includes(":")) {
    if (isPrivateAddress(h)) throw new Error("private_address");
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await lookup(h);
  } catch {
    throw new Error("dns_failed");
  }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error("private_address");
}
