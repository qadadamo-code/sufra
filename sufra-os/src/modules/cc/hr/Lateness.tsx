/**
 * التأخير والخصومات (Mohammed, 2026-12-09): زي بلانت CRM. كل موظف في الشهر: مرات التأخير ودقايقه، الانصراف بدري، الغياب،
 * الإجازات والأيام المعذورة، والخصم بالأيام والمبلغ. الإدارة تعذر يوم، وتنزّل خصومات الشهر على الرواتب (حركات الموظفين) بزرار واحد.
 * القواعد (السماح، شرائح التأخير والانصراف، خصم الغياب، المرات المسموحة في الشهر، خصم التكرار) في نفس الصفحة.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlarmClock, Ban, CalendarCheck, Coins, Plus, Save, Send, Trash2, Undo2 } from "lucide-react";
import { useDb } from "@/data/hooks";
import { Badge, Button, Card, CardHeader, Dialog, Input, Segmented, StatTile, Switch, Table, useToast } from "@/ui";
import { useHr } from "@/modules/hr/useHr";
import { hrSettings, type HrSettings as AttRules } from "@/modules/hr/lib/settings";
import { useArea } from "../useAccess";
import { ExportButton } from "../ui";
import { Toolbar } from "../finance/ui";
import { useActor } from "../finance/perms";
import { DAY_KIND, deductionAmount, type MonthRules } from "./lateness";
import { attDeductOf, cancelAttDeduct, excuseDay, pushAttDeductions, saveSettings, unexcuseDay, type AttDeductData } from "./ops";
import { dataOf } from "./model";
import { useLateness, type PersonMonth } from "./useLateness";
import { useHrx, type Hrx } from "./useHrx";
import { dmy, err, money } from "./ui";

const mins = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}س${r ? ` ${r}د` : ""}` : `${r}د`; };
const hhmm = (iso: string | null, tz: string) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : "—");
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("ar-EG", { weekday: "short", timeZone: "UTC" });

export default function Lateness() {
  const rights = useArea();
  const [tab, setTab] = useState<"month" | "rules">("month");
  return (
    <div className="grid gap-4">
      <Segmented label="التأخير والخصومات" value={tab} onChange={setTab} options={[{ value: "month", label: "خصومات الشهر" }, { value: "rules", label: "قواعد التأخير والغياب" }]} />
      {tab === "month" ? <MonthView /> : <Rules readOnly={!rights.edit} />}
    </div>
  );
}

function MonthView() {
  const hrx = useHrx();
  const hr = useHr();
  const db = useDb();
  const actor = useActor();
  const rights = useArea();
  const { toast } = useToast();
  const [month, setMonth] = useState(hrx.today.slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { rows } = useLateness(hrx, month);
  const md = hrx.settings.monthDays || hr.rules.daysPerMonth || 30;
  const table = useMemo(() => rows.map((r) => {
    const amount = deductionAmount(r.sum.totalDays, hrx.salaryOf(r.memberId), md);
    const pushed = attDeductOf(hrx, r.memberId, month);
    return { ...r, amount, pushed, linked: !!hrx.fileOfMember(r.memberId).finEmployeeId };
  }).sort((a, b) => b.sum.totalDays - a.sum.totalDays || b.sum.lateMin - a.sum.lateMin), [rows, hrx, month, md]);
  const tot = table.reduce((a, r) => ({ late: a.late + r.sum.lateCount, min: a.min + r.sum.lateMin, absent: a.absent + r.sum.absent, days: a.days + r.sum.totalDays, amount: a.amount + r.amount }), { late: 0, min: 0, absent: 0, days: 0, amount: 0 });
  const waiting = table.filter((r) => r.amount > 0 && !r.pushed);
  const monthOver = month < hrx.today.slice(0, 7);
  const push = async () => {
    setBusy(true);
    try {
      const res = await pushAttDeductions(db, hrx, month, waiting.map((r) => ({ memberId: r.memberId, days: r.sum.totalDays, amount: r.amount, lateCount: r.sum.lateCount, lateMin: r.sum.lateMin, absent: r.sum.absent })), actor);
      toast({ tone: res.unlinked.length ? "warn" : "success", title: `نزل خصم ${res.done} موظف على رواتب الشهر`, description: res.unlinked.length ? `مش مربوطين بالرواتب: ${res.unlinked.join("، ")}. اربطهم من ملف الموظف.` : "هتلاقيها في الحسابات ← حركات الموظفين، وبتدخل كشف رواتب الشهر لوحدها." });
    } catch (e) { toast({ tone: "error", title: "تعذر", description: err(e) }); } finally { setBusy(false); }
  };
  const person = table.find((r) => r.memberId === open) ?? null;
  return (
    <div className="grid gap-4">
      <Toolbar actions={<>
        <ExportButton file={`التأخير والخصومات ${month}`} head={["الموظف", "أيام الوردية", "حضر", "مرات التأخير", "دقايق التأخير", "انصراف بدري", "غياب", "إجازة", "معذور", "نسي يبصم انصراف", "خصم (يوم)", "المبلغ", "نزل على الرواتب"]}
          rows={() => table.map((r) => [hrx.name(r.memberId), r.sum.scheduled, r.sum.worked, r.sum.lateCount, r.sum.lateMin, r.sum.earlyCount, r.sum.absent, r.sum.leave, r.sum.excused, r.sum.missingOut, r.sum.totalDays, r.amount / 100000, r.pushed ? "نعم" : "لا"])} />
        {rights.edit ? <Button icon={<Send />} disabled={busy || !waiting.length} onClick={push}>نزّل الخصومات على الرواتب ({waiting.length})</Button> : null}
      </>}>
        <Input label="الشهر" type="month" dir="ltr" value={month} max={hrx.today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </Toolbar>
      {!monthOver && waiting.length ? <p className="text-[13px] text-muted">الشهر لسه ما خلصش، الأرقام بتزيد كل يوم. الأحسن تنزّل الخصومات أول الشهر الجاي.</p> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} tone="warn" icon={<AlarmClock />} label="مرات التأخير" value={tot.late} sub={`إجمالي ${mins(tot.min)}`} />
        <StatTile index={1} tone="danger" icon={<Ban />} label="أيام الغياب" value={tot.absent} />
        <StatTile index={2} tone="primary" icon={<CalendarCheck />} label="أيام الخصم" value={Math.round(tot.days * 100) / 100} />
        <StatTile index={3} tone="info" icon={<Coins />} label="مبلغ الخصومات" value={`${money(hrx, tot.amount)} ج.م`} />
      </div>
      <Card>
        <CardHeader icon={<AlarmClock />} title="التأخير والخصومات" subtitle="اضغط على الموظف تشوف أيامه يوم بيوم وتعذر يوم." />
        <Table rows={table} rowKey={(r) => r.memberId} onRowClick={(r) => setOpen(r.memberId)} empty="مفيش ورديات منشورة في الشهر ده. الخصم بيتحسب من الورديات والبصمة."
          columns={[
            { key: "n", header: "الموظف", cell: (r) => <Link to={`/hr/e/${r.memberId}`} onClick={(e) => e.stopPropagation()} className="font-semibold hover:underline">{hrx.name(r.memberId)}</Link> },
            { key: "s", header: "حضر / وردية", align: "center", hideOnMobile: true, cell: (r) => <span className="tabular-nums">{r.sum.worked} / {r.sum.scheduled}</span> },
            { key: "l", header: "التأخير", cell: (r) => (r.sum.lateCount ? <span className="grid"><span className="tabular-nums">{r.sum.lateCount} مرة</span><span className="text-[12px] text-muted">{mins(r.sum.lateMin)}</span></span> : <span className="text-muted">—</span>) },
            { key: "e", header: "بدري", align: "center", hideOnMobile: true, cell: (r) => (r.sum.earlyCount ? <span className="tabular-nums">{r.sum.earlyCount}</span> : <span className="text-muted">—</span>) },
            { key: "a", header: "غياب", align: "center", cell: (r) => (r.sum.absent ? <Badge size="sm" tone="danger">{r.sum.absent}</Badge> : <span className="text-muted">—</span>) },
            { key: "x", header: "إجازة / معذور", align: "center", hideOnMobile: true, cell: (r) => <span className="tabular-nums text-muted">{r.sum.leave} / {r.sum.excused}</span> },
            { key: "d", header: "الخصم", cell: (r) => (r.sum.totalDays ? <span className="grid"><span className="font-semibold tabular-nums">{r.sum.totalDays} يوم</span><span className="text-[12px] text-muted">{money(hrx, r.amount)} ج.م{r.amount === 0 ? " (مفيش راتب مربوط)" : ""}</span></span> : <span className="text-muted">مفيش</span>) },
            { key: "p", header: "الرواتب", align: "end", cell: (r) => (r.pushed ? <Badge size="sm" tone="ok">نزل</Badge> : r.amount > 0 ? (r.linked ? <span className="text-[12.5px] text-muted">لسه</span> : <Badge size="sm" tone="warn">مش مربوط</Badge>) : null) },
          ]} />
      </Card>
      {person ? <PersonDialog hrx={hrx} tz={hr.tz} month={month} p={person} amount={person.amount} onClose={() => setOpen(null)} canEdit={rights.edit} /> : null}
    </div>
  );
}

function PersonDialog({ hrx, tz, month, p, amount, onClose, canEdit }: { hrx: Hrx; tz: string; month: string; p: PersonMonth; amount: number; onClose: () => void; canEdit: boolean }) {
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [ask, setAsk] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const pushed = attDeductOf(hrx, p.memberId, month);
  const lines = p.lines.filter((l) => l.kind !== "off" && l.kind !== "open");
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast({ tone: "success", title: ok }); } catch (e) { toast({ tone: "error", title: "تعذر", description: err(e) }); } };
  return (
    <Dialog open onClose={onClose} size="lg" title={`${hrx.name(p.memberId)}: ${month.split("-").reverse().join("/")}`}
      description={`${p.sum.lateCount} تأخير (${mins(p.sum.lateMin)}) · ${p.sum.absent} غياب · ${p.sum.excused} معذور · الخصم ${p.sum.totalDays} يوم = ${money(hrx, amount)} ج.م`}>
      {pushed ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2 p-3 text-[13px]">
          <Badge size="sm" tone="ok">نزل على الرواتب</Badge>
          <span>{dataOf<AttDeductData>(pushed).days} يوم = {money(hrx, dataOf<AttDeductData>(pushed).amount)} ج.م</span>
          <span className="text-muted">لو عذرت يوم بعد التنزيل، ألغِ الخصم ونزّله تاني.</span>
          {canEdit ? <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={() => run(() => cancelAttDeduct(db, hrx, pushed, actor), "الخصم اتلغى")}>إلغاء الخصم</Button> : null}
        </div>
      ) : null}
      <div className="grid gap-1.5">
        {lines.length ? lines.map((l) => (
          <div key={l.date} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 text-[13.5px]">
            <span className="w-24 shrink-0 tabular-nums">{dayName(l.date)} {dmy(l.date).slice(0, 5)}</span>
            <Badge size="sm" tone={DAY_KIND[l.kind].tone}>{DAY_KIND[l.kind].label}{l.kind === "late" ? ` ${mins(l.lateMin)}` : l.kind === "early" ? ` ${mins(l.earlyMin)}` : ""}</Badge>
            <span className="text-[12.5px] text-muted tabular-nums" dir="ltr">{hhmm(l.firstIn, tz)} → {hhmm(l.lastOut, tz)}</span>
            {l.note ? <span className="text-[12.5px] text-muted">{l.note}</span> : null}
            <span className="flex-1" />
            {l.total ? <span className="font-semibold tabular-nums">خصم {l.total} يوم</span> : null}
            {canEdit && !pushed && (l.total > 0 || (l.kind === "excused" && hrx.by("excuse").some((x) => x.memberId === p.memberId && x.date === l.date && x.status !== "cancelled"))) ? (
              l.kind === "excused"
                ? <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={() => run(() => unexcuseDay(db, hrx, p.memberId, l.date), "العذر اتشال")}>شيل العذر</Button>
                : <Button size="sm" variant="secondary" onClick={() => { setAsk(l.date); setReason(""); }}>اعذره</Button>
            ) : null}
          </div>
        )) : <p className="text-muted">مفيش أيام عليها وردية في الشهر ده.</p>}
      </div>
      {ask ? (
        <Dialog open onClose={() => setAsk(null)} title={`عذر يوم ${dmy(ask)}`} footer={<><Button variant="ghost" onClick={() => setAsk(null)}>رجوع</Button><Button onClick={() => run(() => excuseDay(db, hrx, p.memberId, ask, reason), "اليوم اتعذر وخصمه اتشال").then(() => setAsk(null))}>اعذره</Button></>}>
          <Input label="السبب (اختياري)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: مواصلات، ظرف طارئ، اتفق مع المدير" />
        </Dialog>
      ) : null}
    </Dialog>
  );
}

function Rules({ readOnly }: { readOnly: boolean }) {
  const hrx = useHrx();
  const hr = useHr();
  const db = useDb();
  const { toast } = useToast();
  const [att, setAtt] = useState<Pick<AttRules, "graceMin" | "lateTiers" | "earlyTiers" | "absenceDays">>(() => ({ graceMin: hr.rules.graceMin, lateTiers: hr.rules.lateTiers, earlyTiers: hr.rules.earlyTiers, absenceDays: hr.rules.absenceDays }));
  const [m, setM] = useState<MonthRules>(hrx.settings.lateness);
  const [busy, setBusy] = useState(false);
  const num = (v: string) => Number(v.replace(",", ".")) || 0;
  const save = async () => {
    setBusy(true);
    try {
      if (hr.settings) await db.update("settings", hr.settings.id, { hr: { ...hrSettings(hr.settings), ...att } });
      await saveSettings(db, hrx, { lateness: { ...m, lateRepeat: m.lateRepeat.filter((r) => r.from > 0) } });
      toast({ tone: "success", title: "القواعد اتحفظت", description: "الخصومات اتحسبت من جديد." });
    } catch (e) { toast({ tone: "error", title: "تعذر", description: err(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<AlarmClock />} title="التأخير" subtitle="الخصم بالأيام من راتب اليوم. أكبر شريحة يوصلها التأخير هي اللي تتحسب." />
          <div className="grid gap-3">
            <Input label="سماح التأخير (دقيقة)" hint="أقل من كده مش بيتحسب تأخير خالص" dir="ltr" inputMode="numeric" disabled={readOnly} value={String(att.graceMin)} onChange={(e) => setAtt({ ...att, graceMin: Math.round(num(e.target.value)) })} />
            <Tiers title="شرائح خصم التأخير" unit="دقيقة تأخير" tiers={att.lateTiers} readOnly={readOnly} onChange={(v) => setAtt({ ...att, lateTiers: v })} />
            <Input label="أول كام مرة تأخير في الشهر من غير خصم" hint="بتتسجل وتبان، بس من غير خصم. 0 = كل مرة بخصم" dir="ltr" inputMode="numeric" disabled={readOnly} value={String(m.lateFree)} onChange={(e) => setM({ ...m, lateFree: Math.max(0, Math.round(num(e.target.value))) })} />
            <div className="grid gap-2">
              <p className="text-[13.5px] font-semibold">خصم زيادة لما التأخير يتكرر في نفس الشهر</p>
              {m.lateRepeat.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 text-[14px]">
                  <span className="text-muted">من المرة رقم</span>
                  <Input aria-label="المرة" wrapClassName="w-20" dir="ltr" inputMode="numeric" disabled={readOnly} value={String(r.from)} onChange={(e) => setM({ ...m, lateRepeat: m.lateRepeat.map((x, j) => (j === i ? { ...x, from: Math.round(num(e.target.value)) } : x)) })} />
                  <span className="text-muted">← خصم زيادة</span>
                  <Input aria-label="أيام" wrapClassName="w-20" dir="ltr" inputMode="decimal" disabled={readOnly} value={String(r.days)} onChange={(e) => setM({ ...m, lateRepeat: m.lateRepeat.map((x, j) => (j === i ? { ...x, days: num(e.target.value) } : x)) })} />
                  <span className="text-muted">يوم كل مرة</span>
                  {!readOnly ? <button type="button" aria-label="امسح" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-3" onClick={() => setM({ ...m, lateRepeat: m.lateRepeat.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></button> : null}
                </div>
              ))}
              {!readOnly ? <Button size="sm" variant="ghost" icon={<Plus />} className="w-fit" onClick={() => setM({ ...m, lateRepeat: [...m.lateRepeat, { from: (m.lateRepeat[m.lateRepeat.length - 1]?.from ?? 3) + 3, days: 1 }] })}>درجة تكرار</Button> : null}
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader icon={<Ban />} title="الغياب والانصراف بدري والأذونات" />
          <div className="grid gap-3">
            <Input label="خصم يوم الغياب بدون إذن (يوم)" hint="1 = اليوم نفسه، 2 = اليوم ويوم جزاء" dir="ltr" inputMode="decimal" disabled={readOnly} value={String(att.absenceDays)} onChange={(e) => setAtt({ ...att, absenceDays: num(e.target.value) })} />
            <Tiers title="شرائح خصم الانصراف بدري" unit="دقيقة بدري" tiers={att.earlyTiers} readOnly={readOnly} onChange={(v) => setAtt({ ...att, earlyTiers: v })} />
            <Switch checked={m.permissionExcuses} disabled={readOnly} onChange={(v) => setM({ ...m, permissionExcuses: v })} label="الإذن المعتمد (طلب إذن تأخير أو خروج) بيلغي خصم اليوم" />
            <p className="text-[12.5px] text-muted">الإجازة المعتمدة من الطلبات مش بتتحسب غياب. الإدارة تقدر تعذر أي يوم من "خصومات الشهر". المبلغ = أيام الخصم × (الراتب ÷ {hrx.settings.monthDays || 30}).</p>
          </div>
        </Card>
      </div>
      {!readOnly ? <Button icon={<Save />} className="w-fit" disabled={busy} onClick={save}>احفظ القواعد</Button> : null}
    </div>
  );
}

function Tiers({ title, unit, tiers, onChange, readOnly }: { title: string; unit: string; tiers: { fromMin: number; days: number }[]; onChange: (t: { fromMin: number; days: number }[]) => void; readOnly: boolean }) {
  return (
    <div className="grid gap-2">
      <p className="text-[13.5px] font-semibold">{title}</p>
      {tiers.map((t, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 text-[14px]">
          <span className="text-muted">من</span>
          <Input aria-label="دقايق" wrapClassName="w-20" dir="ltr" inputMode="numeric" disabled={readOnly} value={String(t.fromMin)} onChange={(e) => onChange(tiers.map((x, j) => (j === i ? { ...x, fromMin: Number(e.target.value) || 0 } : x)))} />
          <span className="text-muted">{unit} ← خصم</span>
          <Input aria-label="أيام" wrapClassName="w-20" dir="ltr" inputMode="decimal" disabled={readOnly} value={String(t.days)} onChange={(e) => onChange(tiers.map((x, j) => (j === i ? { ...x, days: Number(e.target.value.replace(",", ".")) || 0 } : x)))} />
          <span className="text-muted">يوم</span>
          {!readOnly ? <button type="button" aria-label="امسح" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-3" onClick={() => onChange(tiers.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button> : null}
        </div>
      ))}
      {!readOnly ? <Button size="sm" variant="ghost" icon={<Plus />} className="w-fit" onClick={() => onChange([...tiers, { fromMin: (tiers[tiers.length - 1]?.fromMin ?? 0) + 30, days: 1 }])}>شريحة</Button> : null}
    </div>
  );
}
