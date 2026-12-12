/**
 * Shared server code for the AI readers (api/menu-read.ts, api/receipt-read.ts): auth, request limits, turning the upload
 * into Claude content blocks, the Messages API call (raw fetch, streamed, structured output) and its parsing.
 *
 * Env (Vercel → Settings → Environment Variables, server only, never VITE_*):
 *   ANTHROPIC_API_KEY        required; missing → 501 with an Arabic/English message
 *   ANTHROPIC_MODEL          optional override of the model id (default claude-opus-5-5)
 *   SUPABASE_URL + SUPABASE_ANON_KEY (or SUPABASE_SERVICE_ROLE_KEY)   → callers need a staff JWT with the right role
 *   SUFRA_API_KEY            deployments without Supabase (and automation) → header x-sufra-api-key
 *   AI_READ_PER_MINUTE       optional, reads per minute per caller (default 6)
 * Nothing is stored: the files go to Anthropic for this one call and the answer comes back to the browser.
 */
import { timingSafeEqual } from "node:crypto";
import { IMAGE_TYPES, MAX_BODY_BYTES, MAX_FILES, PDF_TYPE, type AiFile, type AiReadRequest, type AiReadResponse, type AiUsage } from "../../sufra-os/src/modules/cc/menu/scan/schema";
import { RateLimiter } from "./wa-ratelimit";
import { assertPublicHost, readBodyCapped, type Lookup } from "./security";
import { lookup as dnsLookup } from "node:dns/promises";

export type AiEnv = Partial<Record<string, string | undefined>>;
export interface AiDeps {
  env: AiEnv;
  fetch: typeof fetch;
  limiter: RateLimiter;
  log: (msg: string, data?: Record<string, unknown>) => void;
  /** DNS resolver for the SSRF check on menu links (production: node:dns; tests may inject one) */
  lookup?: Lookup;
}

export const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2026-10-21";
export const DEFAULT_MODEL = "claude-opus-5-5";
/** server-side refusal fallback (`fallbacks: "default"` routes a declined request to the recommended model) */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** the Anthropic call is cut before Vercel's maxDuration (120 s) so the browser always gets an answer */
export const CLAUDE_TIMEOUT_MS = 110_000;

const sharedLimiter = new RateLimiter(6, 0.1);
export function makeAiDeps(env: AiEnv = process.env): AiDeps {
  const perMin = Number(env.AI_READ_PER_MINUTE);
  const limiter = perMin > 0 ? new RateLimiter(perMin, perMin / 60) : sharedLimiter;
  return { env, fetch: globalThis.fetch.bind(globalThis), limiter, lookup: (h) => dnsLookup(h, { all: true, verbatim: true }), log: (m, d) => console.log(`[ai-read] ${m}`, d ? JSON.stringify(d) : "") };
}

/* ───────────────────────── responses ───────────────────────── */

