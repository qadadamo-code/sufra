/** Clear & reset board for bussers: dirty tables with a timer, a checklist, and «جاهزة» that tells the host. */
import { useMemo } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CalendarClock, Check, Play, Sparkles } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb } from "@/data/hooks";
import type { BusserTask } from "@/data/floorTypes";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Button, useReduced } from "@/ui";
import { cmdDict } from "./cmdDict";
import { useCommandRows } from "./command";
import { cleanOrder, cleanState, CLEAN_STEPS, CLEAN_TARGET } from "./core/cleaning";
import { finishCleaning, startCleaning, tickStep, useLiveUndo } from "./liveOps";
import { useFloorData } from "./useFloor";

export function BusserBoard({ compact = false }: { compact?: boolean }) {
  const c = useDict(cmdDict);
  const { t } = useT();
  const db = useDb();
  const session = useSession();
  const reduced = useReduced();
  const data = useFloorData();
  const rows = useCommandRows(data.branch?.id ?? null);
  const live = useLiveUndo(useMemo(() => ({ undo: c("undo"), undone: c("undone"), failed: c("failed"), cantUndo: c("cantUndo") }), [c]));
  const me = session.staff?.id ?? null;
  const items = useMemo(() => {
    const taskOf = new Map<string, BusserTask>();
    for (const x of rows.busser) taskOf.set(x.tableId, x);
    return cleanOrder(
      [...data.view.tables.values()]
        .filter((tv) => tv.state === "dirty")
        .map((tv) => {
          const task = taskOf.get(tv.table.id) ?? null;
          const st = cleanState(task, tv.table.statusSince ? Date.parse(tv.table.statusSince) : null, data.now);
          const bookingIn = tv.next ? Math.round((Date.parse(tv.next.startsAt) - data.now) / 60000) : null;
          return { tv, task, st, waited: st.waited, bookingIn };
        }),
    );
  }, [data.view, rows.busser, data.now]);

  return (
    <section aria-label={c("clean.title")} className="grid gap-2">
      <h2 className="flex items-center gap-2 text-[17px] font-bold">
        <Sparkles className="size-5 text-[#d4700c]" /> {c("clean.title")}
        <span className="text-[14px] font-semibold text-muted">· {c("clean.sub", { n: items.length })}</span>
      </h2>
      {!items.length ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-5 text-center text-muted">{c("clean.empty")}</p>
      ) : (
        <ul className={cn("grid gap-2.5", compact ? "grid-cols-1" : "[grid-template-columns:repeat(auto-fill,minmax(270px,1fr))]")}>
          <AnimatePresence initial={false}>
            {items.map(({ tv, task, st, bookingIn }) => (
              <motion.li key={tv.table.id} layout={!reduced} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} className={cn("rounded-2xl border-2 bg-surface p-3 shadow-sf-sm", st.late ? "border-danger/60" : "border-[#d4700c]/40")}>
                <div className="flex items-center gap-2.5">
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,#d4700c_14%,transparent)] font-display text-[21px] font-bold text-[#b45f0a] dark:text-[#ffa04a]">{tv.table.label}</span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-[14px] font-bold", st.late ? "text-danger" : "text-ink")}>{st.working != null ? c("clean.working", { n: st.working }) : c("clean.waited", { n: st.waited })}</span>
                    {bookingIn != null && bookingIn < 120 ? (
                      <span className="mt-0.5 inline-flex items-center gap-1 text-[12px] font-semibold text-danger">
                        <CalendarClock className="size-3.5" /> {c("clean.bookingIn", { n: Math.max(0, bookingIn) })}
                      </span>
                    ) : (
                      <span className="block text-[12px] text-muted">{t("common.guests", { n: tv.capacity })}</span>
                    )}
                  </span>
                  {!task || task.status === "open" ? (
                    <Button size="lg" variant="secondary" icon={<Play />} onClick={() => void live.run(c("clean.start"), async () => void (await startCleaning(db, tv.table, task, me)), { quiet: true })}>
                      {c("clean.start")}
                    </Button>
                  ) : null}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div className={cn("h-full rounded-full transition-[width] duration-700", st.late ? "bg-danger" : "bg-[#d4700c]")} style={{ width: `${Math.min(100, (st.waited / CLEAN_TARGET) * 100)}%` }} />
                </div>
                {task && task.status === "doing" ? (
                  <ul className="mt-2.5 grid grid-cols-2 gap-1.5">
                    {CLEAN_STEPS.map((s) => {
                      const on = !!task.checklist[s];
                      return (
                        <li key={s}>
                          <button type="button" onClick={() => void tickStep(db, task, s, !on)} aria-pressed={on} className={cn("flex min-h-11 w-full items-center gap-2 rounded-xl border px-2.5 text-start text-[13px] font-semibold transition-colors", on ? "border-ok/50 bg-ok-soft text-ok" : "border-line hover:bg-surface-2")}>
                            <span className={cn("grid size-5 shrink-0 place-items-center rounded-md border", on ? "border-ok bg-ok text-white" : "border-line-strong")}>{on ? <Check className="size-3.5" /> : null}</span>
                            {c(`step.${s}`)}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                <Button className="mt-2.5" block size="lg" variant={st.complete || !task ? "primary" : "soft"} icon={<Sparkles />} onClick={() => void live.run(c("done.clean", { t: tv.table.label }), () => finishCleaning(db, tv.table, task, me))}>
                  {c("clean.ready")}
                </Button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
