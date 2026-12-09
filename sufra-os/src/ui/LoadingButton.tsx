/**
 * LoadingButton — follows the REAL promise of its click (after Planet CRM's loading-button): spinner while it runs, a check
 * for a moment when it resolves, a shake when it rejects. No fake timers, no double submits (clicks while busy are ignored).
 *
 *   <LoadingButton onClick={() => save()}>احفظ</LoadingButton>
 */
import { forwardRef, useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button, type ButtonProps } from "./Button";
import { useReduced } from "./motion";

export interface LoadingButtonProps extends Omit<ButtonProps, "onClick" | "loading"> {
  onClick?: (e: MouseEvent<HTMLButtonElement>) => unknown;
  /** label while running (default: the children) */
  pendingLabel?: React.ReactNode;
  /** ms the check/cross stays */
  feedbackMs?: number;
  /** a loading state driven from outside, too */
  loading?: boolean;
}

export const LoadingButton = forwardRef<HTMLButtonElement, LoadingButtonProps>(function LoadingButton({ onClick, children, pendingLabel, feedbackMs = 1100, loading, icon, className, ...rest }, ref) {
  const [state, setState] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const reduced = useReduced();
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const busy = state === "busy" || !!loading;
  const click = async (e: MouseEvent<HTMLButtonElement>) => {
    if (busy || !onClick) return;
    const r = onClick(e);
    if (!r || typeof (r as Promise<unknown>).then !== "function") return;
    setState("busy");
    try {
      await r;
      if (!alive.current) return;
      setState("ok");
    } catch {
      if (!alive.current) return;
      setState("err");
    }
    setTimeout(() => alive.current && setState("idle"), feedbackMs);
  };
  return (
    <Button
      ref={ref}
      {...rest}
      loading={busy}
      aria-live="polite"
      icon={state === "ok" ? <Check className="size-[1.1em] sf-pop" aria-hidden /> : state === "err" ? <X className="size-[1.1em]" aria-hidden /> : icon}
      className={cn(state === "err" && !reduced && "sf-shake", className)}
      onClick={click}
    >
      {busy && pendingLabel ? pendingLabel : children}
    </Button>
  );
});
