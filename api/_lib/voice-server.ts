/**
 * Server voice: optional text-to-speech and speech-to-text providers behind env vars (spec voice-conversations 1.6, 1.7, 2.4).
 * Keyless default is the browser (speechSynthesis / SpeechRecognition); these endpoints answer 501 with
 * `needs: [ENV]` when a key is missing, and the page falls back to the browser engine.
 *
 * Environment:
 *   ELEVENLABS_API_KEY     TTS (eleven_multilingual_v2) and STT (scribe_v1)
 *   ELEVENLABS_VOICE_ID    default voice (a multilingual voice that speaks Arabic)
 *   ELEVENLABS_MODEL       default eleven_multilingual_v2
 *   VOICE_STT_PROVIDER     "elevenlabs" (default) | "openai" (+ OPENAI_API_KEY, whisper-1)
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   optional storage cache (bucket "tts-cache")
 * Privacy: audio sent for STT is never stored; generated TTS audio is cached per item+language+dialect+voice+text hash.
 * Self-contained (no sufra-os imports) — bundled into api/_dist/voice.cjs by scripts/bundle-api.mjs.
 */
import { RateLimiter } from "./wa-ratelimit";

export type VoiceEnv = Partial<Record<string, string | undefined>>;

export interface VoiceDeps {
  env: VoiceEnv;
  fetch: typeof fetch;
  limiter: RateLimiter;
  now: () => number;
  log: (msg: string, data?: Record<string, unknown>) => void;
}

const sharedLimiter = new RateLimiter(30, 0.5);

export function makeVoiceDeps(env: VoiceEnv = process.env): VoiceDeps {
  return { env, fetch: globalThis.fetch.bind(globalThis), limiter: sharedLimiter, now: Date.now, log: (m, d) => console.log(`[voice] ${m}`, d ? JSON.stringify(d) : "") };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

export const DIALECTS = ["eg", "lev", "gulf", "msa", "en"] as const;
export type Dialect = (typeof DIALECTS)[number];

/** djb2 (same as sufra-os/src/modules/voice/lib/tts.ts textHash) */
export function textHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function cacheKey(p: { itemId?: string | null; dialect: Dialect; voice: string; text: string }): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "x";
  const lang = p.dialect === "en" ? "en" : "ar";
  return `${safe(p.itemId ?? "text")}.${lang}.${p.dialect}.${safe(p.voice || "default")}.${textHash(p.text)}`;
}

/** small LRU of generated audio per warm instance */
export class AudioCache {
  private m = new Map<string, { at: number; audio: Uint8Array; type: string }>();
  constructor(private max = 200, private ttlMs = 30 * 86_400_000) {}
  get(k: string, now: number) {
    const v = this.m.get(k);
    if (!v) return null;
    if (now - v.at > this.ttlMs) {
      this.m.delete(k);
      return null;
    }
    this.m.delete(k);
    this.m.set(k, v);
    return v;
  }
  set(k: string, audio: Uint8Array, type: string, now: number) {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(k, { at: now, audio, type });
  }
  get size() {
    return this.m.size;
  }
}
const memCache = new AudioCache();

