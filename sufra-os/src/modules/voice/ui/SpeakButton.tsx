/**
 * «اسمع» — the speak button (spec 1.1, 1.2, 1.11). Toggles: tap to read, tap again to stop. One utterance per page.
 * Works on the public guest pages (no session) and in the staff app. Renders nothing when the browser has no voice
 * and the server voice is off, so a guest never sees a dead button.
 */
import { Square, Volume2 } from "lucide-react";
import type { Dialect, VoiceSettings } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { DEFAULT_VOICE } from "../lib/settings";
import { speaker, ttsSupported, useSpeaking } from "./speech";
import { readDevice } from "./prefs";

export interface SpeakButtonProps {
  /** what is being read (item id, `cat:<id>`, …) */
  speakKey: string;
  /** built lazily on tap (cheap until used) */
  text: () => string;
  dialect?: Dialect;
  settings?: Pick<VoiceSettings, "rate" | "pitch" | "voicePreference" | "ttsProvider" | "serverVoiceId">;
  itemId?: string | null;
  restaurantId?: string;
  label?: string;
  size?: "sm" | "md";
  variant?: "ghost" | "soft" | "chip";
  className?: string;
  onPlayed?: () => void;
}

export function SpeakButton({ speakKey, text, dialect, settings = DEFAULT_VOICE, itemId, restaurantId, label, size = "md", variant = "ghost", className, onPlayed }: SpeakButtonProps) {
  const { L, lang } = useT();
  const speaking = useSpeaking() === speakKey;
  if (!ttsSupported() && settings.ttsProvider !== "server") return null;
  const dev = readDevice();
  if (dev.muted) return null;
  const d: Dialect = dev.dialect ?? dialect ?? (lang === "en" ? "en" : "eg");
  const name = speaking ? L("وقّف القراءة", "Stop reading") : (label ?? L("اسمع", "Listen"));
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={speaking}
      title={name}
      onClick={(e) => {
        e.stopPropagation();
        const t = text();
        if (!t) return;
        if (!speaking) onPlayed?.();
        speaker.toggle({
          key: speakKey,
          text: t,
          dialect: d,
          rate: dev.rate ?? settings.rate,
          pitch: dev.pitch ?? settings.pitch,
          pref: dev.voicePreference ?? settings.voicePreference,
          voiceName: dev.voiceName,
          provider: settings.ttsProvider,
          serverVoiceId: settings.serverVoiceId,
          itemId,
          restaurantId,
        });
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary [&_svg]:shrink-0",
        variant === "chip"
          ? "h-9 rounded-full border border-line bg-surface px-3 text-[13px] text-ink-2 hover:border-line-strong"
          : size === "sm"
            ? "size-9 rounded-full"
            : "size-11 rounded-full",
        variant === "soft" && "bg-primary-soft text-primary hover:bg-primary-soft/80",
        variant === "ghost" && "text-muted hover:bg-surface-3 hover:text-ink",
        speaking && "bg-primary text-primary-ink hover:bg-primary hover:text-primary-ink",
        className,
      )}
    >
      {speaking ? <Square className="size-4 fill-current" /> : <Volume2 className={size === "sm" ? "size-4" : "size-5"} />}
      {variant === "chip" ? <span>{name}</span> : null}
    </button>
  );
}