export const MSG = {
  no_key: { ar: "قراءة الذكاء الاصطناعي مش متفعّلة على السيرفر: ضيف ANTHROPIC_API_KEY في إعدادات Vercel.", en: "AI reading is not enabled on the server: add ANTHROPIC_API_KEY in the Vercel settings." },
  method: { ar: "الطلب لازم يكون POST.", en: "Use POST." },
  too_big: { ar: "الملفات أكبر من 4 ميجا. صغّر الصور أو قسّم الـPDF أو ابعت رابط.", en: "Files are over 4 MB. Shrink the photos, split the PDF or send a link." },
  bad_body: { ar: "الطلب مش مفهوم.", en: "The request could not be read." },
  no_input: { ar: "ارفع صورة أو PDF أو حط رابط.", en: "Upload a photo or PDF, or paste a link." },
  too_many: { ar: `أقصى عدد ${MAX_FILES} ملفات في المرة.`, en: `At most ${MAX_FILES} files at a time.` },
  bad_type: { ar: "النوع ده مش مدعوم: صور JPG/PNG/WebP أو PDF بس.", en: "Unsupported file: JPG/PNG/WebP images or PDF only." },
  bad_url: { ar: "الرابط لازم يبدأ بـ https ويكون عام.", en: "The link must be a public https URL." },
  url_failed: { ar: "تعذّر فتح الرابط.", en: "The link could not be opened." },
  missing_token: { ar: "سجّل الدخول الأول.", en: "Sign in first." },
  bad_token: { ar: "الجلسة انتهت، سجّل الدخول تاني.", en: "Session expired, sign in again." },
  not_allowed: { ar: "صلاحيتك ما تسمحش بالقراءة دي.", en: "Your role cannot do this." },
  auth_not_configured: { ar: "السيرفر محتاج Supabase أو SUFRA_API_KEY علشان يقبل الطلبات.", en: "The server needs Supabase or SUFRA_API_KEY to accept requests." },
  bad_api_key: { ar: "مفتاح الخدمة غلط.", en: "Wrong service key." },
  rate_limited: { ar: "طلبات كتير ورا بعض، استنى دقيقة.", en: "Too many reads, wait a minute." },
  timeout: { ar: "القراءة خدت وقت أطول من اللازم. جرّب صفحات أقل في المرة.", en: "Reading took too long. Try fewer pages at a time." },
  refusal: { ar: "الذكاء الاصطناعي رفض يقرا الملف ده.", en: "The AI declined to read this file." },
  truncated: { ar: "المنيو أطول من قراءة واحدة: قسّمه على كذا مرة.", en: "The menu is too long for one read: split it." },
  ai_busy: { ar: "خدمة الذكاء الاصطناعي مشغولة دلوقتي، جرّب كمان شوية.", en: "The AI service is busy, try again shortly." },
  ai_error: { ar: "حصل خطأ من خدمة الذكاء الاصطناعي.", en: "The AI service returned an error." },
  ai_key_invalid: { ar: "مفتاح ANTHROPIC_API_KEY على السيرفر مش شغال.", en: "The server's ANTHROPIC_API_KEY is not valid." },
  bad_output: { ar: "الرد ما اتقريش صح. جرّب صورة أوضح.", en: "The answer could not be read. Try a clearer photo." },
  empty: { ar: "ما لقيناش أصناف في الملف.", en: "Nothing was found in the file." },
} as const;
export type MsgKey = keyof typeof MSG;

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
export const fail = (status: number, error: MsgKey, headers: Record<string, string> = {}) =>
  json(status, { ok: false, error, message: MSG[error] } satisfies AiReadResponse<never>, headers);

export class AiError extends Error {
  constructor(readonly status: number, readonly key: MsgKey, detail?: string) {
    super(detail ?? key);
  }
}

/* ───────────────────────── auth ───────────────────────── */

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  if (x.length !== y.length) {
    timingSafeEqual(x, x);
    return false;
  }
  return timingSafeEqual(x, y);
}

/**
 * x-sufra-api-key = SUFRA_API_KEY always passes (automation, and deployments without Supabase).
 * Otherwise, with Supabase configured: a valid user JWT that is an active member of the restaurant with one of `roles`
 * (the membership is read with the caller's own JWT, so RLS applies; the service key is only used when set).
 */
export async function authorize(req: Request, restaurantId: string | undefined, roles: string[], d: AiDeps): Promise<{ ok: true; who: string } | { ok: false; status: number; error: MsgKey }> {
  const key = d.env.SUFRA_API_KEY?.trim();
  const given = req.headers.get("x-sufra-api-key") ?? "";
  if (key && given) return safeEqual(given, key) ? { ok: true, who: "api-key" } : { ok: false, status: 401, error: "bad_api_key" };
  const url = (d.env.SUPABASE_URL || d.env.VITE_SUPABASE_URL || "").trim().replace(/\/$/, "");
  const anon = (d.env.SUPABASE_ANON_KEY || d.env.VITE_SUPABASE_ANON_KEY || d.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !anon) return key ? { ok: false, status: 401, error: "bad_api_key" } : { ok: false, status: 501, error: "auth_not_configured" };
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return { ok: false, status: 401, error: "missing_token" };
  const jwt = m[1];
  const me = await d.fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, authorization: `Bearer ${jwt}` } }).catch(() => null);
  if (!me?.ok) return { ok: false, status: 401, error: "bad_token" };
  const user = (await me.json().catch(() => ({}))) as { id?: string };
  if (!user.id) return { ok: false, status: 401, error: "bad_token" };
  const q = `memberships?select=role&active=eq.true&user_id=eq.${encodeURIComponent(user.id)}${restaurantId ? `&restaurant_id=eq.${encodeURIComponent(restaurantId)}` : ""}`;
  const r = await d.fetch(`${url}/rest/v1/${q}`, { headers: { apikey: anon, authorization: `Bearer ${jwt}` } }).catch(() => null);
  const rows = r?.ok ? ((await r.json().catch(() => [])) as { role: string }[]) : [];
  if (!Array.isArray(rows) || !rows.some((x) => roles.includes(x.role))) return { ok: false, status: 403, error: "not_allowed" };
  return { ok: true, who: user.id };
}

