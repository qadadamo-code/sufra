/**
 * Toasts (after Planet CRM's motion-toaster + popup-motion, in Sufra tokens).
 *
 *   const { toast, dismiss, update, promise } = useToast();
 *   toast({ title: "اتحفظ", tone: "success" });
 *   toast({ title: "اتمسح الصنف", undo: { onUndo: restore } });                 // countdown bar + «تراجع»
 *   toast({ title: "ترابيزة ٤ جاهزة", group: "ready", importance: "high" });     // same group merges: «×3»
 *   await promise(save(), { loading: "بيحفظ…", success: "اتحفظ", error: (e) => String(e) });
 *
 *  • Entrance: a pop with the blur clearing; each tone has its own icon touch — success draws its check with a small burst,
 *    error shakes, warning wiggles.
 *  • Stacking: the newest in front, older ones peek behind it; hover (or focus) fans them out and pauses every timer.
 *  • Calm (src/lib/ux/notifCalm + notifDigest): `importance` high/normal/low (guessed from tone and words when absent) sets how
 *    long it stays; the same `group` (or the same text) inside the window merges into one toast with a count instead of
 *    piling up.
 *  • Swipe sideways to dismiss. Reduced motion: fades only.
 * The old API (`toast(t) → id`, `dismiss(id)`, ToastInput fields) is unchanged.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, type PanInfo } from "motion/react";
import { AlertTriangle, Info, Loader2, X, XCircle } from "lucide-react";
import { cn } from "@/lib/cn";
import { calmDuration, notifLevel, type NotifLevel } from "@/lib/ux/notifCalm";
import { DIGEST_WINDOW_MS, DUP_MS } from "@/lib/ux/notifDigest";
import { spring, useReduced } from "./motion";

export type ToastTone = "default" | "success" | "error" | "warn" | "info" | "loading";
export interface ToastInput {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
  /** an undo: shows a countdown bar and an «تراجع/Undo» button; the toast stays `duration` (default 6s) */
  undo?: { onUndo: () => void; label?: string };
  /** ms; 0 = sticky */
  duration?: number;
  /** high = must be seen (stays longer, announced assertively) · low = information only (short, quiet). Guessed when absent. */
  importance?: NotifLevel;
  /** toasts with the same group within 30s merge into one with a count; default: the title when it is text */
  group?: string;
  /** a custom icon (replaces the tone icon) */
  icon?: ReactNode;
}
interface ToastItem extends ToastInput {
  id: number;
  count: number;
  level: NotifLevel;
  at: number;
  /** bumps on merge/update to replay the icon touch */
  gen: number;
  total: number;
}

export interface ToastApi {
  toast: (t: ToastInput) => number;
  dismiss: (id: number) => void;
  /** change a shown toast (e.g. loading → success) */
  update: (id: number, patch: Partial<ToastInput>) => void;
  /** a loading toast that follows the promise */
  promise: <T>(p: Promise<T>, msgs: { loading: ReactNode; success: ReactNode | ((v: T) => ReactNode); error?: ReactNode | ((e: unknown) => ReactNode) }) => Promise<T>;
}

const Ctx = createContext<ToastApi | null>(null);
const MAX = 4;
const LANG_UNDO = () => (typeof document !== "undefined" && document.documentElement.lang === "en" ? "Undo" : "تراجع");

