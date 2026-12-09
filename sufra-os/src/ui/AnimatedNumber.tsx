/**
 * AnimatedNumber — digits that change slide and un-blur, the rest stay still (iOS `.numericText()`; Planet CRM's
 * animated-blur-number). 1,199 → 1,200 moves only "200"... and only the slots that changed.
 *
 *   <AnimatedNumber text={formatMoney(total, fmt)} />        // an already formatted string keeps its format exactly
 *   <AnimatedNumber value={42} />                            // or a number with Intl
 *
 * Always LTR-isolated so digits read correctly inside Arabic. Screen readers get the plain text once.
 * Reduced motion: the new value just appears.
 */
import { memo, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { useReduced } from "./motion";

const ZWSP = "​";

const Slot = memo(function Slot({ ch, dir, dur, blur, animate }: { ch: string; dir: number; dur: number; blur: number; animate: boolean }) {
  const prev = useRef(ch);
  const [s, setS] = useState<{ cur: string; out: string | null; gen: number }>({ cur: ch, out: null, gen: 0 });
  useEffect(() => {
    if (ch === prev.current) return;
    const out = prev.current;
    prev.current = ch;
    setS((x) => ({ cur: ch, out: animate ? out : null, gen: x.gen + 1 }));
  }, [ch, animate]);
  const style = { "--dur": `${dur}ms`, "--b": `${blur}px`, "--d": dir } as CSSProperties;
  return (
    <span className="sf-num-slot" style={style} aria-hidden>
      <span key={`i${s.gen}`} className={cn("sf-num-layer", animate && s.gen > 0 && "sf-num-in")} onAnimationEnd={() => setS((x) => (x.out === null ? x : { ...x, out: null }))}>
        {s.cur || ZWSP}
      </span>
      {s.out !== null ? (
        <span key={`o${s.gen}`} className="sf-num-layer sf-num-out">
          {s.out || ZWSP}
        </span>
      ) : null}
    </span>
  );
});

export interface AnimatedNumberProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  value?: number;
  /** a ready formatted text ("21,606 ج.م", "$1,200", "3 من 12") — animated character by character */
  text?: string;
  format?: Intl.NumberFormatOptions;
  locale?: string;
  /** ms per slot */
  duration?: number;
  /** px of blur on the moving digits */
  blur?: number;
}

export function AnimatedNumber({ value, text, format, locale = "en-US", duration = 420, blur = 6, className, ...rest }: AnimatedNumberProps) {
  const reduced = useReduced();
  const formatted =
    text ??
    (value === undefined
      ? ""
      : (() => {
          try {
            return new Intl.NumberFormat(locale, format).format(value);
          } catch {
            return String(value);
          }
        })());
  // direction from the numeric value: up rolls up, down rolls down
  const num = value ?? (Number(String(formatted).replace(/[^\d.-]/g, "")) || 0);
  const last = useRef(num);
  const dir = useRef(1);
  if (last.current !== num) {
    dir.current = num < last.current ? -1 : 1;
    last.current = num;
  }
  const chars = Array.from(formatted);
  const len = chars.length;
  return (
    <span {...rest} className={cn("sf-num", className)}>
      <span className="sf-sr">{formatted}</span>
      {/* keyed from the END so a value that grows a digit keeps its units in place */}
      {chars.map((ch, i) => (
        <Slot key={len - 1 - i} ch={ch} dir={dir.current} dur={duration} blur={blur} animate={!reduced} />
      ))}
    </span>
  );
}

/** Animates only the first number inside a text, the words around it stay plain (e.g. "١٤ فاتورة مدفوعة"). */
export function AnimatedValue({ text, className }: { text: string; className?: string }) {
  const m = text.match(/^([\s\S]*?)(-?[\d٠-٩][\d٠-٩.,٬٫]*)([\s\S]*)$/);
  if (!m) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      {m[1]}
      <AnimatedNumber text={m[2]} />
      {m[3]}
    </span>
  );
}
