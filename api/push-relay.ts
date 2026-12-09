/**
 * /api/push-relay — تنبيه الزبون والموبايل مقفول (Saqr 2026-11-29). A signed-in staff device has already encrypted and
 * signed a Web Push message (src/lib/webpush.ts); browsers can't post to push services, so this forwards it.
 * Holds no keys: it checks the caller's Supabase session and that the target is a real push service.
 */
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const HEADERS = ["Content-Encoding", "Content-Type", "TTL", "Urgency", "Authorization"];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method" });
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const anon = (process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  const auth = req.headers.get("authorization") ?? "";
  if (!url || !anon) return json(500, { error: "not_configured" });
  if (!/^Bearer \S+$/.test(auth)) return json(401, { error: "auth" });
  const me = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, authorization: auth } });
  if (!me.ok) return json(401, { error: "auth" });

  let p: { endpoint?: string; headers?: Record<string, string>; body?: string };
  try {
    p = await req.json();
  } catch {
    return json(400, { error: "body" });
  }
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
  const res = await fetch(target, { method: "POST", headers, body: bytes });
  // 404/410 = the customer's subscription is gone
  return json(200, { status: res.status, gone: res.status === 404 || res.status === 410, detail: res.ok ? null : (await res.text()).slice(0, 300) });
}
// must be a literal here: Vercel reads the runtime statically from the entry file
export const config = { runtime: "edge" };
