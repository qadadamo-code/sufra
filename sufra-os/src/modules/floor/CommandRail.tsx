/** The live floor's side rail: what needs attention, each waiter's load, and the next 3 hours. */
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlarmClock, BellRing, CalendarX2, ChefHat, Hourglass, ReceiptText, ShieldAlert, Sparkles, TriangleAlert, TrendingUp, Users } from "lucide-react";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Avatar, Segmented, useReduced } from "@/ui";
import { cmdDict } from "./cmdDict";
import type { Attention, Command } from "./command";
import type { FloorView } from "./model";
import { spread } from "./core/sections";

const ATT_ICON: Record<Attention, typeof BellRing> = { call: BellRing, bill: ReceiptText, long: Hourglass, dirty: Sparkles, late: CalendarX2, atRisk: TriangleAlert, ready: ChefHat, allergy: ShieldAlert };
const ATT_ORDER: Attention[] = ["call", "ready", "bill", "late", "atRisk", "long", "dirty", "allergy"];
const ATT_TONE: Record<Attention, string> = {
  call: "bg-danger-soft text-danger",
  ready: "bg-ok-soft text-ok",
  bill: "bg-[color-mix(in_srgb,#7647c6_14%,transparent)] text-[#7647c6] dark:text-[#b99bff]",
  late: "bg-danger-soft text-danger",
  atRisk: "bg-warn-soft text-warn",
  long: "bg-warn-soft text-warn",
  dirty: "bg-[color-mix(in_srgb,#d4700c_14%,transparent)] text-[#b45f0a] dark:text-[#ffa04a]",
  allergy: "bg-danger-soft text-danger",
};

type Tab = "attention" | "waiters" | "forecast";

export function CommandRail({ view, cmd, onOpen, fmtMoney, fmtElapsed, className, compact }: { view: FloorView; cmd: Command; onOpen: (tableId: string) => void; fmtMoney: (u: number) => string; fmtElapsed: (m: number) => string; className?: string; compact?: boolean }) {
  const c = useDict(cmdDict);
  const [tab, setTab] = useState<Tab>("attention");
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="border-b border-line p-2">
        <Segmented
          block
          size="sm"
          label={c("att.title")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "attention", label: `${c("rail.attention")}${cmd.attentionCount ? ` · ${cmd.attentionCount}` : ""}` },
            { value: "waiters", label: c("rail.waiters") },
            { value: "forecast", label: c("rail.forecast") },
          ]}
        />
      </div>
      <div className={cn("min-h-0 flex-1 overflow-y-auto p-2.5 thin-scrollbar", compact && "max-h-[50dvh]")}>
        {tab === "attention" ? <AttentionList view={view} cmd={cmd} onOpen={onOpen} fmtElapsed={fmtElapsed} /> : tab === "waiters" ? <WaiterLoads cmd={cmd} fmtMoney={fmtMoney} /> : <Forecast cmd={cmd} view={view} />}
      </div>
    </div>
  );
}

