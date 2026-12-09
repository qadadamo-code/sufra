/**
 * اعدادات التشغيل > مهام الموظفين (Saqr 2026-12-02): مهام لكل موظف (أو عامة لأي حد)، في مواعيد محددة أو كل كام دقيقة
 * أو مرة خلال الدوام، وكل مهمة بتتصور لما تخلص، وتقارير لكل موظف بنسبة الإنجاز اليومي والأسبوعي والشهري.
 */
import { Head } from "../Help";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, Camera, ClipboardCheck, Image as ImageIcon, Plus, Trash2, Users, X } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import type { HallSetup, PrintSetup, StaffTask } from "@/data/types";
import { cn } from "@/lib/cn";
import { Badge, Button, Card, Dialog, Input, Segmented, Switch } from "@/ui";
import { memberReport, modeOf, periodRange, type PeriodKey } from "./logic";
import { whenOf } from "./MyTasks";
import { photoUrl } from "./photo";

type Props = { hall: HallSetup; save: (p: Partial<PrintSetup>) => Promise<unknown>; readOnly: boolean; branchId: string | null };

const newTask = (): StaffTask => ({ id: Math.random().toString(36).slice(2, 10), title: "مهمة جديدة", place: "", everyMin: 60, from: "", to: "", mode: "shift", at: [], memberIds: [], photo: true });

export default function TasksSettings({ hall, save, readOnly, branchId }: Props) {
  const [tab, setTab] = useState<"tasks" | "report">("tasks");
  return (
    <div className="grid gap-4">
      <Segmented label="مهام الموظفين" value={tab} onChange={setTab} options={[{ value: "tasks", label: "المهام", icon: <ClipboardCheck /> }, { value: "report", label: "التقارير", icon: <BarChart3 /> }]} />
      {tab === "tasks" ? <Editor hall={hall} save={save} readOnly={readOnly} branchId={branchId} /> : <Report tasks={hall.tasks} branchId={branchId} />}
    </div>
  );
}