/* ── the icon touch per tone ── */
function ToneIcon({ tone, gen, reduced }: { tone: ToastTone; gen: number; reduced: boolean }) {
  if (tone === "loading") return <Loader2 className="size-5 animate-spin text-primary" aria-hidden />;
  if (tone === "success")
    return (
      <span key={gen} className="relative grid size-5 place-items-center text-ok">
        <svg viewBox="0 0 24 24" className={cn("size-5", !reduced && "sf-draw")} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="9.5" strokeOpacity="0.35" />
          <polyline points="7.5 12.5 10.7 15.5 16.5 9" style={{ "--len": 16 } as CSSProperties} />
        </svg>
        {!reduced ? (
          <span aria-hidden style={{ "--c": "var(--sf-ok)" } as CSSProperties}>
            <span className="sf-burst-ring" />
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className="sf-spark" style={{ "--a": `${i * (360 / 7)}deg`, "--i": i } as CSSProperties} />
            ))}
          </span>
        ) : null}
      </span>
    );
  if (tone === "error") return <XCircle key={gen} className={cn("size-5 text-danger", !reduced && "sf-shake")} aria-hidden />;
  if (tone === "warn") return <AlertTriangle key={gen} className={cn("size-5 text-warn", !reduced && "sf-wiggle")} aria-hidden />;
  return <Info key={gen} className={cn("size-5 text-info", !reduced && "sf-pop")} aria-hidden />;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const seq = useRef(0);
  const timers = useRef(new Map<number, { t: ReturnType<typeof setTimeout> | null; left: number; since: number }>());
  const paused = useRef(false);
  const reduced = useReduced();

  const dismiss = useCallback((id: number) => {
    const tm = timers.current.get(id);
    if (tm?.t) clearTimeout(tm.t);
    timers.current.delete(id);
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);

  const arm = useCallback(
    (id: number, ms: number) => {
      const old = timers.current.get(id);
      if (old?.t) clearTimeout(old.t);
      if (ms <= 0) return void timers.current.delete(id);
      const entry = { t: null as ReturnType<typeof setTimeout> | null, left: ms, since: Date.now() };
      if (!paused.current) entry.t = setTimeout(() => dismiss(id), ms);
      timers.current.set(id, entry);
    },
    [dismiss],
  );

  const pause = useCallback(() => {
    if (paused.current) return;
    paused.current = true;
    const now = Date.now();
    timers.current.forEach((e) => {
      if (e.t) clearTimeout(e.t);
      e.t = null;
      e.left = Math.max(400, e.left - (now - e.since));
    });
  }, []);
  const resume = useCallback(() => {
    if (!paused.current) return;
    paused.current = false;
    timers.current.forEach((e, id) => {
      e.since = Date.now();
      e.t = setTimeout(() => dismiss(id), e.left);
    });
  }, [dismiss]);

  const durationOf = (t: ToastInput, level: NotifLevel) => t.duration ?? (t.undo ? 6000 : t.tone === "loading" ? 0 : calmDuration(level, t.tone, !!t.action));

  const toast = useCallback(
    (t: ToastInput) => {
      const now = Date.now();
      const level = t.importance ?? notifLevel({ tone: t.tone, title: t.title, body: t.description });
      const group = t.group ?? (typeof t.title === "string" && !t.undo && t.tone !== "loading" ? `t:${t.title}` : undefined);
      // calm: merge into a live toast of the same group
      const live = group ? [...itemsRef.current].reverse().find((x) => x.group === group && now - x.at <= DIGEST_WINDOW_MS) : undefined;
      if (live) {
        const dup = now - live.at <= DUP_MS && t.description === live.description;
        const next: ToastItem = { ...live, ...t, group, id: live.id, count: dup ? live.count : live.count + 1, level: level === "high" || live.level === "high" ? "high" : level, at: now, gen: live.gen + 1, total: durationOf(t, level) };
        setItems((xs) => [...xs.filter((x) => x.id !== live.id), next]);
        arm(live.id, next.total);
        return live.id;
      }
      const id = ++seq.current;
      const total = durationOf(t, level);
      setItems((xs) => {
        const next = [...xs, { ...t, group, id, count: 1, level, at: now, gen: 0, total }];
        // too many: drop the oldest that is not high importance
        while (next.length > MAX) {
          const i = next.findIndex((x) => x.level !== "high");
          const gone = next.splice(i >= 0 ? i : 0, 1)[0];
          const tm = timers.current.get(gone.id);
          if (tm?.t) clearTimeout(tm.t);
          timers.current.delete(gone.id);
        }
        return next;
      });
      arm(id, total);
      return id;
    },
    [arm],
  );

  const update = useCallback(
    (id: number, patch: Partial<ToastInput>) => {
      const cur = itemsRef.current.find((x) => x.id === id);
      if (!cur) return;
      const merged = { ...cur, ...patch } as ToastItem;
      merged.level = patch.importance ?? notifLevel({ tone: merged.tone, title: merged.title, body: merged.description });
      merged.total = durationOf(merged, merged.level);
      merged.gen = cur.gen + 1;
      merged.at = Date.now();
      setItems((xs) => xs.map((x) => (x.id === id ? merged : x)));
      arm(id, merged.total);
    },
    [arm],
  );

  const promise = useCallback<ToastApi["promise"]>(
    async (p, msgs) => {
      const id = toast({ title: msgs.loading, tone: "loading", group: `p:${seq.current + 1}` });
      try {
        const v = await p;
        update(id, { title: typeof msgs.success === "function" ? (msgs.success as (v: unknown) => ReactNode)(v) : msgs.success, tone: "success" });
        return v;
      } catch (e) {
        update(id, { title: msgs.error ? (typeof msgs.error === "function" ? (msgs.error as (e: unknown) => ReactNode)(e) : msgs.error) : String((e as Error)?.message ?? e), tone: "error" });
        throw e;
      }
    },
    [toast, update],
  );

  useEffect(() => () => timers.current.forEach((e) => e.t && clearTimeout(e.t)), []);

  const value = useMemo(() => ({ toast, dismiss, update, promise }), [toast, dismiss, update, promise]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {typeof document !== "undefined" ? createPortal(<Toaster items={items} dismiss={dismiss} pause={pause} resume={resume} reduced={reduced} />, document.body) : null}
    </Ctx.Provider>
  );
}

