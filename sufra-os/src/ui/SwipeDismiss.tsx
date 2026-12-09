/**
 * SwipeDismiss — swipe a row/card sideways to act on it (after Planet CRM's swipe-dismiss).
 * Past the threshold it flies off and calls `onDismiss`; short of it, it springs back. A label/icon is revealed underneath.
 * Keyboard: Delete/Backspace on the focused item does the same. Reduced motion: no drag, use the keyboard or a button.
 *
 *   <SwipeDismiss onDismiss={() => remove(id)} label="امسح" icon={<Trash2/>}>…row…</SwipeDismiss>
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useTransform, type PanInfo } from "motion/react";
import { cn } from "@/lib/cn";
import { useReduced } from "./motion";

export function SwipeDismiss({ children, onDismiss, label, icon, tone = "danger", threshold = 0.35, direction = "both", disabled, className }: {
  children: ReactNode;
  onDismiss: () => void;
  label?: ReactNode;
  icon?: ReactNode;
  tone?: "danger" | "ok" | "warn" | "primary";
  /** fraction of the width */
  threshold?: number;
  direction?: "both" | "start" | "end";
  disabled?: boolean;
  className?: string;
}) {
  const reduced = useReduced();
  const x = useMotionValue(0);
  const [w, setW] = useState(1);
  const [gone, setGone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setW(el.offsetWidth || 1);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.offsetWidth || 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const reveal = useTransform(x, (v) => Math.min(1, Math.abs(v) / Math.max(1, w * threshold)));
  const bg = { danger: "bg-danger text-white", ok: "bg-ok text-white", warn: "bg-warn text-white", primary: "bg-primary text-primary-ink" }[tone];
  const dismiss = (sign: number) => {
    setGone(true);
    void animate(x, sign * w * 1.1, { duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }).then(onDismiss);
  };
  const end = (_: unknown, info: PanInfo) => {
    const off = info.offset.x;
    const fast = Math.abs(info.velocity.x) > 700;
    if (Math.abs(off) > w * threshold || (fast && Math.abs(off) > 30)) dismiss(Math.sign(off) || 1);
    else void animate(x, 0, { type: "spring", stiffness: 520, damping: 38 });
  };
  const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  // "start" = toward the reading start (right in Arabic)
  const constraints = direction === "both" ? undefined : direction === "start" ? (rtl ? { left: 0 } : { right: 0 }) : rtl ? { right: 0 } : { left: 0 };
  return (
    <div className={cn("relative overflow-hidden rounded-[inherit]", className)} ref={box}>
      <motion.div aria-hidden style={{ opacity: reveal }} className={cn("absolute inset-0 flex items-center justify-between gap-2 px-5 text-[14px] font-bold [&_svg]:size-5", bg)}>
        <span className="inline-flex items-center gap-2">{icon}{label}</span>
        <span className="inline-flex items-center gap-2">{label}{icon}</span>
      </motion.div>
      <motion.div
        style={{ x }}
        drag={disabled || reduced || gone ? false : "x"}
        dragConstraints={constraints ?? { left: 0, right: 0 }}
        dragElastic={0.9}
        onDragEnd={end}
        tabIndex={disabled ? undefined : 0}
        onKeyDown={(e) => !disabled && (e.key === "Delete" || e.key === "Backspace") && e.target === e.currentTarget && dismiss(rtl ? -1 : 1)}
        className="relative touch-pan-y bg-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {children}
      </motion.div>
    </div>
  );
}