function useStaff(branchId: string | null) {
  return useLive("memberships").data
    .filter((m) => m.active !== false && (!branchId || !m.branchIds?.length || m.branchIds.includes(branchId)))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

function Editor({ hall, save, readOnly, branchId }: Props) {
  const staff = useStaff(branchId);
  const name = new Map(staff.map((m) => [m.id, m.name]));
  const tasks = hall.tasks;
  const [who, setWho] = useState<string>("all");
  const [pick, setPick] = useState<string | null>(null);
  const put = (next: StaffTask[]) => !readOnly && void save({ hall: { ...hall, tasks: next } });
  const edit = (id: string, p: Partial<StaffTask>) => put(tasks.map((t) => (t.id === id ? { ...t, ...p } : t)));
  const shown = tasks.filter((t) => who === "all" || (who === "general" ? !t.memberIds?.length : t.memberIds?.includes(who)));
  const add = () => put([...tasks, { ...newTask(), memberIds: who !== "all" && who !== "general" ? [who] : [] }]);
  const picking = tasks.find((t) => t.id === pick) ?? null;

  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<ClipboardCheck />} title="مهام الموظفين" help="اختار الموظف وحدد مهامه. المهمة بتظهر له في «صفحتي» وفي شاشة الخدمات، ولما يخلص بيصور النتيجة ويدوس «تم»."
        action={readOnly ? null : <Button size="sm" variant="outline" icon={<Plus />} onClick={add}>مهمة</Button>} />
      <div className="flex flex-wrap gap-1.5">
        {[{ id: "all", name: "الكل" }, { id: "general", name: "مهام عامة" }, ...staff].map((m) => (
          <button key={m.id} type="button" onClick={() => setWho(m.id)} className={cn("rounded-full border px-3 py-1.5 text-[13px] font-semibold", who === m.id ? "border-brass bg-brass text-black" : "border-line bg-surface-2")}>
            {m.name}{m.id !== "all" ? ` (${tasks.filter((t) => (m.id === "general" ? !t.memberIds?.length : t.memberIds?.includes(m.id))).length})` : ""}
          </button>
        ))}
      </div>
      {shown.length ? (
        <div className="grid gap-2">
          {shown.map((t) => {
            const mode = modeOf(t);
            return (
              <div key={t.id} className="grid gap-2 rounded-xl border border-line p-3">
                <div className="grid items-end gap-2 sm:grid-cols-[2fr_1.4fr_auto]">
                  <Input label="المهمة" defaultValue={t.title} disabled={readOnly} onBlur={(e) => e.target.value.trim() !== t.title && edit(t.id, { title: e.target.value.trim() || t.title })} />
                  <Input label="المكان" defaultValue={t.place} disabled={readOnly} placeholder="الحمامات" onBlur={(e) => e.target.value.trim() !== t.place && edit(t.id, { place: e.target.value.trim() })} />
                  {readOnly ? null : <Button variant="ghost" size="sm" aria-label="امسح المهمة" icon={<Trash2 />} onClick={() => put(tasks.filter((x) => x.id !== t.id))} />}
                </div>
                <Segmented size="sm" label="التوقيت" value={mode} onChange={(v) => edit(t.id, { mode: v })}
                  options={[{ value: "shift", label: "مرة خلال الدوام" }, { value: "at", label: "في مواعيد محددة" }, { value: "every", label: "كل كام دقيقة" }]} />
                {mode === "at" ? <Times t={t} readOnly={readOnly} onChange={(at) => edit(t.id, { at })} /> : (
                  <div className="grid items-end gap-2 sm:grid-cols-3">
                    {mode === "every" ? <Input label="كل (دقيقة)" inputMode="numeric" defaultValue={String(t.everyMin)} disabled={readOnly} onBlur={(e) => { const v = Math.max(5, Math.round(Number(e.target.value) || 60)); if (v !== t.everyMin) edit(t.id, { everyMin: v }); }} /> : null}
                    <Input label={mode === "shift" ? "الدوام من" : "من"} type="time" defaultValue={t.from ?? ""} disabled={readOnly} onBlur={(e) => e.target.value !== (t.from ?? "") && edit(t.id, { from: e.target.value })} />
                    <Input label="لحد" type="time" defaultValue={t.to ?? ""} disabled={readOnly} onBlur={(e) => e.target.value !== (t.to ?? "") && edit(t.id, { to: e.target.value })} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <Users className="size-4 text-muted" />
                  {t.memberIds?.length ? t.memberIds.map((id) => <Badge key={id} size="sm" tone="brass">{name.get(id) ?? "موظف"}</Badge>) : <Badge size="sm">عامة لأي موظف</Badge>}
                  {readOnly ? null : <Button size="sm" variant="ghost" onClick={() => setPick(t.id)}>الموظفين</Button>}
                  <span className="flex-1" />
                  <Switch label="صورة عند الانتهاء" checked={t.photo !== false} disabled={readOnly} onChange={(v: boolean) => edit(t.id, { photo: v })} />
                </div>
                <p className="text-[12px] text-muted">{whenOf(t)}</p>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[13px] text-muted">لسه مفيش مهام هنا. مثال: تنظيف الحمامات كل 60 دقيقة، أو ترتيب المخزن مرة خلال الدوام.</p>
      )}
      <Dialog open={!!picking} onClose={() => setPick(null)} title="الموظفين المسؤولين" description="لو ما اخترتش حد، المهمة بتبقى عامة لأي موظف." size="sm">
        {picking ? (
          <div className="grid gap-1.5">
            {staff.map((m) => {
              const on = !!picking.memberIds?.includes(m.id);
              return (
                <button key={m.id} type="button" onClick={() => edit(picking.id, { memberIds: on ? picking.memberIds!.filter((x) => x !== m.id) : [...(picking.memberIds ?? []), m.id] })}
                  className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-start text-[14px]", on ? "border-brass bg-brass/15 font-bold" : "border-line")}>
                  <span className="flex-1">{m.name}</span>{on ? "✓" : null}
                </button>
              );
            })}
            {!staff.length ? <p className="text-[13px] text-muted">مفيش موظفين متعرفين. ضيفهم من المستخدمين.</p> : null}
          </div>
        ) : null}
      </Dialog>
    </Card>
  );
}

function Times({ t, readOnly, onChange }: { t: StaffTask; readOnly: boolean; onChange: (at: string[]) => void }) {
  const [v, setV] = useState("");
  const at = t.at ?? [];
  const add = () => { if (/^\d{1,2}:\d{2}$/.test(v) && !at.includes(v)) onChange([...at, v].sort()); setV(""); };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-1.5">
        {at.map((x) => (
          <span key={x} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-[13px]" dir="ltr">
            {x}{readOnly ? null : <button type="button" aria-label={`امسح ${x}`} onClick={() => onChange(at.filter((y) => y !== x))}><X className="size-3.5" /></button>}
          </span>
        ))}
        {!at.length ? <span className="text-[12px] text-muted">ضيف المواعيد</span> : null}
      </div>
      {readOnly ? null : (
        <div className="flex items-end gap-2">
          <Input label="ميعاد" type="time" value={v} onChange={(e) => setV(e.target.value)} />
          <Button size="sm" variant="outline" icon={<Plus />} onClick={add} disabled={!v}>ضيف</Button>
        </div>
      )}
    </div>
  );
}

function Report({ tasks, branchId }: { tasks: StaffTask[]; branchId: string | null }) {
  const staff = useStaff(branchId);
  const [p, setP] = useState<PeriodKey>("day");
  const range = useMemo(() => periodRange(p), [p]);
  const month = useMemo(() => periodRange("month").from.toISOString(), []);
  const log = useLive("staffTaskLog", { where: { ...(branchId ? { branchId } : {}) }, gte: { doneAt: month < range.from.toISOString() ? month : range.from.toISOString() } }).data;
  const [who, setWho] = useState<string | null>(null);
  const now = new Date();
  const rows = staff
    .map((m) => ({ m, r: memberReport(tasks, log, m.id, range.from, range.to, now) }))
    .filter((x) => x.r.expected || x.r.general);
  const inRange = log.filter((l) => Date.parse(l.doneAt) >= range.from.getTime()).sort((a, b) => b.doneAt.localeCompare(a.doneAt));
  const name = new Map(staff.map((m) => [m.id, m.name]));
  const shown = who ? inRange.filter((l) => l.doneBy === who) : inRange;
  return (
    <div className="grid gap-4">
      <Segmented label="الفترة" value={p} onChange={setP} options={[{ value: "day", label: "النهارده" }, { value: "week", label: "الأسبوع" }, { value: "month", label: "الشهر" }]} />
      <Card>
        <Head icon={<BarChart3 />} title="نسبة الإنجاز لكل موظف" help="المطلوب = مهامه المحددة اللي جه وقتها. المهام العامة بتتعد لوحدها." />
        <ul className="grid gap-1.5 p-3 pt-0">
          {rows.map(({ m, r }) => (
            <li key={m.id}>
              <button type="button" onClick={() => setWho(who === m.id ? null : m.id)} className={cn("flex w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-[14px]", who === m.id ? "bg-brass/15 ring-1 ring-brass" : "bg-surface-2")}>
                <span className="min-w-0 flex-1 truncate font-semibold">{m.name}</span>
                <span className="text-muted">{r.done} من {r.expected}</span>
                {r.general ? <span className="text-muted">عامة {r.general}</span> : null}
                <Badge size="sm" tone={r.rate === null ? "neutral" : r.rate >= 90 ? "ok" : r.rate >= 60 ? "warn" : "danger"}>{r.rate === null ? "—" : `${r.rate}%`}</Badge>
              </button>
            </li>
          ))}
          {!rows.length ? <li className="py-3 text-center text-[13px] text-muted">مفيش مهام في الفترة دي</li> : null}
        </ul>
      </Card>
      <Card>
        <Head icon={<Camera />} title={who ? `اللي اتعمل: ${name.get(who) ?? ""}` : "اللي اتعمل بالصور"} help={`${shown.length} مرة`} />
        <ul className="grid gap-1.5 p-3 pt-0">
          {shown.slice(0, 200).map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
              <Thumb photo={l.photo ?? ""} />
              <span className="min-w-0 flex-1 truncate"><b>{l.title}</b>{l.place ? ` · ${l.place}` : ""}</span>
              <span className="text-muted">{name.get(l.doneBy ?? "") ?? "—"}</span>
              <span className="text-[12px] text-muted">{new Date(l.doneAt).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" })}</span>
            </li>
          ))}
          {!shown.length ? <li className="py-3 text-center text-[13px] text-muted">لسه مفيش</li> : null}
        </ul>
      </Card>
    </div>
  );
}

function Thumb({ photo }: { photo: string }) {
  const repo = useRepo();
  const [url, setUrl] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => { let on = true; void photoUrl(repo, photo).then((u) => on && setUrl(u)); return () => { on = false; }; }, [repo, photo]);
  if (!photo) return <span className="grid size-10 place-items-center rounded-lg border border-dashed border-line text-muted"><ImageIcon className="size-4" /></span>;
  return (
    <>
      <button type="button" aria-label="شوف الصورة" onClick={() => setBig(true)} className="size-10 overflow-hidden rounded-lg border border-line bg-surface">
        {url ? <img src={url} alt="" className="size-full object-cover" /> : null}
      </button>
      <Dialog open={big} onClose={() => setBig(false)} title="صورة النتيجة" size="lg">
        {url ? <img src={url} alt="صورة النتيجة" className="max-h-[75vh] w-full rounded-xl object-contain" /> : null}
      </Dialog>
    </>
  );
}