/* ───────────────────────── the upload → content blocks ───────────────────────── */

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } | { type: "url"; url: string } | { type: "text"; media_type: "text/plain"; data: string }; title?: string };

export async function readJson(req: Request): Promise<AiReadRequest> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) throw new AiError(413, "too_big");
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) throw new AiError(413, "too_big");
  try {
    const v = JSON.parse(raw) as AiReadRequest;
    if (!v || typeof v !== "object") throw new Error("not an object");
    return v;
  } catch {
    throw new AiError(400, "bad_body");
  }
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** sniffs the real type from the first bytes: a renamed file can't smuggle another format */
export function sniff(b64: string): string | null {
  const head = Buffer.from(b64.slice(0, 24), "base64");
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (head.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return PDF_TYPE;
  return null;
}

/** private, loopback and link-local hosts are never fetched (SSRF); only https on 443 */
export function publicHttpsUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") || /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(h)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return null; // IP literals: a name is required
  return u;
}

const IMG_EXT = /\.(jpe?g|png|webp|gif)$/i;
const htmlToText = (html: string) =>
  html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** a web page: fetched here (redirects re-checked), images/PDFs inlined, HTML reduced to its text */
async function fetchUrl(u: URL, d: AiDeps): Promise<ContentBlock> {
  let cur = u;
  for (let hop = 0; hop < 4; hop++) {
    // the name must not resolve to a private / loopback / metadata address (a public-looking name can point inside)
    if (d.lookup) {
      try {
        await assertPublicHost(cur.hostname, d.lookup);
      } catch {
        throw new AiError(400, "bad_url");
      }
    }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15_000);
    let res: Response;
    try {
      res = await d.fetch(cur, { redirect: "manual", signal: ctl.signal, headers: { "user-agent": "SufraMenuReader/1.0", accept: "text/html,application/pdf,image/*;q=0.9,*/*;q=0.5" } });
    } catch {
      throw new AiError(422, "url_failed");
    } finally {
      clearTimeout(t);
    }
    if (res.status >= 300 && res.status < 400) {
      const next = publicHttpsUrl(new URL(res.headers.get("location") ?? "", cur).toString());
      if (!next) throw new AiError(400, "bad_url");
      cur = next;
      continue;
    }
    if (!res.ok) throw new AiError(422, "url_failed");
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (Number(res.headers.get("content-length") ?? 0) > 20_000_000) throw new AiError(413, "too_big");
    const bytes = await readBodyCapped(res.body, 20_000_000);
    if (!bytes) throw new AiError(413, "too_big");
    const buf = Buffer.from(bytes);
    const b64 = buf.toString("base64");
    const real = sniff(b64);
    if (real === PDF_TYPE) return { type: "document", source: { type: "base64", media_type: PDF_TYPE, data: b64 } };
    if (real) return { type: "image", source: { type: "base64", media_type: real, data: b64 } };
    if (type.startsWith("text/") || type.includes("html") || type.includes("json")) {
      const txt = htmlToText(buf.toString("utf8")).slice(0, 80_000);
      if (!txt) throw new AiError(422, "url_failed");
      return { type: "document", source: { type: "text", media_type: "text/plain", data: txt }, title: cur.hostname };
    }
    throw new AiError(415, "bad_type");
  }
  throw new AiError(422, "url_failed");
}

