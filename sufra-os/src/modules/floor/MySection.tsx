/** «قسمي»: the waiter's own tables as big touch cards — state, timer, free-in, course progress, calls, flags. */
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BellRing, ChefHat, Crown, Flame, ShieldAlert, Timer, Users } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { useReduced } from "@/ui";
import { cmdDict } from "./cmdDict";
import { useCommand } from "./command";
import { STATE_ICON } from "./FloorCanvas";
import { useLiveUndo } from "./liveOps";
import { TableSheet } from "./TableSheet";
import { floorDict } from "./dict";
import { useFloorData, useFormatters } from "./useFloor";
import "./floor.css";

export function MySection({ title }: { title?: string }) {
  const c = useDict(cmdDict);
  const f = useDict(floorDict);
  const { loc } = useT();
  const session = useSession();
  const reduced = useReduced();
  const data = useFloorData();
  const cmd = useCommand(data);
  const { fmtMoney, fmtElapsed, fmtTime } = useFormatters();
  const live = useLiveUndo(useMemo(() => ({ undo: c("undo"), undone: c("undone"), failed: c("failed"), cantUndo: c("cantUndo") }), [c]));
  const [open, setOpen] = useState<string | null>(null);
  const me = session.staff?.id ?? null;
  const mine = useMemo(
    () =>
      [...data.view.tables.values()]
        .filter((tv) => cmd.intel.get(tv.table.id)?.assignedWaiterId === me || (tv.waiter?.id === me && tv.check))
        .filter((tv) => !tv.check || tv.check.tableIds[0] === tv.table.id)
        .sort((a, b) => (cmd.intel.get(b.table.id)?.attention.length ?? 0) - (cmd.intel.get(a.table.id)?.attention.length ?? 0) || a.table.label.localeCompare(b.table.label, "ar", { numeric: true })),
    [data.view, cmd.intel, me],
  );
  const section = cmd.rows.sections.find((s) => s.tableIds.some((id) => cmd.intel.get(id)?.assignedWaiterId === me));
  const tv = open ? data.view.tables.get(open) ?? null : null;
  if (!me || !mine.length) return null;
  const covers = mine.reduce((s, x) => s + (x.check?.guests ?? 0), 0);
  return (
    <section aria-label={c("filter.mine")} className="fl-root grid gap-2">
      <h2 className="flex flex-wrap items-center gap-2 text-[17px] font-bold">
        <span className="size-3 rounded-full" style={{ background: section?.color ?? "var(--sf-primary)" }} />
        {title ?? c("filter.mine")}
        {section ? <span className="text-[14px] font-semibold text-muted">· {loc(section.name)}</span> : null}
        <span className="ms-auto inline-flex items-center gap-1 text-[13px] font-semibold text-muted">
          <Users className="size-4" /> {c("load.covers", { n: covers })}
        </span>
      </h2>
      <ul className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(168px,1fr))]">
        <AnimatePresence initial={false}>
          {mine.map((x) => {
            const intel = cmd.intel.get(x.table.id);
            const Icon = STATE_ICON[x.state];
            const p = intel?.progress;
            return (
              <motion.li key={x.table.id} layout={!reduced} initial={reduced ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                <button type="button" onClick={() => setOpen(x.table.id)} className={cn("relative flex h-full min-h-[132px] w-full flex-col gap-1.5 overflow-hidden rounded-2xl border-2 bg-surface p-3 text-start shadow-sf-sm transition-transform active:scale-[0.98]", `fl-st-${x.state}`)} style={{ borderColor: "var(--c)" }}>
                  <span className="flex items-center gap-2">
                    <span className="fl-soft fl-text grid size-10 place-items-center rounded-xl font-display text-[19px] font-bold" style={{ background: "var(--f)", color: "var(--c)" }}>
                      {x.table.label}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 text-[12.5px] font-bold" style={{ color: "var(--c)" }}>
                        <Icon className="size-3.5" /> {f(`state.${x.state}`)}
                      </span>
                      <span className="num block text-[12px] text-muted">{x.check ? `${x.check.guests}/${x.capacity}` : `${x.capacity}`}</span>
                    </span>
                    {intel?.calls ? (
                      <span className="grid size-8 animate-pulse place-items-center rounded-full bg-danger text-white">
                        <BellRing className="size-4" />
                      </span>
                    ) : null}
                  </span>
                  {x.check ? (
                    <span className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="num font-semibold" dir="ltr">{x.elapsed != null ? fmtElapsed(x.elapsed) : ""}</span>
                      <span className="num font-bold">{fmtMoney(x.check.total)}</span>
                    </span>
                  ) : x.next ? (
                    <span className="text-[12.5px] font-semibold text-muted">
                      {x.next.name} · {fmtTime(x.next.startsAt)}
                    </span>
                  ) : null}
                  {p && p.total ? (
                    <span className="flex h-1.5 overflow-hidden rounded-full bg-surface-3">
                      <span className="bg-primary" style={{ width: `${(p.served / p.total) * 100}%` }} />
                      <span className="bg-ok" style={{ width: `${(p.ready / p.total) * 100}%` }} />
                      <span className="bg-warn/80" style={{ width: `${(p.cooking / p.total) * 100}%` }} />
                    </span>
                  ) : null}
                  <span className="mt-auto flex flex-wrap items-center gap-1">
                    {intel?.freeAt != null && x.check ? (
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-bold", intel.freeIn <= 15 ? "bg-ok-soft text-ok" : "bg-info-soft text-info")}>
                        <Timer className="size-3" /> ~{intel.freeIn}′
                      </span>
                    ) : null}
                    {p?.ready ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[11.5px] font-bold text-ok">
                        <ChefHat className="size-3" /> {p.ready}
                      </span>
                    ) : null}
                    {p?.nextCourse != null ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-bold text-warn">
                        <Flame className="size-3" /> {p.nextCourse}
                      </span>
                    ) : null}
                    {intel?.vip ? <Crown className="size-4 text-brass" /> : null}
                    {intel?.allergies ? <ShieldAlert className="size-4 text-danger" /> : null}
                  </span>
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      <TableSheet
        tv={tv}
        zoneName={tv ? loc(data.zones.find((z) => z.id === tv.table.zoneId)?.name ?? { ar: "", en: "" }) : ""}
        labels={new Map(data.allTables.map((x) => [x.id, x.label]))}
        waiters={cmd.waiters}
        onClose={() => setOpen(null)}
        onPick={() => setOpen(null)}
        fmtElapsed={fmtElapsed}
        fmtTime={fmtTime}
        intel={open ? cmd.intel.get(open) : undefined}
        hallCalls={open ? cmd.rows.hallCalls.filter((h) => h.tableId === open && (h.status === "open" || h.status === "ack")) : []}
        run={live.run}
      />
    </section>
  );
}

