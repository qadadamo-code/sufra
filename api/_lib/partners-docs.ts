/**
 * /api/partners — Partners & Trust server side (Edge-safe: fetch only). Spec: docs/spec/partners-trust.md.
 *
 *   POST { action: "sign-upload", orgId, slot, ext, resumeCode? }  → { path, url, token }   (10-minute signed upload)
 *   POST { action: "sign-download", path }                          → { url }                (5-minute signed read)
 *   POST { action: "apply", application }                           → { id }                 (public application upsert)
 *   GET                                                             → { configured, bucket } (no secrets)
 *
 * Documents live in the PRIVATE bucket `partner-docs` (0115_partners.sql) at <orgId>/<slot>/<uuid>.<ext>; the browser
 * never gets a public URL. Who may do what:
 *   sign-upload    the applicant holding the application's resume code (anon), or a signed-in platform admin
 *   sign-download  a platform admin (Supabase JWT → platform_admins), or the partner whose org the path belongs to
 *                  (partner_users mapping) — never anon
 *   apply          anon with a resume code: inserts / updates ONE application row through the service role, after
 *                  validating it; RLS keeps partner_docs closed to anon
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, optional PARTNERS_BUCKET (default partner-docs).
 * Missing → 501 { error: "needs owner setup: SUPABASE_SERVICE_ROLE_KEY" }; the app then keeps local stubs.
 */
import { RateLimiter } from "./wa-ratelimit";

export type Env = Partial<Record<string, string | undefined>>;
export interface PartnersDeps {
  env: Env;
  fetch: typeof fetch;
  limiter: RateLimiter;
  uuid: () => string;
}

const limiter = new RateLimiter(20, 1 / 6); // 20 burst, then 10/min per client
export const makePartnersDeps = (env: Env): PartnersDeps => ({ env, fetch: globalThis.fetch.bind(globalThis), limiter, uuid: () => globalThis.crypto.randomUUID() });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SLOTS = new Set(["national_id_front", "national_id_back", "driving_licence", "vehicle_licence", "criminal_record", "photo", "commercial_registry", "tax_card", "health_certificate", "food_safety_cert", "insurance", "bank_letter", "fleet_list", "operating_licence", "evidence"]);
const EXT = new Set(["jpg", "jpeg", "png", "webp", "pdf"]);
const RESUME = /^[A-HJ-NP-Z2-9]{8}$/;

/** <uuid>/<slot>/<uuid>.<ext> — nothing else is ever signed (no traversal, no other buckets) */
export function validPath(p: unknown): p is string {
  if (typeof p !== "string") return false;
  const m = /^([0-9a-f-]{36})\/([a-z_]+)\/([0-9a-f-]{36})\.([a-z]{3,4})$/i.exec(p);
  return !!m && UUID.test(m[1]) && SLOTS.has(m[2]) && UUID.test(m[3]) && EXT.has(m[4].toLowerCase());
}

function cfg(env: Env) {
  const url = env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key, bucket: env.PARTNERS_BUCKET || "partner-docs" } : null;
}

type Cfg = NonNullable<ReturnType<typeof cfg>>;
const svcHeaders = (c: Cfg) => ({ apikey: c.key, authorization: `Bearer ${c.key}`, "content-type": "application/json" });

/** the caller's Supabase user id (from their JWT), or null */
async function userOf(req: Request, c: Cfg, d: PartnersDeps): Promise<string | null> {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const r = await d.fetch(`${c.url}/auth/v1/user`, { headers: { apikey: c.key, authorization: auth } });
  if (!r.ok) return null;
  const u = (await r.json()) as { id?: string };
  return typeof u.id === "string" ? u.id : null;
}

async function isPlatformAdmin(uid: string, c: Cfg, d: PartnersDeps): Promise<boolean> {
  const r = await d.fetch(`${c.url}/rest/v1/platform_admins?user_id=eq.${uid}&select=user_id`, { headers: svcHeaders(c) });
  return r.ok && ((await r.json()) as unknown[]).length > 0;
}

async function ownsOrg(uid: string, orgId: string, c: Cfg, d: PartnersDeps): Promise<boolean> {
  const r = await d.fetch(`${c.url}/rest/v1/partner_users?user_id=eq.${uid}&org_id=eq.${orgId}&select=org_id`, { headers: svcHeaders(c) });
  return r.ok && ((await r.json()) as unknown[]).length > 0;
}

/** the application row whose id = orgId carries this resume code */
async function resumeMatches(orgId: string, code: string, c: Cfg, d: PartnersDeps): Promise<boolean> {
  const r = await d.fetch(`${c.url}/rest/v1/partner_docs?id=eq.${orgId}&kind=eq.application&select=data->>resumeCode,status`, { headers: svcHeaders(c) });
  if (!r.ok) return false;
  const rows = (await r.json()) as { resumeCode?: string; status?: string }[];
  return rows.some((x) => x.resumeCode === code && (x.status === "draft" || x.status === "info_requested"));
}