/** files (base64) and/or a link → content blocks, with the type checks and limits */
export async function contentOf(body: AiReadRequest, d: AiDeps): Promise<ContentBlock[]> {
  const files = Array.isArray(body.files) ? body.files : [];
  if (!files.length && !body.url) throw new AiError(400, "no_input");
  if (files.length > MAX_FILES) throw new AiError(400, "too_many");
  const out: ContentBlock[] = [];
  for (const [i, f] of files.entries()) {
    const ff = f as Partial<AiFile>;
    const data = typeof ff.data === "string" ? ff.data.replace(/^data:[^,]*,/, "").replace(/\s+/g, "") : "";
    if (!data || !B64.test(data)) throw new AiError(400, "bad_body");
    const real = sniff(data);
    if (!real || (real !== PDF_TYPE && !(IMAGE_TYPES as readonly string[]).includes(real))) throw new AiError(415, "bad_type");
    out.push({ type: "text", text: `Page ${i + 1}${ff.name ? ` (${String(ff.name).slice(0, 80)})` : ""}:` });
    out.push(real === PDF_TYPE ? { type: "document", source: { type: "base64", media_type: PDF_TYPE, data } } : { type: "image", source: { type: "base64", media_type: real, data } });
  }
  if (body.url) {
    const u = publicHttpsUrl(body.url);
    if (!u) throw new AiError(400, "bad_url");
    out.push({ type: "text", text: `Page ${files.length + 1} (from ${u.hostname}):` });
    // images and PDFs by link are fetched by Anthropic directly; anything else (a menu web page) is read here
    if (IMG_EXT.test(u.pathname)) out.push({ type: "image", source: { type: "url", url: u.toString() } });
    else if (/\.pdf$/i.test(u.pathname)) out.push({ type: "document", source: { type: "url", url: u.toString() } });
    else out.push(await fetchUrl(u, d));
  }
  return out;
}

/* ───────────────────────── the Messages API call ───────────────────────── */

export interface ClaudeCall {
  system: string;
  content: ContentBlock[];
  instruction: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  effort?: "low" | "medium" | "high";
}

/** the exact request sent to Anthropic (tested without a network) */
export function buildRequest(c: ClaudeCall, env: AiEnv): { url: string; init: RequestInit & { headers: Record<string, string> }; body: Record<string, unknown> } {
  const body = {
    model: env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL,
    max_tokens: c.maxTokens,
    stream: true,
    // thinking stays adaptive (the model's default); effort is set explicitly
    output_config: { effort: c.effort ?? "medium", format: { type: "json_schema", schema: c.schema } },
    fallbacks: "default",
    system: c.system,
    messages: [{ role: "user", content: [...c.content, { type: "text", text: c.instruction }] }],
  };
  return {
    url: ANTHROPIC_URL,
    body,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY?.trim() ?? "",
        "anthropic-version": ANTHROPIC_VERSION,
        "anthropic-beta": FALLBACK_BETA,
      },
      body: JSON.stringify(body),
    },
  };
}

export interface ClaudeResult { text: string; model: string; stopReason: string | null; usage: AiUsage }

/**
 * Server-sent events → the final text. Text blocks are joined in order: after a mid-stream fallback the fallback model
 * continues the same JSON, and the `fallback` / `thinking` blocks carry no answer text.
 */
export function parseSse(stream: string): ClaudeResult {
  const out: ClaudeResult = { text: "", model: "", stopReason: null, usage: { inputTokens: 0, outputTokens: 0 } };
  const kinds = new Map<number, string>();
  for (const chunk of stream.split(/\r?\n\r?\n/)) {
    const data = chunk.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") continue;
    let e: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      e = JSON.parse(data);
    } catch {
      continue;
    }
    switch (e.type) {
      case "message_start":
        out.model = String(e.message?.model ?? out.model);
        out.usage.inputTokens += Number(e.message?.usage?.input_tokens ?? 0) + Number(e.message?.usage?.cache_read_input_tokens ?? 0);
        break;
      case "content_block_start":
        kinds.set(Number(e.index), String(e.content_block?.type ?? ""));
        if (e.content_block?.type === "text" && typeof e.content_block.text === "string") out.text += e.content_block.text;
        break;
      case "content_block_delta":
        if (e.delta?.type === "text_delta" && kinds.get(Number(e.index)) !== "thinking") out.text += String(e.delta.text ?? "");
        break;
      case "message_delta":
        if (e.delta?.stop_reason !== undefined) out.stopReason = e.delta.stop_reason;
        if (e.usage?.output_tokens !== undefined) out.usage.outputTokens = Number(e.usage.output_tokens);
        break;
      case "error":
        throw new AiError(e.error?.type === "overloaded_error" ? 503 : 502, e.error?.type === "overloaded_error" ? "ai_busy" : "ai_error", String(e.error?.message ?? ""));
    }
  }
  return out;
}

