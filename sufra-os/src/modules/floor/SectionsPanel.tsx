/** Waiter sections: draw them by tapping tables, assign today's waiters, auto-balance, see the load. */
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Plus, Scale, Trash2, Users, Wand2 } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { FloorSection, SectionShift } from "@/data/floorTypes";
import type { Membership } from "@/data/types";
import { useDict, useT } from "@/i18n/i18n";
import { uuid } from "@/lib/id";
import { cn } from "@/lib/cn";
import { nowIso } from "@/lib/time";
import { Avatar, Button, Dialog, Input, Select, Switch, useReduced } from "@/ui";
import { cmdDict } from "./cmdDict";
import { SECTION_COLORS, type Command, type CommandRows } from "./command";
import { autoBalance } from "./core/sections";
import { saveSectionsU, setShiftU, type Undo } from "./liveOps";
import type { FloorView } from "./model";

export function SectionsPanel({ view, cmd, rows, zones, active, onActive, canEdit, run }: {
  view: FloorView;
  cmd: Command;
  rows: CommandRows;
  zones: { id: string }[];
  active: string | null;
  onActive: (id: string | null) => void;
  canEdit: boolean;
  run: (label: string, fn: () => Promise<Undo | void>) => Promise<boolean>;
}) {
  const c = useDict(cmdDict);
  const { loc, lang } = useT();
  const db = useDb();
  const reduced = useReduced();
  const [auto, setAuto] = useState(false);
  const sections = rows.sections;
  const branchId = [...view.tables.values()][0]?.table.branchId ?? sections[0]?.branchId ?? "";
  const waiters = cmd.waiters.filter((w) => w.role === "waiter" || w.role === "manager");
  const waiterOpts = useMemo(() => [{ value: "", label: c("sec.none") }, ...waiters.map((w) => ({ value: w.id, label: w.name }))], [waiters, c]);
  const loadOf = new Map(cmd.loads.map((l) => [l.waiterId, l]));
  const inSection = new Set(sections.flatMap((s) => s.tableIds));
  const unassigned = [...view.tables.values()].filter((tv) => !inSection.has(tv.table.id)).length;

  const shiftOf = (sec: FloorSection, part: SectionShift["shift"]) => rows.shifts.find((s) => s.sectionId === sec.id && s.shift === part) ?? null;
  const setWaiter = (sec: FloorSection, part: SectionShift["shift"], waiterId: string) => {
    const ex = shiftOf(sec, part);
    const w = waiters.find((x) => x.id === waiterId);
    void run(w ? `${loc(sec.name)} ← ${w.name}` : loc(sec.name), () => setShiftU(db, ex, waiterId ? { branchId: sec.branchId, day: rows.day, shift: part, sectionId: sec.id, waiterId } : null));
  };
  const patch = (sec: FloorSection, p: Partial<FloorSection>) => {
    const after = sections.map((s) => (s.id === sec.id ? { ...s, ...p } : s));
    void run(c("sec.saved"), () => saveSectionsU(db, sections, after));
  };
  const add = () => {
    const ts = nowIso();
    const n = sections.length + 1;
    const row: FloorSection = { id: uuid(), restaurantId: db.restaurantId, createdAt: ts, updatedAt: ts, branchId, name: { ar: `قسم ${n}`, en: `Section ${n}` }, color: SECTION_COLORS[(n - 1) % SECTION_COLORS.length], tableIds: [], sort: n };
    void run(c("sec.saved"), () => saveSectionsU(db, sections, [...sections, row])).then(() => onActive(row.id));
  };
  const remove = (sec: FloorSection) => {
    void run(c("sec.delete"), () => saveSectionsU(db, sections, sections.filter((s) => s.id !== sec.id)));
    if (active === sec.id) onActive(null);
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <h3 className="text-[16px] font-bold">{c("sec.title")}</h3>
        <div className="flex items-center justify-between gap-2">
          {canEdit ? (
            <div className="flex flex-1 gap-1.5 [&>*]:flex-1">
              <Button size="sm" variant="secondary" icon={<Wand2 />} onClick={() => setAuto(true)}>
                {c("sec.auto")}
              </Button>
              <Button size="sm" icon={<Plus />} onClick={add}>
                {c("sec.new")}
              </Button>
            </div>
          ) : null}
        </div>
        <p className="text-[12.5px] leading-relaxed text-muted">{c("sec.hint")}</p>
        {unassigned ? <p className="text-[12.5px] font-semibold text-warn">{c("sec.unassigned", { n: unassigned })}</p> : null}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5 thin-scrollbar">
        <AnimatePresence initial={false}>
          {sections.map((sec) => {
            const seats = sec.tableIds.reduce((s, id) => s + (view.tables.get(id)?.capacity ?? 0), 0);
            const all = shiftOf(sec, "all");
            const pm = shiftOf(sec, "pm");
            const w = all ? waiters.find((x) => x.id === all.waiterId) : null;
            const load = w ? loadOf.get(w.id) : null;
            const isActive = active === sec.id;
            return (
              <motion.div key={sec.id} layout={!reduced} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onActive(isActive ? null : sec.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onActive(isActive ? null : sec.id))}
                  className={cn("cursor-pointer rounded-2xl border bg-surface p-3 shadow-sf-sm transition-[border-color,box-shadow] duration-200", isActive ? "border-transparent ring-2" : "border-line hover:border-line-strong")}
                  style={isActive ? ({ "--tw-ring-color": sec.color } as React.CSSProperties) : undefined}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl text-white" style={{ background: sec.color }}>
                      {isActive ? <Check className="size-5" /> : <Users className="size-[18px]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold">{loc(sec.name)}</p>
                      <p className="text-[12px] text-muted">{c("sec.tables", { n: sec.tableIds.length, s: seats })}</p>
                    </div>
                    {w ? <Avatar name={w.name} color={w.color} size="sm" /> : null}
                    {load ? <span className="num rounded-full bg-surface-3 px-2 py-0.5 text-[12px] font-bold">{c("load.covers", { n: load.covers })}</span> : null}
                  </div>
                  {isActive ? (
                    <div className="mt-3 space-y-2.5 border-t border-line pt-3" onClick={(e) => e.stopPropagation()}>
                      {canEdit ? (
                        <>
                          <Input
                            label={c("sec.name")}
                            defaultValue={loc(sec.name)}
                            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== loc(sec.name) && patch(sec, { name: lang === "ar" ? { ...sec.name, ar: e.target.value.trim() } : { ...sec.name, en: e.target.value.trim() } })}
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {SECTION_COLORS.map((col) => (
                              <button key={col} type="button" aria-label={col} onClick={() => patch(sec, { color: col })} className={cn("size-8 rounded-full ring-offset-2 ring-offset-surface transition-transform hover:scale-110", sec.color === col && "ring-2 ring-ink")} style={{ background: col }} />
                            ))}
                          </div>
                        </>
                      ) : null}
                      <Select label={c("sec.waiterToday")} value={all?.waiterId ?? ""} options={waiterOpts} disabled={!canEdit} onChange={(e) => setWaiter(sec, "all", e.target.value)} />
                      <Select label={c("sec.pm")} value={pm?.waiterId ?? ""} options={waiterOpts} disabled={!canEdit} onChange={(e) => setWaiter(sec, "pm", e.target.value)} />
                      {canEdit ? (
                        <Button size="sm" variant="danger-soft" icon={<Trash2 />} onClick={() => remove(sec)}>
                          {c("sec.delete")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      <AutoBalanceDialog open={auto} onClose={() => setAuto(false)} view={view} cmd={cmd} rows={rows} zones={zones} waiters={waiters} run={run} branchId={branchId} />
    </div>
  );
}

function AutoBalanceDialog({ open, onClose, view, cmd, rows, zones, waiters, run, branchId }: { open: boolean; onClose: () => void; view: FloorView; cmd: Command; rows: CommandRows; zones: { id: string }[]; waiters: Membership[]; run: (label: string, fn: () => Promise<Undo | void>) => Promise<boolean>; branchId: string }) {
  const c = useDict(cmdDict);
  const db = useDb();
  const onShift = useMemo(() => new Set(rows.shifts.map((s) => s.waiterId)), [rows.shifts]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [byCovers, setByCovers] = useState(false);
  const chosen = picked ?? waiters.filter((w) => w.role === "waiter" && (onShift.size ? onShift.has(w.id) : true)).map((w) => w.id);
  const go = async () => {
    if (!chosen.length) return;
    const tables = [...view.tables.values()].filter((tv) => tv.state !== "blocked").map((tv) => ({ id: tv.table.id, zoneId: tv.table.zoneId, x: tv.table.x, y: tv.table.y, capacity: tv.capacity }));
    const guests = new Map([...view.tables.values()].map((tv) => [tv.table.id, tv.check && tv.check.tableIds[0] === tv.table.id ? tv.check.guests : 0]));
    const split = autoBalance(tables, chosen, { zoneOrder: zones.map((z) => z.id), weight: byCovers ? (t) => 1 + (guests.get(t.id) ?? 0) * 2 : undefined });
    const ts = nowIso();
    const before = rows.sections;
    const after: FloorSection[] = chosen.map((wid, i) => {
      const w = waiters.find((x) => x.id === wid)!;
      const reuse = before[i];
      return reuse
        ? { ...reuse, tableIds: split.get(wid) ?? [], name: { ar: `قسم ${w.name.split(" ")[0]}`, en: `${w.name.split(" ")[0]}'s section` } }
        : { id: uuid(), restaurantId: db.restaurantId, createdAt: ts, updatedAt: ts, branchId, name: { ar: `قسم ${w.name.split(" ")[0]}`, en: `${w.name.split(" ")[0]}'s section` }, color: SECTION_COLORS[i % SECTION_COLORS.length], tableIds: split.get(wid) ?? [], sort: i + 1 };
    });
    onClose();
    await run(c("sec.balanced", { n: chosen.length }), async () => {
      const undoSections = await saveSectionsU(db, before, after);
      const undos: Undo[] = [];
      // today's shifts: one waiter per new section (all day), old half-day overrides cleared
      for (const s of rows.shifts.filter((x) => after.some((a) => a.id === x.sectionId))) undos.push(await setShiftU(db, s, null));
      for (let i = 0; i < after.length; i++) undos.push(await setShiftU(db, null, { branchId: after[i].branchId, day: rows.day, shift: "all", sectionId: after[i].id, waiterId: chosen[i] }));
      return async () => {
        for (const u of undos.reverse()) await u().catch(() => undefined);
        await undoSections();
      };
    });
  };
  void cmd;
  return (
    <Dialog open={open} onClose={onClose} title={c("sec.auto")} description={c("sec.autoHint")} size="sm" footer={<Button icon={<Scale />} onClick={() => void go()} disabled={!chosen.length}>{c("sec.autoGo", { n: chosen.length })}</Button>}>
      <p className="mb-2 text-[13.5px] font-bold">{c("sec.autoWho")}</p>
      <ul className="grid gap-1.5">
        {waiters.map((w) => {
          const on = chosen.includes(w.id);
          return (
            <li key={w.id}>
              <button type="button" onClick={() => setPicked(on ? chosen.filter((x) => x !== w.id) : [...chosen, w.id])} className={cn("flex w-full items-center gap-3 rounded-xl border p-2.5 text-start transition-colors", on ? "border-primary bg-primary-soft/50" : "border-line hover:bg-surface-2")}>
                <Avatar name={w.name} color={w.color} size="sm" />
                <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold">{w.name}</span>
                <span className={cn("grid size-6 place-items-center rounded-md border", on ? "border-primary bg-primary text-primary-ink" : "border-line-strong")}>{on ? <Check className="size-4" /> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3">
        <Switch checked={byCovers} onChange={setByCovers} label={c("sec.autoLive")} />
      </div>
    </Dialog>
  );
}
