/**
 * Browser speech engines (spec 1.1–1.7, 2.1–2.4): one Speaker for the whole page (a new utterance cancels the old),
 * optional server TTS (/api/voice-tts, ElevenLabs) that falls back to the browser voice on 501 / errors / timeouts,
 * and a Listener over the Web Speech API (SpeechRecognition) with optional server STT (/api/voice-stt).
 * No audio is kept: recordings for server STT live in memory until the reply arrives.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Dialect, VoicePreference } from "@/data/voiceTypes";
import { dialectInfo } from "../lib/dialects";
import { chunkForSpeech, pickVoice, ttsCacheKey } from "../lib/tts";

export interface SpeakRequest {
  /** what is speaking (an item id, "cat:<id>", "readback"…) — lets buttons show their own state */
  key: string;
  text: string;
  dialect: Dialect;
  rate?: number;
  pitch?: number;
  pref?: VoicePreference;
  voiceName?: string;
  provider?: "browser" | "server";
  serverVoiceId?: string;
  itemId?: string | null;
  restaurantId?: string;
  onEnd?: () => void;
}

type Listener = () => void;
const synth = (): SpeechSynthesis | null => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

export const ttsSupported = () => !!synth();

/** server status from GET /api/voice-tts; null = unknown / unreachable */
export interface ServerVoiceStatus {
  tts: { server: boolean; needs: string[] };
  stt: { server: boolean; needs: string[]; provider: string };
  cache: "storage" | "memory";
}

class Speaker {
  current: string | null = null;
  serverOff = false;
  private subs = new Set<Listener>();
  private audio: HTMLAudioElement | null = null;
  private urls = new Map<string, string>();
  private token = 0;

  subscribe = (l: Listener) => {
    this.subs.add(l);
    return () => this.subs.delete(l);
  };
  get = () => this.current;
  private set(k: string | null) {
    this.current = k;
    this.subs.forEach((l) => l());
  }

  stop = () => {
    this.token++;
    synth()?.cancel();
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
    }
    this.set(null);
  };

  /** speak (toggle: the same key again stops) */
  toggle = (r: SpeakRequest) => {
    if (this.current === r.key) return this.stop();
    void this.speak(r);
  };

  speak = async (r: SpeakRequest): Promise<void> => {
    this.stop();
    const my = ++this.token;
    this.set(r.key);
    const done = () => {
      if (my !== this.token) return;
      this.set(null);
      r.onEnd?.();
    };
    if (r.provider === "server" && !this.serverOff && r.text.length <= 600) {
      const ok = await this.server(r, my, done);
      if (ok || my !== this.token) return;
    }
    this.browser(r, my, done);
  };

  private async server(r: SpeakRequest, my: number, done: () => void): Promise<boolean> {
    const key = ttsCacheKey({ itemId: r.itemId, dialect: r.dialect, voice: r.serverVoiceId ?? "", text: r.text });
    let url = this.urls.get(key);
    if (!url) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch("/api/voice-tts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: r.text, dialect: r.dialect, itemId: r.itemId ?? null, voiceId: r.serverVoiceId || undefined, restaurantId: r.restaurantId, rate: r.rate }),
          signal: ctl.signal,
        });
        clearTimeout(t);
        if (res.status === 501) this.serverOff = true;
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("audio")) return false;
        url = URL.createObjectURL(await res.blob());
        this.urls.set(key, url);
      } catch {
        return false;
      }
    }
    if (my !== this.token) return true;
    const a = new Audio(url);
    this.audio = a;
    a.onended = done;
    a.onerror = done;
    try {
      await a.play();
      return true;
    } catch {
      return false;
    }
  }

  private browser(r: SpeakRequest, my: number, done: () => void) {
    const s = synth();
    if (!s) return done();
    const info = dialectInfo(r.dialect);
    const voice = pickVoice(s.getVoices(), r.dialect, r.pref ?? "auto", r.voiceName ?? "");
    const parts = chunkForSpeech(r.text);
    if (!parts.length) return done();
    // Chrome stops long queues silently; speak chunk by chunk
    const next = (i: number) => {
      if (my !== this.token) return;
      if (i >= parts.length) return done();
      const u = new SpeechSynthesisUtterance(parts[i]);
      u.lang = voice?.lang ?? info.tags[0];
      if (voice) u.voice = voice;
      u.rate = r.rate ?? 1;
      u.pitch = r.pitch ?? 1;
      u.onend = () => next(i + 1);
      u.onerror = () => next(i + 1);
      s.speak(u);
    };
    next(0);
  }
}

export const speaker = new Speaker();

export function useSpeaking(): string | null {
  return useSyncExternalStore(speaker.subscribe, speaker.get, () => null);
}

/** the voices list arrives late (voiceschanged) */
export function useVoices(): SpeechSynthesisVoice[] {
  const [v, setV] = useState<SpeechSynthesisVoice[]>(() => synth()?.getVoices() ?? []);
  useEffect(() => {
    const s = synth();
    if (!s) return;
    const on = () => setV(s.getVoices());
    on();
    s.addEventListener?.("voiceschanged", on);
    return () => s.removeEventListener?.("voiceschanged", on);
  }, []);
  return v;
}