/** a non-streaming JSON reply (some proxies answer that way): same result shape */
export function parseMessage(m: Record<string, any>): ClaudeResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = (Array.isArray(m.content) ? m.content : []).filter((b: { type?: string }) => b?.type === "text").map((b: { text?: string }) => b.text ?? "").join("");
  return { text, model: String(m.model ?? ""), stopReason: m.stop_reason ?? null, usage: { inputTokens: Number(m.usage?.input_tokens ?? 0), outputTokens: Number(m.usage?.output_tokens ?? 0) } };
}

/** calls Claude and returns the parsed JSON object (throws AiError with a user-facing key) */
export async function callClaude(c: ClaudeCall, d: AiDeps, timeoutMs = CLAUDE_TIMEOUT_MS): Promise<{ data: unknown; model: string; usage: AiUsage }> {
  if (!d.env.ANTHROPIC_API_KEY?.trim()) throw new AiError(501, "no_key");
  const { url, init } = buildRequest(c, d.env);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  let raw: string;
  try {
    res = await d.fetch(url, { ...init, signal: ctl.signal });
    raw = await res.text();
  } catch (e) {
    throw (e as Error)?.name === "AbortError" ? new AiError(504, "timeout") : new AiError(502, "ai_error", String((e as Error)?.message ?? e));
  } finally {
    clearTimeout(t);
  }
  if (!res.ok) {
    d.log("anthropic error", { status: res.status, body: raw.slice(0, 300) });
    if (res.status === 401 || res.status === 403) throw new AiError(502, "ai_key_invalid");
    if (res.status === 429 || res.status === 529 || res.status === 503) throw new AiError(503, "ai_busy");
    if (res.status === 413) throw new AiError(413, "too_big");
    throw new AiError(502, "ai_error", raw.slice(0, 200));
  }
  const ctype = res.headers.get("content-type") ?? "";
  let r: ClaudeResult;
  if (ctype.includes("application/json")) {
    try {
      r = parseMessage(JSON.parse(raw));
    } catch {
      throw new AiError(502, "bad_output");
    }
  } else r = parseSse(raw);
  if (r.stopReason === "refusal") throw new AiError(422, "refusal");
  if (r.stopReason === "max_tokens") throw new AiError(422, "truncated");
  try {
    return { data: JSON.parse(r.text), model: r.model, usage: r.usage };
  } catch {
    d.log("unparseable answer", { stop: r.stopReason, head: r.text.slice(0, 200) });
    throw new AiError(502, "bad_output");
  }
}

/* ───────────────────────── one reader endpoint ───────────────────────── */

export interface Reader<T> {
  name: string;
  roles: string[];
  system: string;
  instruction: (body: AiReadRequest) => string;
  schema: Record<string, unknown>;
  maxTokens: number;
  validate: (raw: unknown) => { ok: boolean; value: T; errors: string[] };
}

export async function handleRead<T>(req: Request, reader: Reader<T>, d: AiDeps): Promise<Response> {
  if (req.method !== "POST") return fail(405, "method", { allow: "POST" });
  if (!d.env.ANTHROPIC_API_KEY?.trim()) return fail(501, "no_key");
  try {
    const body = await readJson(req);
    const auth = await authorize(req, typeof body.restaurantId === "string" ? body.restaurantId : undefined, reader.roles, d);
    if (!auth.ok) return fail(auth.status, auth.error);
    const slot = d.limiter.take(`${reader.name}:${auth.who}`);
    if (!slot.ok) return fail(429, "rate_limited", { "retry-after": String(slot.retryAfterSec) });
    const content = await contentOf(body, d);
    const started = Date.now();
    const r = await callClaude({ system: reader.system, content, instruction: reader.instruction(body), schema: reader.schema, maxTokens: reader.maxTokens }, d);
    const v = reader.validate(r.data);
    d.log(`${reader.name} done`, { ms: Date.now() - started, model: r.model, in: r.usage.inputTokens, out: r.usage.outputTokens, errors: v.errors.length });
    if (!v.ok) return fail(422, "empty");
    return json(200, { ok: true, result: v.value, warnings: v.errors.slice(0, 20), model: r.model, usage: r.usage } satisfies AiReadResponse<T>);
  } catch (e) {
    if (e instanceof AiError) return fail(e.status, e.key);
    d.log("unexpected", { error: String((e as Error)?.message ?? e) });
    return fail(500, "ai_error");
  }
}