export interface ApplyBody {
  id: string;
  kind: string;
  code: string;
  status: string;
  resumeCode: string;
  profile: { name?: string; phone?: string };
  [k: string]: unknown;
}

export function validateApplication(x: unknown): ApplyBody | null {
  const o = (x ?? {}) as Record<string, unknown>;
  if (typeof o.id !== "string" || !UUID.test(o.id)) return null;
  if (!["supplier", "shipping_company", "delivery_company", "driver", "restaurant"].includes(String(o.kind))) return null;
  if (typeof o.resumeCode !== "string" || !RESUME.test(o.resumeCode)) return null;
  if (!["draft", "submitted", "info_requested", "under_review"].includes(String(o.status))) return null;
  const size = JSON.stringify(o).length;
  if (size > 200_000) return null;
  // never accept review fields from the public: the server recomputes them
  const clean = { ...o, decision: null, pendingApproval: null, ticks: {}, assignee: null, partnerId: null } as unknown as ApplyBody;
  return clean;
}

export async function handlePartners(req: Request, d: PartnersDeps): Promise<Response> {
  const c = cfg(d.env);
  if (req.method === "GET") return json(200, { configured: !!c, bucket: c?.bucket ?? null });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  if (!c) return json(501, { error: "needs owner setup: SUPABASE_SERVICE_ROLE_KEY" });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "anon";
  if (!d.limiter.take(ip).ok) return json(429, { error: "slow down" });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: "bad json" });
  }
  const uid = await userOf(req, c, d);
  const admin = uid ? await isPlatformAdmin(uid, c, d) : false;

  if (body.action === "sign-upload") {
    const orgId = String(body.orgId ?? "");
    const slot = String(body.slot ?? "");
    const ext = String(body.ext ?? "").toLowerCase();
    if (!UUID.test(orgId) || !SLOTS.has(slot) || !EXT.has(ext)) return json(400, { error: "bad request" });
    const allowed = admin || (uid && (await ownsOrg(uid, orgId, c, d))) || (typeof body.resumeCode === "string" && RESUME.test(body.resumeCode) && (await resumeMatches(orgId, body.resumeCode, c, d)));
    if (!allowed) return json(403, { error: "forbidden" });
    const path = `${orgId}/${slot}/${d.uuid()}.${ext}`;
    const r = await d.fetch(`${c.url}/storage/v1/object/upload/sign/${c.bucket}/${path}`, { method: "POST", headers: svcHeaders(c), body: JSON.stringify({ expiresIn: 600 }) });
    if (!r.ok) return json(502, { error: "storage refused" });
    const out = (await r.json()) as { url?: string; token?: string };
    return json(200, { path, url: out.url ? `${c.url}/storage/v1${out.url}` : null, token: out.token ?? null });
  }

  if (body.action === "sign-download") {
    const path = body.path;
    if (!validPath(path)) return json(400, { error: "bad path" });
    const orgId = path.slice(0, 36);
    const allowed = admin || (uid ? await ownsOrg(uid, orgId, c, d) : false);
    if (!allowed) return json(403, { error: "forbidden" });
    const r = await d.fetch(`${c.url}/storage/v1/object/sign/${c.bucket}/${path}`, { method: "POST", headers: svcHeaders(c), body: JSON.stringify({ expiresIn: 300 }) });
    if (!r.ok) return json(404, { error: "not found" });
    const out = (await r.json()) as { signedURL?: string };
    // audit: who viewed which document
    await d.fetch(`${c.url}/rest/v1/partner_docs`, { method: "POST", headers: { ...svcHeaders(c), prefer: "return=minimal" }, body: JSON.stringify({ id: d.uuid(), org_id: orgId, kind: "audit", status: "posted", data: { action: "doc.viewed", path, by: uid } }) });
    return json(200, { url: out.signedURL ? `${c.url}/storage/v1${out.signedURL}` : null });
  }

  if (body.action === "apply") {
    const app = validateApplication(body.application);
    if (!app) return json(400, { error: "invalid application" });
    // an existing row may only be updated with its own resume code
    const existing = await d.fetch(`${c.url}/rest/v1/partner_docs?id=eq.${app.id}&select=data->>resumeCode,status`, { headers: svcHeaders(c) });
    const rows = existing.ok ? ((await existing.json()) as { resumeCode?: string; status?: string }[]) : [];
    if (rows.length && (rows[0].resumeCode !== app.resumeCode || !["draft", "info_requested"].includes(String(rows[0].status)))) return json(403, { error: "forbidden" });
    const row = { id: app.id, org_id: app.id, kind: "application", partner_kind: app.kind, code: app.code, name: String(app.profile?.name ?? "").slice(0, 160), status: app.status === "under_review" ? "submitted" : app.status, data: app };
    const r = await d.fetch(`${c.url}/rest/v1/partner_docs?on_conflict=id`, { method: "POST", headers: { ...svcHeaders(c), prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
    if (!r.ok) return json(502, { error: "database refused" });
    return json(200, { id: app.id });
  }

  return json(400, { error: "unknown action" });
}