function Toaster({ items, dismiss, pause, resume, reduced }: { items: ToastItem[]; dismiss: (id: number) => void; pause: () => void; resume: () => void; reduced: boolean }) {
  const [open, setOpen] = useState(false);
  const frontRef = useRef<HTMLLIElement>(null);
  const [frontH, setFrontH] = useState(64);
  const front = items[items.length - 1];
  useLayoutEffect(() => {
    const el = frontRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setFrontH(el.offsetHeight));
    ro.observe(el);
    setFrontH(el.offsetHeight);
    return () => ro.disconnect();
  }, [front?.id]);
  useEffect(() => {
    if (!items.length) {
      setOpen(false);
      resume();
    }
  }, [items.length, resume]);
  const expanded = open || reduced;
  const enter = () => {
    setOpen(true);
    pause();
  };
  const leave = () => {
    setOpen(false);
    resume();
  };
  const GAP = 8;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex justify-center p-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:justify-end md:pb-6 md:pe-6" aria-live="polite" aria-relevant="additions">
      <ol
        className="pointer-events-auto relative w-full max-w-sm"
        style={{ height: expanded ? undefined : items.length ? frontH + Math.min(items.length - 1, 2) * 10 : 0 }}
        onMouseEnter={enter}
        onMouseLeave={leave}
        onFocus={enter}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && leave()}
      >
        <AnimatePresence initial={false}>
          {items.map((t, idx) => {
            const fromFront = items.length - 1 - idx;
            const isFront = fromFront === 0;
            const stackStyle = expanded ? {} : { position: "absolute" as const, insetInline: 0, bottom: 0, height: isFront ? undefined : frontH, overflow: isFront ? undefined : ("hidden" as const) };
            return (
              <motion.li
                key={t.id}
                ref={isFront ? frontRef : undefined}
                layout={reduced ? false : "position"}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 28, scale: 0.9, filter: "blur(6px)" }}
                animate={
                  expanded
                    ? { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", marginTop: idx ? GAP : 0 }
                    : { opacity: fromFront > 2 ? 0 : 1 - fromFront * 0.12, y: -fromFront * 10, scale: 1 - fromFront * 0.05, filter: "blur(0px)", marginTop: 0 }
                }
                exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 6, transition: { duration: 0.16 } }}
                transition={spring.snappy}
                style={{ ...stackStyle, zIndex: 10 - fromFront, transformOrigin: "50% 100%" }}
                drag={reduced ? false : "x"}
                dragSnapToOrigin
                dragElastic={0.5}
                onDragEnd={(_: unknown, info: PanInfo) => (Math.abs(info.offset.x) > 90 || Math.abs(info.velocity.x) > 600) && dismiss(t.id)}
                role={t.level === "high" || t.tone === "error" ? "alert" : "status"}
                aria-atomic="true"
                className={cn(
                  "relative flex w-full items-start gap-3 overflow-hidden rounded-2xl border bg-surface/95 p-3.5 shadow-sf-lg backdrop-blur-xl",
                  t.level === "high" ? "border-line-strong" : "border-line",
                  t.level === "low" && "py-2.5",
                  !isFront && !expanded && "pointer-events-none",
                )}
              >
                <span className="relative mt-0.5 shrink-0">{t.icon ?? <ToneIcon tone={t.tone ?? "default"} gen={t.gen} reduced={reduced} />}</span>
                <div className="min-w-0 flex-1">
                  <p className={cn("font-semibold leading-snug", t.level === "low" ? "text-[13.5px]" : "text-[14.5px]")}>
                    {t.title}
                    {t.count > 1 ? (
                      <motion.span key={t.count} initial={reduced ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="num ms-2 inline-grid min-w-6 place-items-center rounded-full bg-brass-soft px-1.5 align-middle text-[11.5px] font-bold text-brass-text">
                        ×{t.count}
                      </motion.span>
                    ) : null}
                  </p>
                  {t.description ? <div className="mt-0.5 text-[13px] text-muted">{t.description}</div> : null}
                </div>
                {t.undo ? (
                  <button
                    type="button"
                    className="sf-press shrink-0 rounded-lg bg-primary-soft px-2.5 py-1 text-[13.5px] font-bold text-primary"
                    onClick={() => {
                      t.undo!.onUndo();
                      dismiss(t.id);
                    }}
                  >
                    {t.undo.label ?? LANG_UNDO()}
                  </button>
                ) : null}
                {t.action ? (
                  <button
                    type="button"
                    className="sf-press shrink-0 rounded-lg px-2 py-1 text-[13.5px] font-bold text-primary hover:bg-primary-soft"
                    onClick={() => {
                      t.action!.onClick();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                ) : null}
                <button type="button" aria-label="×" className="-me-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-3" onClick={() => dismiss(t.id)}>
                  <X className="size-4" />
                </button>
                {t.undo && t.total > 0 && !reduced ? (
                  <span
                    key={`${t.id}-${t.gen}`}
                    className="absolute inset-x-0 bottom-0 h-[3px] origin-[100%_50%] bg-primary/70 rtl:origin-[0%_50%]"
                    style={{ animation: `sf-countdown ${t.total}ms linear forwards`, animationPlayState: expanded ? "paused" : "running" }}
                    aria-hidden
                  />
                ) : null}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}

export function useToast(): ToastApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
}
