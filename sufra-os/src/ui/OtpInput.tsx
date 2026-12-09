/**
 * OtpInput — one box per digit (after Planet CRM's otp-input): typing moves on, Backspace moves back, pasting a whole code
 * fills every box, Arabic digits (٠-٩) become Latin, the phone offers SMS autofill (`autocomplete="one-time-code"`).
 * Always LTR so the code reads left to right in Arabic too. `onComplete` fires when the last box fills.
 *
 *   <OtpInput length={6} value={code} onChange={setCode} onComplete={verify} />
 */
import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

/** keep digits only, Arabic-Indic → Latin (pure; tested) */
export function otpDigits(s: string, length: number): string {
  return s
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\D/g, "")
    .slice(0, length);
}

export function OtpInput({ length = 6, value, onChange, onComplete, disabled, invalid, autoFocus, mask, label = "Code", className }: {
  length?: number;
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  /** show dots instead of digits (a PIN) */
  mask?: boolean;
  label?: string;
  className?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const chars = Array.from({ length }, (_, i) => value[i] ?? "");
  const set = (next: string, focus?: number) => {
    const v = otpDigits(next, length);
    onChange(v);
    if (focus != null) refs.current[Math.min(length - 1, Math.max(0, focus))]?.focus();
    if (v.length === length) onComplete?.(v);
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      if (chars[i]) set(value.slice(0, i) + value.slice(i + 1), i);
      else if (i > 0) set(value.slice(0, i - 1) + value.slice(i), i - 1);
    } else if (e.key === "ArrowLeft") (e.preventDefault(), refs.current[i - 1]?.focus());
    else if (e.key === "ArrowRight") (e.preventDefault(), refs.current[i + 1]?.focus());
  };
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const d = otpDigits(e.clipboardData.getData("text"), length);
    if (!d) return;
    e.preventDefault();
    set(d, d.length);
  };
  return (
    <div role="group" aria-label={label} dir="ltr" className={cn("flex gap-2", invalid && "animate-shake", className)}>
      {chars.map((c, i) => (
        <input
          key={i}
          ref={(el) => void (refs.current[i] = el)}
          value={mask && c ? "•" : c}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`${label} ${i + 1}`}
          maxLength={length}
          onChange={(e) => {
            const typed = otpDigits(e.target.value.replace("•", ""), length);
            if (!typed) return;
            // a whole code typed/auto-filled into one box
            if (typed.length > 1) return set(typed, typed.length);
            set(value.slice(0, i) + typed + value.slice(i + 1), i + 1);
          }}
          onKeyDown={onKey(i)}
          onPaste={onPaste}
          onFocus={(e) => e.target.select()}
          className={cn(
            "num size-12 rounded-xl border bg-surface text-center text-[20px] font-semibold outline-none transition-[border-color,box-shadow] duration-200 sm:size-13",
            invalid ? "border-danger" : c ? "border-primary/50" : "border-line",
            "focus:border-primary focus:shadow-[var(--sf-glow)]",
          )}
        />
      ))}
    </div>
  );
}
