/**
 * Per-device voice + accessibility preferences (spec 1.5, 1.8–1.10). Stored in localStorage only (never on the server);
 * every read/write is guarded (private windows, blocked storage) and the page works without them.
 */
import { useCallback, useEffect, useState } from "react";
import type { Dialect, VoicePreference } from "@/data/voiceTypes";
import { loadJSON, saveJSON } from "@/lib/storage";
import { clamp } from "../lib/settings";

export interface A11yPrefs {
  on: boolean;
  textScale: number;
  highContrast: boolean;
  autoReadOnFocus: boolean;
}
export interface DevicePrefs {
  /** null = follow the restaurant */
  dialect: Dialect | null;
  rate: number | null;
  pitch: number | null;
  voicePreference: VoicePreference | null;
  voiceName: string;
  /** device mute for every speak button */
  muted: boolean;
}

export const A11Y_KEY = "sufra.a11y";
export const VOICE_KEY = "sufra.voice";
const A11Y_DEFAULT: A11yPrefs = { on: false, textScale: 1.25, highContrast: false, autoReadOnFocus: false };
const VOICE_DEFAULT: DevicePrefs = { dialect: null, rate: null, pitch: null, voicePreference: null, voiceName: "", muted: false };

const EVT = "sufra:voice-prefs";

export function readA11y(defaultOn = false): A11yPrefs {
  const p = { ...A11Y_DEFAULT, on: defaultOn, ...loadJSON<Partial<A11yPrefs>>(A11Y_KEY, {}) };
  return { ...p, textScale: clamp(Number(p.textScale), 1, 1.6) };
}
export function readDevice(): DevicePrefs {
  return { ...VOICE_DEFAULT, ...loadJSON<Partial<DevicePrefs>>(VOICE_KEY, {}) };
}

function emit() {
  try {
    window.dispatchEvent(new Event(EVT));
  } catch {
    /* no window (tests) */
  }
}

export function useA11y(defaultOn = false): [A11yPrefs, (p: Partial<A11yPrefs>) => void] {
  const [p, setP] = useState(() => readA11y(defaultOn));
  useEffect(() => {
    const on = () => setP(readA11y(defaultOn));
    window.addEventListener(EVT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(EVT, on);
      window.removeEventListener("storage", on);
    };
  }, [defaultOn]);
  const set = useCallback((x: Partial<A11yPrefs>) => {
    saveJSON(A11Y_KEY, { ...readA11y(defaultOn), ...x });
    emit();
  }, [defaultOn]);
  return [p, set];
}

export function useDevicePrefs(): [DevicePrefs, (p: Partial<DevicePrefs>) => void] {
  const [p, setP] = useState(readDevice);
  useEffect(() => {
    const on = () => setP(readDevice());
    window.addEventListener(EVT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(EVT, on);
      window.removeEventListener("storage", on);
    };
  }, []);
  const set = useCallback((x: Partial<DevicePrefs>) => {
    saveJSON(VOICE_KEY, { ...readDevice(), ...x });
    emit();
  }, []);
  return [p, set];
}

/** style for the accessibility wrapper: larger text + high-contrast tokens */
export function a11yStyle(p: A11yPrefs): React.CSSProperties | undefined {
  if (!p.on) return undefined;
  // the app sizes text in px, so scale the whole block (CSS zoom keeps one column at 360 px: no sideways scroll)
  const s: Record<string, string | number> = { zoom: p.textScale };
  if (p.highContrast) {
    // Tailwind reads --color-*; set both layers so the override reaches every utility
    for (const [k, v] of [["muted", "var(--sf-ink)"], ["faint", "var(--sf-ink-2)"], ["line", "var(--sf-ink-2)"]]) {
      s[`--sf-${k}`] = v;
      s[`--color-${k}`] = v;
    }
  }
  return s as React.CSSProperties;
}
