/**
 * Tone tokens for data screens (after Planet CRM's components/finance/ui/tokens.ts, mapped to Sufra's colours).
 * Colour is for MEANING only: danger = late/at risk, warn = due soon/attention, ok = paid/done, neutral = nothing to see,
 * info = a note, primary/brass = the one accent (selection, the special thing). Every other colour on a screen must mean something.
 */
import type { Tone } from "../Badge";

export type { Tone };

export const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-ink",
  primary: "text-primary",
  brass: "text-brass-text",
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
  info: "text-info",
};

export const TONE_SOFT: Record<Tone, string> = {
  neutral: "bg-surface-3 text-ink-2 border-line",
  primary: "bg-primary-soft text-primary border-primary/25",
  brass: "bg-brass-soft text-brass-text border-brass/30",
  ok: "bg-ok-soft text-ok border-ok/25",
  warn: "bg-warn-soft text-warn border-warn/25",
  danger: "bg-danger-soft text-danger border-danger/25",
  info: "bg-info-soft text-info border-info/25",
};

export const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-faint",
  primary: "bg-primary",
  brass: "bg-brass",
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
  info: "bg-info",
};

/** the `data-tone` a toned row carries (src/styles: an edge bar on the reading side, in that tone) */
export const ROW_TONE: Partial<Record<Tone, string>> = { danger: "danger", warn: "warn", ok: "ok", info: "info", brass: "brass", primary: "brass" };