export function useServerVoiceStatus(): ServerVoiceStatus | null | "unreachable" {
  const [s, setS] = useState<ServerVoiceStatus | null | "unreachable">(null);
  useEffect(() => {
    let off = false;
    fetch("/api/voice-tts", { headers: { accept: "application/json" } })
      .then(async (r) => {
        const j = (await r.json()) as ServerVoiceStatus;
        if (!off) setS(j && typeof j.tts === "object" ? j : "unreachable");
      })
      .catch(() => !off && setS("unreachable"));
    return () => {
      off = true;
    };
  }, []);
  return s;
}

// ─── listening ───────────────────────────────────────────────────────────────

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const recognitionCtor = (): (new () => RecognitionLike) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const sttSupported = () => !!recognitionCtor() || (typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
export const browserSttSupported = () => !!recognitionCtor();

export interface ListenHandlers {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (code: "no_speech" | "not_allowed" | "unsupported" | "network" | "server" | "other") => void;
  onEnd?: () => void;
}

export interface ListenSession {
  stop(): void;
  abort(): void;
}

/**
 * Start listening. Browser recognizer when there is one (and the owner did not pick the server);
 * otherwise record ≤ maxSec and post to /api/voice-stt. Returns null when nothing can listen.
 */
export function listen(o: { dialect: Dialect; provider?: "browser" | "server"; maxSec?: number; silenceMs?: number; continuous?: boolean } & ListenHandlers): ListenSession | null {
  const Ctor = recognitionCtor();
  if (Ctor && o.provider !== "server") return browserListen(Ctor, o);
  if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined") return serverListen(o);
  if (Ctor) return browserListen(Ctor, o);
  o.onError?.("unsupported");
  return null;
}

function browserListen(Ctor: new () => RecognitionLike, o: Parameters<typeof listen>[0]): ListenSession {
  const r = new Ctor();
  r.lang = dialectInfo(o.dialect).tags[0];
  r.continuous = !!o.continuous;
  r.interimResults = true;
  r.maxAlternatives = 1;
  let finalText = "";
  let ended = false;
  let silence: ReturnType<typeof setTimeout> | null = null;
  const cap = setTimeout(() => r.stop(), (o.maxSec ?? 15) * 1000);
  const arm = () => {
    if (silence) clearTimeout(silence);
    silence = setTimeout(() => r.stop(), o.silenceMs ?? 1800);
  };
  r.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) finalText = `${finalText} ${res[0].transcript}`.trim();
      else interim += res[0].transcript;
    }
    o.onInterim?.(`${finalText} ${interim}`.trim());
    arm();
  };
  r.onerror = (e) => {
    o.onError?.(e.error === "no-speech" ? "no_speech" : e.error === "not-allowed" || e.error === "service-not-allowed" ? "not_allowed" : e.error === "network" ? "network" : "other");
  };
  r.onend = () => {
    if (ended) return;
    ended = true;
    clearTimeout(cap);
    if (silence) clearTimeout(silence);
    if (finalText) o.onFinal(finalText);
    o.onEnd?.();
  };
  try {
    r.start();
  } catch {
    o.onError?.("other");
  }
  return {
    stop: () => r.stop(),
    abort: () => {
      finalText = "";
      r.abort();
    },
  };
}

function serverListen(o: Parameters<typeof listen>[0]): ListenSession {
  let rec: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let aborted = false;
  const chunks: Blob[] = [];
  let cap: ReturnType<typeof setTimeout> | null = null;
  const release = () => stream?.getTracks().forEach((t) => t.stop());
  void navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((s) => {
      stream = s;
      if (aborted) return release();
      rec = new MediaRecorder(s);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        release();
        if (aborted || !chunks.length) return o.onEnd?.();
        const blob = new Blob(chunks, { type: rec?.mimeType || "audio/webm" });
        chunks.length = 0; // never kept
        try {
          const res = await fetch(`/api/voice-stt?dialect=${o.dialect}`, { method: "POST", headers: { "content-type": blob.type.split(";")[0] }, body: blob });
          const j = (await res.json().catch(() => ({}))) as { text?: string };
          if (res.ok && j.text) o.onFinal(j.text);
          else o.onError?.("server");
        } catch {
          o.onError?.("network");
        }
        o.onEnd?.();
      };
      rec.start();
      cap = setTimeout(() => rec?.state === "recording" && rec.stop(), (o.maxSec ?? 15) * 1000);
    })
    .catch(() => {
      o.onError?.("not_allowed");
      o.onEnd?.();
    });
  return {
    stop: () => {
      if (cap) clearTimeout(cap);
      if (rec?.state === "recording") rec.stop();
    },
    abort: () => {
      aborted = true;
      if (cap) clearTimeout(cap);
      if (rec?.state === "recording") rec.stop();
      else release();
    },
  };
}

/** a short two-tone chime for kitchen alerts (no files) */
export function chime() {
  try {
    const Ctx = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 660].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.18);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* audio blocked until a tap: the spoken alert still plays */
  }
}
