/**
 * HoldToConfirm — press and HOLD to do something you cannot take back (void, refund, delete). After Planet CRM's
 * hold-to-confirm: a fill runs across the button while held; letting go early cancels and the fill runs back; at the end a
 * light vibration and `onConfirm` runs (an async one shows a spinner until it settles).
 * Keyboard: hold Space or Enter. Screen readers are told "press and hold". Reduced motion: the fill still shows progress.
 *
 *   <HoldToConfirm onConfirm={() => voidItem(id)} icon={<Ban/>}>إلغاء الصنف</HoldToConfirm>
 *   <HoldToConfirm tone="brass" duration={1200} onConfirm={refund}>رجّع الفلوس</HoldToConfirm>
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { buttonClass, type ButtonSize } from "./Button";
import { Spinner } from "./Spinner";

export interface HoldToConfirmProps {
  onConfirm: () => void | Promise<unknown>;
  children: ReactNode;
  /** ms to hold */
  duration?: number;
  tone?: "danger" | "brass" | "primary";
  size?: ButtonSize;
  icon?: ReactNode;
  /** shown while holding (default: the children) */
  holdingLabel?: ReactNode;
  /** shown for a moment after it fired */
  doneLabel?: ReactNode;
  disabled?: boolean;
  block?: boolean;
  className?: string;
  /** accessible hint; default "press and hold" in the page language */
  hint?: string;
}

const FILL = { danger: "bg-danger", brass: "bg-brass", primary: "bg-primary" };
const BASE = { danger: "danger-soft", brass: "secondary", primary: "soft" } as const;
const INK = { danger: "text-white", brass: "text-brass-ink", primary: "text-primary-ink" };

export function HoldToConfirm({ onConfirm, children, duration = 900, tone = "danger", size = "md", icon, holdingLabel, doneLabel, disabled, block, className, hint }: HoldToConfirmProps) {
  const [p, setP] = useState(0); // 0..1
  const [phase, setPhase] = useState<"idle" | "holding" | "busy" | "done">("idle");
  const raf = useRef(0);
  const startAt = useRef(0);
  const from = useRef(0);
  const holding = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
    cancelAnimationFrame(raf.current);
  }, []);

  const fire = useCallback(async () => {
    try {
      navigator.vibrate?.(18);
    } catch {
      /* no vibration */
    }
    setPhase("busy");
    try {
      await onConfirm();
      if (!mounted.current) return;
      setPhase("done");
      setTimeout(() => mounted.current && (setPhase("idle"), setP(0)), 900);
    } catch {
      if (!mounted.current) return;
      setPhase("idle");
      setP(0);
    }
  }, [onConfirm]);

  const tick = useCallback(() => {
    const t = Math.min(1, from.current + (performance.now() - startAt.current) / duration);
    setP(t);
    if (t >= 1) {
      holding.current = false;
      void fire();
      return;
    }
    if (holding.current) raf.current = requestAnimationFrame(tick);
  }, [duration, fire]);

  const start = () => {
    if (disabled || phase === "busy" || phase === "done" || holding.current) return;
    holding.current = true;
    setPhase("holding");
    from.current = p;
    startAt.current = performance.now();
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (!holding.current) return;
    holding.current = false;
    cancelAnimationFrame(raf.current);
    setPhase("idle");
    // run back
    const back0 = performance.now();
    const p0 = p;
    const back = () => {
      const t = Math.max(0, p0 - (performance.now() - back0) / 260);
      setP(t);
      if (t > 0 && !holding.current) raf.current = requestAnimationFrame(back);
    };
    raf.current = requestAnimationFrame(back);
  };

  const lang = typeof document !== "undefined" ? document.documentElement.lang : "ar";
  const aria = hint ?? (lang === "en" ? "press and hold to confirm" : "اضغط مطوّل للتأكيد");
  return (
    <button
      type="button"
      disabled={disabled}
      aria-describedby={undefined}
      aria-label={typeof children === "string" ? `${children} — ${aria}` : undefined}
      title={aria}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => (e.key === " " || e.key === "Enter") && stop()}
      className={cn(buttonClass(BASE[tone], size, cn(block && "w-full", "overflow-hidden touch-none select-none", className)))}
    >
      <span aria-hidden className={cn("absolute inset-y-0 start-0", FILL[tone])} style={{ width: `${(phase === "busy" || phase === "done" ? 1 : p) * 100}%` }} />
      {/* the label is drawn twice: plain, and inked over the fill — clipped to it — so it stays readable on both */}
      <span className="relative inline-flex items-center gap-2">
        {phase === "busy" ? <Spinner /> : phase === "done" ? <Check className="size-[1.1em]" /> : icon}
        {phase === "holding" && holdingLabel ? holdingLabel : phase === "done" && doneLabel ? doneLabel : children}
      </span>
      <span aria-hidden className={cn("pointer-events-none absolute inset-0 inline-flex items-center justify-center gap-2", INK[tone])} style={{ clipPath: `inset(0 ${(1 - (phase === "busy" || phase === "done" ? 1 : p)) * 100}% 0 0)`, ...(typeof document !== "undefined" && document.documentElement.dir === "rtl" ? { clipPath: `inset(0 0 0 ${(1 - (phase === "busy" || phase === "done" ? 1 : p)) * 100}%)` } : {}) }}>
        {phase === "busy" ? <Spinner /> : phase === "done" ? <Check className="size-[1.1em]" /> : icon}
        {phase === "holding" && holdingLabel ? holdingLabel : phase === "done" && doneLabel ? doneLabel : children}
      </span>
    </button>
  );
}
