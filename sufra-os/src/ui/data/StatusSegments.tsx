/**
 * StatusSegments — "All / Late / Due soon / Paid…" with their counts (after Planet CRM's StatusSegments), or any small exclusive
 * choice. A sliding thumb (shared layout), a tone dot per option, horizontal scroll on a phone.
 */
import { useId, type ReactNode } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { spring, useReduced } from "../motion";
import { TONE_DOT, type Tone } from "./tones";

export interface StatusOption<K extends string = string> {
  key: K;
  label: ReactNode;
  count?: number;
  tone?: Tone;
  title?: string;
}

export function StatusSegments<K extends string = string>({ options, value, onChange, size = "md", className, fullWidth, label }: {
  options: StatusOption<K>[];
  value: K;
  onChange: (key: K) => void;
  size?: "sm" | "md";
  className?: string;
  fullWidth?: boolean;
  label?: string;
}) {
  const id = useId();
  const reduced = useReduced();
  return (
    <div role="tablist" aria-label={label} className={cn("flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[14px] border border-line bg-surface-2 p-1 no-scrollbar", fullWidth ? "w-full" : "w-fit", className)}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={active}
            title={o.title}
            onClick={() => onChange(o.key)}
            className={cn("relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] font-semibold transition-colors", fullWidth && "flex-1", size === "sm" ? "h-8 px-2.5 text-[12.5px]" : "h-9 px-3 text-[13.5px]", active ? "text-ink" : "text-muted hover:text-ink")}
          >
            {active ? <motion.span layoutId={`ss-${id}`} className="absolute inset-0 rounded-[10px] bg-surface shadow-sf-sm ring-1 ring-line" transition={reduced ? { duration: 0 } : spring.layout} /> : null}
            <span className="relative inline-flex items-center gap-1.5">
              {o.tone && o.tone !== "neutral" ? <span className={cn("size-1.5 rounded-full", TONE_DOT[o.tone])} aria-hidden /> : null}
              {o.label}
              {o.count !== undefined ? <span className={cn("num rounded-md px-1.5 text-[11px] leading-4", active ? "bg-surface-3 text-ink-2" : "bg-surface/70 text-muted")}>{o.count}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