export function AttentionList({ view, cmd, onOpen, fmtElapsed, limit }: { view: FloorView; cmd: Command; onOpen: (id: string) => void; fmtElapsed: (m: number) => string; limit?: number }) {
  const c = useDict(cmdDict);
  const { t } = useT();
  const reduced = useReduced();
  const rows = useMemo(() => {
    const out: { id: string; label: string; att: Attention[]; rank: number; elapsed: number | null }[] = [];
    for (const [id, x] of cmd.intel) {
      const att = x.attention.filter((a) => a !== "allergy" || view.tables.get(id)?.check);
      if (!att.length || (att.length === 1 && att[0] === "allergy")) continue;
      const tv = view.tables.get(id);
      if (!tv) continue;
      if (tv.check && tv.check.tableIds[0] !== id && tv.check.tableIds.includes(id)) continue;
      out.push({ id, label: tv.table.label, att: [...att].sort((a, b) => ATT_ORDER.indexOf(a) - ATT_ORDER.indexOf(b)), rank: Math.min(...att.map((a) => ATT_ORDER.indexOf(a))), elapsed: tv.elapsed });
    }
    return out.sort((a, b) => a.rank - b.rank || (b.elapsed ?? 0) - (a.elapsed ?? 0)).slice(0, limit ?? 50);
  }, [cmd.intel, view, limit]);
  if (!rows.length)
    return (
      <div className="grid place-items-center gap-2 px-4 py-10 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
          <Sparkles className="size-6" />
        </span>
        <p className="text-[14px] font-semibold text-muted">{c("att.empty")}</p>
      </div>
    );
  return (
    <ul className="grid gap-1.5">
      <AnimatePresence initial={false}>
        {rows.map((r) => {
          const Icon = ATT_ICON[r.att[0]];
          const intel = cmd.intel.get(r.id);
          return (
            <motion.li key={r.id} layout={!reduced} initial={reduced ? false : { opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}>
              <button type="button" onClick={() => onOpen(r.id)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 text-start shadow-sf-sm transition-colors hover:border-line-strong hover:bg-surface-2">
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", ATT_TONE[r.att[0]])}>
                  <Icon className={cn("size-5", r.att[0] === "call" && "animate-pulse")} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="font-display text-[17px] font-bold">{t("common.table", { n: r.label })}</span>
                    {r.elapsed != null ? <span className="num text-[12.5px] text-muted" dir="ltr">{fmtElapsed(r.elapsed)}</span> : null}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    {r.att.map((a) => (
                      <span key={a} className={cn("rounded-full px-2 py-0.5 text-[11.5px] font-bold", ATT_TONE[a])}>
                        {a === "ready" && intel ? c("readyToServe", { n: intel.progress.ready }) : c(`att.${a}`)}
                      </span>
                    ))}
                  </span>
                </span>
              </button>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

export function WaiterLoads({ cmd, fmtMoney }: { cmd: Command; fmtMoney: (u: number) => string }) {
  const c = useDict(cmdDict);
  const byId = new Map(cmd.waiters.map((w) => [w.id, w]));
  const loads = cmd.loads.filter((l) => byId.has(l.waiterId) && (l.tables || l.activeTables));
  if (!loads.length) return <p className="px-3 py-8 text-center text-[13.5px] text-muted">{c("load.none")}</p>;
  const max = Math.max(1, ...loads.map((l) => l.covers));
  const sp = spread(loads.map((l) => l.covers));
  return (
    <div className="space-y-2">
      <ul className="grid gap-2">
        {[...loads].sort((a, b) => b.covers - a.covers).map((l) => {
          const w = byId.get(l.waiterId)!;
          return (
            <li key={l.waiterId} className="rounded-2xl border border-line bg-surface p-3 shadow-sf-sm">
              <div className="flex items-center gap-2.5">
                <Avatar name={w.name} color={w.color} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-bold">{w.name}</span>
                  <span className="block text-[12px] text-muted">{c("load.tables", { a: l.activeTables, t: l.tables })}</span>
                </span>
                <span className="text-end">
                  <span className="num block text-[17px] font-bold">{l.covers}</span>
                  <span className="num block text-[11.5px] text-faint">{fmtMoney(l.spend)}</span>
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${(l.covers / max) * 100}%`, background: w.color }} />
              </div>
            </li>
          );
        })}
      </ul>
      {loads.length > 1 ? (
        <p className={cn("flex items-center gap-1.5 px-1 text-[12.5px] font-semibold", sp >= 8 ? "text-warn" : "text-muted")}>
          <Users className="size-4" /> {c("sec.spread", { n: sp })}
        </p>
      ) : null}
    </div>
  );
}

export function Forecast({ cmd, view, compact }: { cmd: Command; view: FloorView; compact?: boolean }) {
  const c = useDict(cmdDict);
  const { lang } = useT();
  const f = cmd.forecast;
  const peak = f.reduce((a, s) => (s.pct > a.pct ? s : a), f[0] ?? { pct: 0, at: 0, busyTables: 0, covers: 0, arrivals: 0 });
  const fmt = (m: number) => new Date(m * 60000).toLocaleTimeString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", minute: "2-digit" });
  const free = [...view.tables.values()].filter((t) => t.state === "free").length;
  const freeing = [...cmd.intel.entries()].filter(([id, x]) => x.freeAt != null && x.freeIn <= 15 && view.tables.get(id)?.check?.tableIds[0] === id).length;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Mini icon={<Sparkles />} label={c("fc.freeNow")} value={free} tone="text-ok" />
        <Mini icon={<AlarmClock />} label={c("fc.freeing")} value={freeing} tone="text-info" />
      </div>
      <div className="rounded-2xl border border-line bg-surface p-3 shadow-sf-sm">
        <div className="mb-2 flex items-center gap-2 text-[13.5px] font-bold">
          <TrendingUp className="size-4 text-primary" /> {c("fc.title")}
        </div>
        <div className={cn("flex items-end gap-[3px]", compact ? "h-20" : "h-28")} role="img" aria-label={c("fc.title")}>
          {f.map((s, i) => (
            <div key={s.at} className="group relative flex h-full flex-1 flex-col justify-end">
              <div
                className={cn("w-full rounded-t-[5px] transition-[height] duration-700", s.pct >= 90 ? "bg-danger" : s.pct >= 70 ? "bg-warn" : "bg-primary", i === 0 && "opacity-100", i > 0 && "opacity-80")}
                style={{ height: `${Math.max(3, s.pct)}%` }}
                title={`${fmt(s.at)} · ${s.pct}% · ${s.covers}`}
              />
              {s.arrivals ? <span className="absolute -top-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-brass" /> : null}
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-faint num" dir="ltr">
          <span>{f[0] ? fmt(f[0].at) : ""}</span>
          <span>{f[Math.floor(f.length / 2)] ? fmt(f[Math.floor(f.length / 2)].at) : ""}</span>
          <span>{f[f.length - 1] ? fmt(f[f.length - 1].at) : ""}</span>
        </div>
        {peak ? <p className="mt-2 text-[12.5px] font-semibold text-muted">{c("fc.peak", { pct: peak.pct, t: fmt(peak.at) })}</p> : null}
      </div>
    </div>
  );
}

function Mini({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface p-2.5 shadow-sf-sm">
      <span className={cn("grid size-9 place-items-center rounded-xl bg-surface-3 [&_svg]:size-[18px]", tone)}>{icon}</span>
      <span className="min-w-0">
        <span className="num block text-[19px] font-bold leading-none">{value}</span>
        <span className="block truncate text-[11.5px] text-muted">{label}</span>
      </span>
    </div>
  );
}
