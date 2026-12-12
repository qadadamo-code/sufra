/** api/_lib/voice-server — TTS/STT endpoints with a fake fetch (keyless 501, cache, validation, privacy). */
import { describe, expect, it } from "vitest";
import { RateLimiter } from "../../../../../api/_lib/wa-ratelimit";
import { AudioCache, cacheKey, handleStt, handleTts, status, textHash as serverHash, validateTts, type VoiceDeps } from "../../../../../api/_lib/voice-server";
import { textHash, ttsCacheKey } from "./tts";

const deps = (env: Record<string, string>, fetchImpl?: typeof fetch): VoiceDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    env,
    calls,
    limiter: new RateLimiter(5, 0.01),
    now: () => 1_000_000,
    log: () => undefined,
    fetch: (async (url: string | URL | Request) => {
      calls.push(String(url));
      return fetchImpl ? fetchImpl(url as string) : new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch,
  };
};
const post = (body: unknown, url = "https://x/api/voice-tts") => new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

describe("voice server", () => {
  it("keyless: 501 with the owner-setup env name", async () => {
    const r = await handleTts(post({ text: "كشري", dialect: "eg" }), deps({}));
    expect(r.status).toBe(501);
    expect((await r.json()).needs).toEqual(["ELEVENLABS_API_KEY"]);
    const s = await handleStt(new Request("https://x/api/voice-stt", { method: "POST", body: new Uint8Array(500), headers: { "content-type": "audio/webm" } }), deps({}));
    expect(s.status).toBe(501);
    expect(status({ VOICE_STT_PROVIDER: "openai" }).stt.needs).toEqual(["OPENAI_API_KEY"]);
  });
  it("generates once, then serves from cache", async () => {
    const d = deps({ ELEVENLABS_API_KEY: "k" });
    const body = { text: "كشري بخمسة وسبعين جنيه " + Math.random(), dialect: "eg", itemId: "i1" };
    const a = await handleTts(post(body), d);
    expect(a.status).toBe(200);
    expect(a.headers.get("x-cache")).toBe("miss");
    const b = await handleTts(post(body), d);
    expect(b.headers.get("x-cache")).toBe("hit");
    expect(d.calls.filter((c) => c.includes("text-to-speech"))).toHaveLength(1);
  });
  it("validates input", () => {
    expect(validateTts({ text: "" })).toEqual({ ok: false, error: "empty_text" });
    expect(validateTts({ text: "x".repeat(700) })).toEqual({ ok: false, error: "text_too_long" });
    const v = validateTts({ text: " a  b ", dialect: "zz", voiceId: "bad id!", rate: 5 });
    expect(v.ok && v.value).toMatchObject({ text: "a b", dialect: "eg", voiceId: undefined, rate: 1.2 });
  });
  it("stt rejects non-audio and passes the transcript through", async () => {
    const d = deps({ ELEVENLABS_API_KEY: "k" }, () => Promise.resolve(new Response(JSON.stringify({ text: " عايز كشري " }), { status: 200 })));
    expect((await handleStt(new Request("https://x/s", { method: "POST", body: "x", headers: { "content-type": "text/plain" } }), d)).status).toBe(415);
    const r = await handleStt(new Request("https://x/s?dialect=eg", { method: "POST", body: new Uint8Array(500), headers: { "content-type": "audio/webm" } }), d);
    expect(await r.json()).toEqual({ ok: true, text: "عايز كشري", provider: "elevenlabs" });
  });
  it("same cache key and hash as the browser", () => {
    expect(serverHash("كشري")).toBe(textHash("كشري"));
    expect(cacheKey({ itemId: "i1", dialect: "eg", voice: "default", text: "كشري" })).toBe(ttsCacheKey({ itemId: "i1", dialect: "eg", text: "كشري" }));
    const c = new AudioCache(2, 1000);
    c.set("a", new Uint8Array([1]), "audio/mpeg", 0);
    c.set("b", new Uint8Array([1]), "audio/mpeg", 0);
    c.set("c", new Uint8Array([1]), "audio/mpeg", 0);
    expect(c.get("a", 0)).toBeNull();
    expect(c.get("c", 5000)).toBeNull();
  });
});
