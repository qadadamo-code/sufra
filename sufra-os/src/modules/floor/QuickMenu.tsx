/**
 * Quick actions for a table: at the pointer on desktop (right-click / long-press), a bottom sheet on phones.
 * Big targets, one tap per action.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { Sheet, useIsMobile, useReduced } from "@/ui";

export interface QuickAction {
  key: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tone?: "primary" | "danger" | "ok" | "bill";
  disabled?: boolean;
  hint?: string;
}

export function QuickMenu({ open, at, title, subtitle, chips, actions, onClose }: { open: boolean; at: { x: number; y: number } | null; title: ReactNode; subtitle?: ReactNode; chips?: ReactNode; actions: QuickAction[]; onClose: () => void }) {
  const isMobile = useIsMobile();
  const reduced = useReduced();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !at || isMobile) return;
    const el = ref.current;
    const w = el?.offsetWidth ?? 280;
    const h = el?.offsetHeight ?? 320;
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - h - 8)) });
  }, [open, at, isMobile, actions.length]);

  useEffect(() => {
    if (!open || isMobile) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const t = window.setTimeout(() => document.addEventListener("pointerdown", down), 0);
    document.addEventListener("keydown", key);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, isMobile, onClose]);

  const list = (
    <div className="grid gap-1">
      {actions.map((a) => (
        <button
          key={a.key}
          type="button"
          disabled={a.disabled}
          onClick={() => {
            onClose();
            a.onClick();
          }}
          className={cn(
            "flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-start text-[14.5px] font-semibold transition-colors hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40",
            a.tone === "danger" && "text-danger",
          )}
        >
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-xl bg-surface-3 [&_svg]:size-[18px]",
              a.tone === "primary" && "bg-primary text-primary-ink",
              a.tone === "ok" && "bg-ok-soft text-ok",
              a.tone === "bill" && "bg-[color-mix(in_srgb,#7647c6_14%,transparent)] text-[#7647c6]",
              a.tone === "danger" && "bg-danger-soft text-danger",
            )}
          >
            {a.icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{a.label}</span>
          {a.hint ? <span className="shrink-0 text-[12px] font-medium text-faint">{a.hint}</span> : null}
        </button>
      ))}
    </div>
  );

  if (isMobile)
    return (
      <Sheet open={open} onClose={onClose} size="sm" title={title} description={subtitle}>
        <div className="space-y-3 pb-2">
          {chips}
          {list}
        </div>
      </Sheet>
    );

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && at ? (
        <motion.div
          ref={ref}
          role="menu"
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: -6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
          transition={{ type: "spring", stiffness: 520, damping: 34 }}
          style={{ left: pos?.left ?? at.x, top: pos?.top ?? at.y, transformOrigin: "top left" }}
          className="fixed z-[90] w-[18.5rem] rounded-2xl border border-line bg-surface/97 p-2 shadow-sf-lg backdrop-blur-xl"
        >
          <div className="px-2.5 pt-1.5 pb-2">
            <div className="text-[15.5px] font-bold">{title}</div>
            {subtitle ? <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div> : null}
          </div>
          {chips ? <div className="px-1.5 pb-2">{chips}</div> : null}
          {list}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
