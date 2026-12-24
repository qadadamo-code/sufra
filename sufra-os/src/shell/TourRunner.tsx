/**
 * TourRunner — shows the person's guided tour (src/lib/ux/tour): a spotlight cut around the target, a card beside it with
 * back / next / skip, ← → to move (overlay stack, RTL-aware), Esc to leave. Offered once automatically per role (not on the
 * POS-wide screen, not when tours are switched off), and on demand from the user menu / ⌘K («جولة تعريفية»).
 * Opening a screen marks its "What's new" notes as seen (the sidebar dots).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Compass, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { TOURS } from "@/lib/ux/tour/content";
import { placeCard, resolveTarget, resumeStep, shouldAutoStart, stepsFor, toursFor, type RectLike, type Tour } from "@/lib/ux/tour/model";
import { autoToursOff, onTourStart, readProgress, writeProgress } from "@/lib/ux/tour/store";
import { markSeen, readSeen, seenOnVisit } from "@/lib/ux/tour/whatsNew";
import { Button, spring, useCommands, useOverlayKeys, useReduced } from "@/ui";
import { useNav } from "./nav";

export function TourRunner() {
  const { staff, role } = useSession();
  const who = staff?.id ?? "";
  const { items } = useNav();
  const { pathname } = useLocation();
  const navTo = useNavigate();
  const { loc, L } = useT();
  const reduced = useReduced();
  const paths = useMemo(() => items.flatMap((m) => [m.nav!.path, ...(m.nav!.activePaths ?? [])]), [items]);
  const ctx = useMemo(() => ({ role: role ?? "", paths }), [role, paths]);
  const mine = useMemo(() => toursFor(TOURS, ctx), [ctx]);
  const [tour, setTour] = useState<Tour | null>(null);
  const [i, setI] = useState(0);
  const steps = useMemo(() => (tour ? stepsFor(tour, ctx) : []), [tour, ctx]);
  const step = steps[i];

  // what's new: opening a screen marks its notes seen
  useEffect(() => {
    if (!role) return;
    markSeen(seenOnVisit(pathname, readSeen(), role));
  }, [pathname, role]);

  const begin = useCallback(
    (t: Tour | undefined, restart = false) => {
      if (!t) return;
      const n = stepsFor(t, ctx).length;
      if (!n) return;
      const at = restart ? 0 : resumeStep(t, readProgress(who), n);
      setI(at);
      setTour(t);
      writeProgress(who, t.id, "in_progress", at); // offered: never auto-started again (QA SUF-05)
    },
    [ctx, who],
  );

  // offered once, a moment after the shell settles
  useEffect(() => {
    if (!who || !role || autoToursOff() || /^\/pos(\/|$)/.test(pathname)) return;
    const t = mine.find((x) => shouldAutoStart(x, readProgress(who), role));
    if (!t) return;
    const timer = setTimeout(() => begin(t), 1400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who, role, mine.length]);

  useEffect(() => onTourStart((s) => begin(s.tourId ? TOURS.find((t) => t.id === s.tourId) : mine[0], s.restart ?? true)), [begin, mine]);

  useCommands(mine.length ? [{ id: "tour", group: "actions", title: { ar: "جولة تعريفية", en: "Guided tour" }, keywords: ["tour", "help", "جولة", "مساعدة"], icon: <Compass />, perform: () => begin(mine[0], true) }] : [], [mine.length, begin]);

  const finish = (status: "done" | "skipped") => {
    if (tour) writeProgress(who, tour.id, status, i);
    setTour(null);
  };
  const go = (d: number) => {
    const n = i + d;
    if (n < 0) return;
    if (n >= steps.length) return finish("done");
    setI(n);
    if (tour) writeProgress(who, tour.id, "in_progress", n);
  };

  // navigate for a step that asks for it
  useEffect(() => {
    if (step?.goTo && pathname !== step.goTo) navTo(step.goTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id]);

  // follow the target (it may move, scroll or appear late)
  const [rect, setRect] = useState<RectLike | null>(null);
  const [vp, setVp] = useState({ w: 1024, h: 768 });
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ w: 340, h: 180 });
  useLayoutEffect(() => {
    if (!step) return;
    let raf = 0;
    let tries = 0;
    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setVp({ w: vw, h: vh });
      const el = resolveTarget<HTMLElement>(step, document, vw, vh);
      if (el && tries === 0) el.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
      const r = el?.getBoundingClientRect();
      setRect(r ? { top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom, right: r.right } : null);
      if (cardRef.current) setCardSize({ w: cardRef.current.offsetWidth, h: cardRef.current.offsetHeight });
      // the target can appear a little later (lazy screen): look again a few times
      if (!el && tries++ < 10) raf = window.setTimeout(measure, 150) as unknown as number;
    };
    measure();
    const on = () => measure();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    return () => {
      clearTimeout(raf);
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
    };
  }, [step, reduced]);

  useOverlayKeys(!!tour, { onClose: () => finish("skipped"), onNext: () => go(1), onPrev: () => go(-1) }, cardRef);

  // while the tour is up the app behind it is inert: not clickable, not focusable, hidden from screen readers (QA SUF-05)
  const open = !!(tour && step);
  useEffect(() => {
    const root = document.getElementById("root");
    if (!open || !root) return;
    root.setAttribute("inert", "");
    return () => root.removeAttribute("inert");
  }, [open]);


  const pad = 8;
  const hole = rect ? { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  const place = placeCard(hole ? { ...hole, bottom: hole.top + hole.height, right: hole.left + hole.width } : null, cardSize, vp.w, vp.h);

  return createPortal(
    <AnimatePresence>
      {tour && step ? (
        <div className="fixed inset-0 z-[115]" role="dialog" aria-modal="true" aria-label={loc(tour.title)}>
          {/* a click on the dim (anywhere but the card / spotlight) closes the tour — the screen is never stuck behind it */}
          <button type="button" tabIndex={-1} aria-hidden className="absolute inset-0 cursor-default" onClick={() => finish("skipped")} />
          {/* the dim with a hole cut around the target */}
          <motion.div
            className="absolute rounded-2xl"
            initial={false}
            animate={hole ? { top: hole.top, left: hole.left, width: hole.width, height: hole.height, opacity: 1 } : { top: vp.h / 2, left: vp.w / 2, width: 0, height: 0, opacity: 1 }}
            transition={reduced ? { duration: 0 } : spring.soft}
            style={{ boxShadow: "0 0 0 9999px var(--sf-overlay), 0 0 0 2px var(--sf-brass), 0 0 24px 4px color-mix(in srgb, var(--sf-brass) 45%, transparent)" }}
            onClick={() => go(1)}
          />
          <motion.div
            ref={cardRef}
            key={step.id}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            transition={spring.snappy}
            style={{ top: place.top, left: place.left }}
            className="absolute w-[min(340px,calc(100vw-24px))] rounded-[22px] border border-line bg-surface p-4 shadow-sf-lg"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brass-soft text-brass-text">
                <Compass className="size-[18px]" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[11.5px] font-semibold text-faint">
                  {loc(tour.title)} · <span className="num">{i + 1}/{steps.length}</span>
                </p>
                <h3 className="mt-0.5 font-sans text-[16px] font-bold">{loc(step.title)}</h3>
              </div>
              <button type="button" aria-label={L("اقفل الجولة", "Close tour")} onClick={() => finish("skipped")} className="-me-1 -mt-1 grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-3">
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{loc(step.body)}</p>
            <div className="mt-3 flex items-center gap-2">
              <div className="flex flex-1 gap-1" aria-hidden>
                {steps.map((s, k) => (
                  <span key={s.id} className={cn2(k === i ? "w-5 bg-brass" : "w-1.5 bg-line-strong", "h-1.5 rounded-full transition-all duration-300")} />
                ))}
              </div>
              {i > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => go(-1)}>
                  {L("السابق", "Back")}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => finish("skipped")}>
                  {L("بعدين", "Later")}
                </Button>
              )}
              <Button size="sm" onClick={() => go(1)}>
                {i === steps.length - 1 ? L("خلاص", "Done") : L("التالي", "Next")}
              </Button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

const cn2 = (...c: (string | false)[]) => c.filter(Boolean).join(" ");
