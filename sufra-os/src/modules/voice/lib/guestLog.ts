/**
 * Anonymous guest voice-session logging (spec 2.13, privacy): counts and intent tallies only — never audio, never a
 * transcript unless the restaurant turned on chat.guestTranscripts. The server (guest_voice_log, 0113) re-checks all of
 * this and rate-limits per restaurant and table; the device also throttles itself so a reload loop sends nothing.
 */
import type { VoiceChatMode } from "@/data/voiceTypes";

export interface GuestSessionStats {
  turns: number;
  intents: Record<string, number>;
  ordersPlaced: number;
  durationSec: number;
  mode: VoiceChatMode;
  transcript: string[] | null;
}

export interface GuestLogPayload {
  p_mode: VoiceChatMode;
  p_turns: number;
  p_intents: Record<string, number>;
  p_orders: number;
  p_duration: number;
  p_transcript: string[] | null;
}

const INTENT_RE = /^[a-z_]{1,24}$/;
const int = (n: unknown, lo: number, hi: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : lo);

/** null = nothing worth logging (no turns) */
export function guestLogPayload(s: GuestSessionStats, allowTranscript: boolean): GuestLogPayload | null {
  const turns = int(s.turns, 0, 200);
  if (!turns) return null;
  const intents: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.intents ?? {}).slice(0, 20)) if (INTENT_RE.test(k)) intents[k] = int(v, 0, 200);
  const transcript = allowTranscript && Array.isArray(s.transcript) ? s.transcript.slice(0, 40).map((l) => String(l).slice(0, 300)) : null;
  return { p_mode: s.mode === "hands_free" ? "hands_free" : "push_to_talk", p_turns: turns, p_intents: intents, p_orders: int(s.ordersPlaced, 0, 20), p_duration: int(s.durationSec, 0, 3600), p_transcript: transcript };
}

/** device throttle: at most `max` logs per `windowMs`; returns the kept timestamps and whether this one may go */
export function throttle(times: readonly number[], now: number, max = 3, windowMs = 10 * 60_000): { ok: boolean; times: number[] } {
  const kept = times.filter((t) => Number.isFinite(t) && now - t < windowMs && t <= now);
  if (kept.length >= max) return { ok: false, times: kept };
  return { ok: true, times: [...kept, now] };
}
