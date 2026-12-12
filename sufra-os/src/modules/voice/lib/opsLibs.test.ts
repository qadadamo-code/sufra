/** guest logging, note audio, pre-warm planning and the public guest settings. */
import { describe, expect, it } from "vitest";
import { guestLogPayload, throttle } from "./guestLog";
import { audioExpiresAt, baseMime, canKeep, clampRetention, isAudioExpired, noteAudioPath } from "./noteAudio";
import { planWarm, validateWarm } from "./warmPlan";
import { DEFAULT_VOICE, guestVoiceDefaults, publicVoiceFrom } from "./settings";

describe("guest session logging", () => {
  const stats = { turns: 5, intents: { add_item: 3, "DROP TABLE": 1, read_order: 999 }, ordersPlaced: 1, durationSec: 80.4, mode: "push_to_talk" as const, transcript: ["G: كشري", "W: تمام"] };
  it("counts only; transcript only when allowed; junk intents dropped", () => {
    const p = guestLogPayload(stats, false)!;
    expect(p.p_transcript).toBeNull();
    expect(p.p_intents).toEqual({ add_item: 3, read_order: 200 });
    expect(p.p_duration).toBe(80);
    expect(guestLogPayload(stats, true)!.p_transcript).toEqual(["G: كشري", "W: تمام"]);
    expect(guestLogPayload({ ...stats, turns: 0 }, true)).toBeNull();
  });
  it("device throttle: 3 per 10 minutes", () => {
    let t: number[] = [];
    const at = 1_000_000;
    for (let i = 0; i < 3; i++) {
      const r = throttle(t, at + i);
      expect(r.ok).toBe(true);
      t = r.times;
    }
    expect(throttle(t, at + 10).ok).toBe(false);
    expect(throttle(t, at + 11 * 60_000).ok).toBe(true);
  });
});

describe("note audio", () => {
  const rid = "cccccccc-0000-4000-8000-000000000001";
  it("paths under the restaurant folder, known audio types only", () => {
    expect(noteAudioPath(rid, "abcd1234", "audio/webm;codecs=opus")).toBe(`${rid}/abcd1234.webm`);
    expect(noteAudioPath(rid, "abcd1234", "video/mp4")).toBeNull();
    expect(noteAudioPath("../etc", "abcd1234", "audio/webm")).toBeNull();
    expect(baseMime("audio/mp4")).toBe("audio/mp4");
  });
  it("retention and expiry", () => {
    expect(clampRetention(0)).toBe(1);
    expect(clampRetention(500)).toBe(90);
    const created = "2026-12-01T00:00:00.000Z";
    expect(audioExpiresAt(created, 3)).toBe("2026-12-04T00:00:00.000Z");
    const n = { audioPath: "x", createdAt: created, audioExpiresAt: null };
    expect(isAudioExpired(n, Date.parse("2026-12-03T00:00:00Z"), 3)).toBe(false);
    expect(isAudioExpired(n, Date.parse("2026-12-05T00:00:00Z"), 3)).toBe(true);
    expect(isAudioExpired({ ...n, audioPath: null }, Date.parse("2027-01-01"), 3)).toBe(false);
  });
  it("keeps only when on and the blob is real", () => {
    expect(canKeep(false, { size: 5000, type: "audio/webm" })).toBe(false);
    expect(canKeep(true, { size: 5000, type: "audio/webm" })).toBe(true);
    expect(canKeep(true, { size: 50, type: "audio/webm" })).toBe(false);
    expect(canKeep(true, { size: 3_000_000, type: "audio/webm" })).toBe(false);
  });
});

describe("TTS pre-warm plan", () => {
  const items = [
    { itemId: "a", text: "كشري", hash: "00000001" },
    { itemId: "b", text: "فول", hash: "00000002" },
    { itemId: "b", text: "فول مكرر", hash: "00000003" },
    { itemId: "c", text: "طعمية", hash: "00000004" },
  ];
  it("skips unchanged hashes, regenerates changed, drops removed", () => {
    const manifest = [
      { itemId: "a", dialect: "eg", voice: "v", textHash: "00000001" },
      { itemId: "b", dialect: "eg", voice: "v", textHash: "ffffffff" },
      { itemId: "gone", dialect: "eg", voice: "v", textHash: "00000009" },
      { itemId: "c", dialect: "gulf", voice: "v", textHash: "00000004" },
    ];
    const p = planWarm(items, manifest, "eg", "v");
    expect(p.unchanged).toBe(1);
    expect(p.generate.map((i) => i.itemId)).toEqual(["b", "c"]);
    expect(p.removed).toEqual(["gone"]);
    expect(planWarm(items, manifest, "eg", "v", 1).remaining).toBe(1);
  });
  it("validates the request", () => {
    expect(validateWarm({ restaurantId: "nope", items: [] })).toEqual({ ok: false, error: "bad_restaurant" });
    const v = validateWarm({ restaurantId: "cccccccc-0000-4000-8000-000000000001", dialect: "xx", voiceId: "bad id", rate: 5, items: [{ itemId: "a", text: "  كشري  " }, { itemId: "../x", text: "y" }, { itemId: "b", text: "z".repeat(700) }] });
    expect(v.ok && v.dialect).toBe("eg");
    expect(v.ok && v.voiceId).toBe("");
    expect(v.ok && v.rate).toBe(1.2);
    expect(v.ok && v.items).toEqual([{ itemId: "a", text: "كشري" }]);
  });
});

describe("public guest voice settings", () => {
  it("falls back to currency defaults when not configured or broken", () => {
    expect(publicVoiceFrom(null, "SAR").dialect).toBe("gulf");
    expect(publicVoiceFrom({ configured: false, currency: "EGP" }, "EGP")).toEqual(guestVoiceDefaults("EGP"));
    expect(publicVoiceFrom("garbage", "EGP").dialect).toBe("eg");
  });
  it("applies the restaurant's settings, never staff ones", () => {
    const v = publicVoiceFrom({ configured: true, dialect: "lev", rate: 0.8, ttsProvider: "server", serverVoiceId: "abcdEFGH1234", a11y: { defaultOn: true, textScale: 9 }, chat: { guestTranscripts: true, storeAudio: true, mode: "weird" }, staff: { notesKeepAudio: true } }, "EGP");
    expect(v.dialect).toBe("lev");
    expect(v.rate).toBe(0.8);
    expect(v.ttsProvider).toBe("server");
    expect(v.a11y.defaultOn).toBe(true);
    expect(v.a11y.textScale).toBe(1.6);
    expect(v.chat.storeAudio).toBe(false);
    expect(v.chat.storeTranscripts).toBe(true);
    expect(v.chat.mode).toBe("push_to_talk");
    expect(v.staff).toEqual(DEFAULT_VOICE.staff);
    expect(publicVoiceFrom({ configured: true, dialect: "klingon", ttsProvider: "evil", serverVoiceId: "x/../y" }, "SAR")).toMatchObject({ dialect: "gulf", ttsProvider: "browser", serverVoiceId: "" });
  });
});
