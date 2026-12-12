/**
 * The voice conversation as a state machine (spec 2.1, 2.2, 2.11, 2.12). Pure reducer: the UI feeds events
 * (mic pressed, speech heard, reply ready, speech finished…) and renders the state. No audio is kept here.
 *
 *   idle ──PRESS/AUTO_LISTEN──▶ listening ──HEARD──▶ thinking ──REPLY──▶ speaking ──SPOKEN──▶ idle | listening (hands-free)
 *                                  ▲                                         │
 *                                  └─────────── BARGE_IN (bargeIn on) ───────┘
 *   any change to the order sets `pending`; only YES (voice when confirmBy allows, or tap) applies it, NO/timeout drops it.
 */
import type { VoiceChatMode } from "@/data/voiceTypes";
import type { VoiceIntent } from "./intents";

export type DialogPhase = "idle" | "listening" | "thinking" | "speaking" | "error";

export interface VoiceTurn {
  id: number;
  role: "user" | "assistant";
  text: string;
  intent?: VoiceIntent["kind"];
  at: number;
}

export interface Pending {
  intent: VoiceIntent;
  prompt: string;
  since: number;
}

export interface DialogState {
  phase: DialogPhase;
  mode: VoiceChatMode;
  bargeIn: boolean;
  confirmBy: "voice_or_tap" | "tap_only";
  turns: VoiceTurn[];
  interim: string;
  pending: Pending | null;
  error: string | null;
  /** counters for the session log (analytics; never audio) */
  stats: { turns: number; bargeIns: number; confirmed: number; declined: number; intents: Record<string, number> };
  seq: number;
}

export type DialogEvent =
  | { type: "PRESS" }
  | { type: "RELEASE" }
  | { type: "AUTO_LISTEN" }
  | { type: "INTERIM"; text: string }
  | { type: "HEARD"; text: string; intent: VoiceIntent; at: number }
  | { type: "REPLY"; text: string; at: number; pending?: Pending | null }
  | { type: "SPOKEN" }
  | { type: "BARGE_IN" }
  | { type: "CONFIRM"; at: number }
  | { type: "DECLINE"; at: number }
  | { type: "TIMEOUT"; now: number; ms?: number }
  | { type: "ERROR"; message: string }
  | { type: "STOP" }
  | { type: "SET_MODE"; mode: VoiceChatMode };

export const PENDING_TIMEOUT_MS = 20_000;

export function initialDialog(o: { mode: VoiceChatMode; bargeIn: boolean; confirmBy: "voice_or_tap" | "tap_only" }): DialogState {
  return { phase: "idle", mode: o.mode, bargeIn: o.bargeIn, confirmBy: o.confirmBy, turns: [], interim: "", pending: null, error: null, stats: { turns: 0, bargeIns: 0, confirmed: 0, declined: 0, intents: {} }, seq: 0 };
}

const turn = (s: DialogState, role: VoiceTurn["role"], text: string, at: number, intent?: VoiceIntent["kind"]): DialogState => ({
  ...s,
  seq: s.seq + 1,
  turns: [...s.turns, { id: s.seq + 1, role, text, intent, at }].slice(-60),
});

export function dialogReducer(s: DialogState, e: DialogEvent): DialogState {
  switch (e.type) {
    case "PRESS":
    case "AUTO_LISTEN":
      if (s.phase === "speaking" && !s.bargeIn && e.type === "AUTO_LISTEN") return s;
      return { ...s, phase: "listening", interim: "", error: null };
    case "RELEASE":
      return s.phase === "listening" && !s.interim ? { ...s, phase: "idle" } : s;
    case "INTERIM":
      return s.phase === "listening" ? { ...s, interim: e.text } : s;
    case "HEARD": {
      const next = turn({ ...s, phase: "thinking", interim: "" }, "user", e.text, e.at, e.intent.kind);
      const intents = { ...s.stats.intents, [e.intent.kind]: (s.stats.intents[e.intent.kind] ?? 0) + 1 };
      return { ...next, stats: { ...s.stats, turns: s.stats.turns + 1, intents } };
    }
    case "REPLY": {
      const next = turn({ ...s, phase: "speaking" }, "assistant", e.text, e.at);
      return e.pending !== undefined ? { ...next, pending: e.pending } : next;
    }
    case "SPOKEN":
      if (s.phase !== "speaking") return s;
      return { ...s, phase: s.mode === "hands_free" ? "listening" : "idle" };
    case "BARGE_IN":
      if (s.phase !== "speaking" || !s.bargeIn) return s;
      return { ...s, phase: "listening", interim: "", stats: { ...s.stats, bargeIns: s.stats.bargeIns + 1 } };
    case "CONFIRM":
      if (!s.pending) return s;
      return { ...s, pending: null, stats: { ...s.stats, confirmed: s.stats.confirmed + 1 } };
    case "DECLINE":
      if (!s.pending) return s;
      return { ...s, pending: null, stats: { ...s.stats, declined: s.stats.declined + 1 } };
    case "TIMEOUT":
      if (!s.pending || e.now - s.pending.since < (e.ms ?? PENDING_TIMEOUT_MS)) return s;
      return { ...s, pending: null, stats: { ...s.stats, declined: s.stats.declined + 1 } };
    case "ERROR":
      return { ...s, phase: "error", error: e.message, interim: "" };
    case "STOP":
      return { ...s, phase: "idle", interim: "" };
    case "SET_MODE":
      return { ...s, mode: e.mode, phase: s.phase === "listening" && e.mode === "push_to_talk" ? "idle" : s.phase };
  }
}

/** May a spoken yes/no answer the pending confirmation? (tap is always allowed) */
export const voiceMayConfirm = (s: DialogState) => !!s.pending && s.confirmBy === "voice_or_tap";

/** Echo guard: results heard right after TTS starts are the speaker's own voice. */
export const isEcho = (heardAt: number, speakStartedAt: number | null, guardMs = 300) => speakStartedAt !== null && heardAt - speakStartedAt >= 0 && heardAt - speakStartedAt < guardMs;