function storage(d: VoiceDeps) {
  const url = (d.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (d.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) return null;
  const h = { apikey: key, authorization: `Bearer ${key}` };
  return {
    async get(path: string): Promise<Uint8Array | null> {
      const r = await d.fetch(`${url}/storage/v1/object/tts-cache/${path}`, { headers: h }).catch(() => null);
      return r && r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    },
    async put(path: string, body: Uint8Array) {
      await d.fetch(`${url}/storage/v1/object/tts-cache/${path}`, { method: "POST", headers: { ...h, "content-type": "audio/mpeg", "x-upsert": "true" }, body: body as unknown as BodyInit }).catch(() => undefined);
    },
  };
}

/** the voice a request ends up with — the same rule for live requests and the pre-warm job (cache keys must match) */
export const DEFAULT_VOICE_ID = "pNInz6obpgDQGcFmaJgB";
export const resolveVoice = (env: VoiceEnv, voiceId?: string | null) => (voiceId && /^[A-Za-z0-9]{8,40}$/.test(voiceId) ? voiceId : "") || env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_VOICE_ID;

/** one ElevenLabs generation → mp3 bytes, or an error code */
export async function synthesize(d: VoiceDeps, p: { key: string; voice: string; text: string; dialect: Dialect; rate?: number }): Promise<{ ok: true; audio: Uint8Array } | { ok: false; status: number; error: string }> {
  const model = d.env.ELEVENLABS_MODEL?.trim() || "eleven_multilingual_v2";
  let r: Response;
  try {
    r = await d.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(p.voice)}?output_format=mp3_44100_64`, {
      method: "POST",
      headers: { "xi-api-key": p.key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: p.text, model_id: model, language_code: p.dialect === "en" ? "en" : "ar", voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: p.rate ?? 1 } }),
    });
  } catch (e) {
    d.log("tts network", { error: (e as Error).message });
    return { ok: false, status: 502, error: "provider_unreachable" };
  }
  if (!r.ok) {
    d.log("tts failed", { status: r.status });
    return { ok: false, status: r.status === 429 ? 429 : 502, error: "provider_error" };
  }
  return { ok: true, audio: new Uint8Array(await r.arrayBuffer()) };
}

/** the shared audio store (bucket tts-cache) for the pre-warm job; null without Supabase */
export const ttsStore = (d: VoiceDeps) => storage(d);

const clientKey = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "anon";

export function status(env: VoiceEnv) {
  const stt = (env.VOICE_STT_PROVIDER || "elevenlabs").trim();
  return {
    tts: { server: !!env.ELEVENLABS_API_KEY, provider: env.ELEVENLABS_API_KEY ? "elevenlabs" : null, needs: env.ELEVENLABS_API_KEY ? [] : ["ELEVENLABS_API_KEY"] },
    stt: {
      server: stt === "openai" ? !!env.OPENAI_API_KEY : !!env.ELEVENLABS_API_KEY,
      provider: stt === "openai" ? "openai" : "elevenlabs",
      needs: stt === "openai" ? (env.OPENAI_API_KEY ? [] : ["OPENAI_API_KEY"]) : env.ELEVENLABS_API_KEY ? [] : ["ELEVENLABS_API_KEY"],
    },
    cache: env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY ? "storage" : "memory",
  };
}

export interface TtsBody {
  text: string;
  dialect: Dialect;
  itemId?: string | null;
  voiceId?: string;
  restaurantId?: string;
  rate?: number;
}

export function validateTts(raw: unknown): { ok: true; value: TtsBody } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "bad_body" };
  const b = raw as Record<string, unknown>;
  const text = typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim() : "";
  if (!text) return { ok: false, error: "empty_text" };
  if (text.length > 600) return { ok: false, error: "text_too_long" };
  const dialect = DIALECTS.includes(b.dialect as Dialect) ? (b.dialect as Dialect) : "eg";
  const voiceId = typeof b.voiceId === "string" && /^[A-Za-z0-9]{8,40}$/.test(b.voiceId) ? b.voiceId : undefined;
  const itemId = typeof b.itemId === "string" ? b.itemId.slice(0, 64) : null;
  const restaurantId = typeof b.restaurantId === "string" ? b.restaurantId.slice(0, 64) : undefined;
  const rate = typeof b.rate === "number" && Number.isFinite(b.rate) ? Math.min(1.2, Math.max(0.7, b.rate)) : undefined;
  return { ok: true, value: { text, dialect, itemId, voiceId, restaurantId, rate } };
}

/** POST /api/voice-tts → audio/mpeg (x-cache: hit|miss|storage). GET → provider status. */
export async function handleTts(req: Request, d: VoiceDeps): Promise<Response> {
  if (req.method === "GET") return json(200, status(d.env));
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "GET, POST" });
  const key = d.env.ELEVENLABS_API_KEY?.trim();
  if (!key) return json(501, { error: "not_configured", needs: ["ELEVENLABS_API_KEY"], message: "needs owner setup: ELEVENLABS_API_KEY — the page uses the browser voice meanwhile." });
  const raw = await req.text();
  if (raw.length > 8_000) return json(413, { error: "too_large" });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "bad_json" });
  }
  const v = validateTts(body);
  if (!v.ok) return json(400, { error: v.error });
  const t = v.value;
  const voice = resolveVoice(d.env, t.voiceId);
  const k = cacheKey({ itemId: t.itemId, dialect: t.dialect, voice, text: t.text });
  const now = d.now();
  const hit = memCache.get(k, now);
  const headers = { "content-type": "audio/mpeg", "cache-control": "public, max-age=2592000, immutable" };
  if (hit) return new Response(hit.audio as unknown as BodyInit, { status: 200, headers: { ...headers, "x-cache": "hit" } });
  const st = storage(d);
  const stored = st ? await st.get(`${k}.mp3`) : null;
  if (stored) {
    memCache.set(k, stored, "audio/mpeg", now);
    return new Response(stored as unknown as BodyInit, { status: 200, headers: { ...headers, "x-cache": "storage" } });
  }
  // only uncached generations spend the rate limit
  const lim = d.limiter.take(`${t.restaurantId ?? "public"}:${clientKey(req)}`, now);
  if (!lim.ok) return json(429, { error: "rate_limited", retryAfter: lim.retryAfterSec }, { "retry-after": String(lim.retryAfterSec) });
  const gen = await synthesize(d, { key, voice, text: t.text, dialect: t.dialect, rate: t.rate });
  if (!gen.ok) return json(gen.status, { error: gen.error });
  const audio = gen.audio;
  memCache.set(k, audio, "audio/mpeg", now);
  if (st) await st.put(`${k}.mp3`, audio);
  return new Response(audio as unknown as BodyInit, { status: 200, headers: { ...headers, "x-cache": "miss" } });
}

/** POST /api/voice-stt  body: raw audio (webm/ogg/mp4/wav ≤ 2 MB), query ?dialect=eg → { ok, text }. Never stores audio. */
export async function handleStt(req: Request, d: VoiceDeps): Promise<Response> {
  if (req.method === "GET") return json(200, status(d.env));
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "GET, POST" });
  const s = status(d.env).stt;
  if (!s.server) return json(501, { error: "not_configured", needs: s.needs, message: `needs owner setup: ${s.needs.join(", ")} — the page uses the browser recognizer meanwhile.` });
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!/^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|m4a)$/.test(type)) return json(415, { error: "unsupported_audio" });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 2_000_000) return json(413, { error: "too_large" });
  const lim = d.limiter.take(`stt:${clientKey(req)}`, d.now());
  if (!lim.ok) return json(429, { error: "rate_limited", retryAfter: lim.retryAfterSec });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > 2_000_000) return json(413, { error: "too_large" });
  if (buf.byteLength < 200) return json(400, { error: "empty_audio" });
  const dialect = new URL(req.url).searchParams.get("dialect");
  const lang = dialect === "en" ? "en" : "ar";
  const form = new FormData();
  const blob = new Blob([buf as unknown as BlobPart], { type });
  let url: string;
  let headers: Record<string, string>;
  if (s.provider === "openai") {
    url = "https://api.openai.com/v1/audio/transcriptions";
    headers = { authorization: `Bearer ${d.env.OPENAI_API_KEY!.trim()}` };
    form.append("file", blob, `speech.${type.split("/")[1]}`);
    form.append("model", "whisper-1");
    form.append("language", lang);
  } else {
    url = "https://api.elevenlabs.io/v1/speech-to-text";
    headers = { "xi-api-key": d.env.ELEVENLABS_API_KEY!.trim() };
    form.append("file", blob, `speech.${type.split("/")[1]}`);
    form.append("model_id", "scribe_v1");
    form.append("language_code", lang === "ar" ? "ara" : "eng");
  }
  try {
    const r = await d.fetch(url, { method: "POST", headers, body: form });
    if (!r.ok) return json(502, { error: "provider_error", status: r.status });
    const j = (await r.json()) as { text?: string };
    return json(200, { ok: true, text: (j.text ?? "").trim().slice(0, 2000), provider: s.provider });
  } catch (e) {
    d.log("stt network", { error: (e as Error).message });
    return json(502, { error: "provider_unreachable" });
  }
}
