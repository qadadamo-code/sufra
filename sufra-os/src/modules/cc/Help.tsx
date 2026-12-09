/**
 * الشرح جوه علامة استفهام (Saqr 2026-12-08): أي شرح بيبقى في «؟» جنب الحاجة، بيفتح لما تدوس عليه، بدل سطور
 * الشرح تحت كل عنوان.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";

export function Help({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  // the explanation floats above everything (Saqr 12-09: it hid under the dialog it was in)
  const place = () => {
    const b = ref.current?.getBoundingClientRect();
    if (!b) return;
    const w = Math.min(288, window.innerWidth * 0.8);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, b.right - w + 8));
    const up = b.bottom + 180 > window.innerHeight && b.top > 200;
    setPos({ top: up ? b.top - 6 : b.bottom + 6, left, up });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !tip.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const move = () => place();
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      document.removeEventListener("pointerdown", off);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, [open]);
  return (
    <span ref={ref} className={cn("relative inline-flex align-middle", className)}>
      <button type="button" aria-label="شرح" aria-expanded={open} onClick={(e) => (e.preventDefault(), e.stopPropagation(), setOpen((o) => !o))}
        className={cn("grid size-5 shrink-0 place-items-center rounded-full border text-[11.5px] font-bold leading-none transition-colors", open ? "border-primary bg-primary text-white" : "border-line-strong text-muted hover:border-primary hover:text-ink")}>
        ؟
      </button>
      {open && pos
        ? createPortal(
            <span ref={tip} role="tooltip" dir="rtl" onClick={(e) => e.stopPropagation()} style={{ top: pos.top, left: pos.left, transform: pos.up ? "translateY(-100%)" : undefined }}
              className="fixed z-[1000] block w-72 max-w-[80vw] rounded-xl border border-line bg-surface p-3 text-start text-[13px] font-normal leading-relaxed text-ink shadow-sf-md">
              {children}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

/** a card's title with its explanation in «؟», and an action at the end */
export function Head({ title, help, action, icon, className }: { title: ReactNode; help?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {icon ? <span className="text-primary [&_svg]:size-4.5">{icon}</span> : null}
      <h3 className="text-[15.5px] font-bold">{title}</h3>
      {help ? <Help>{help}</Help> : null}
      {action ? <span className="ms-auto">{action}</span> : null}
    </div>
  );
}

/** a field label with «؟» beside it */
export function HelpLabel({ label, help }: { label: ReactNode; help?: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5">{label}{help ? <Help>{help}</Help> : null}</span>;
}
