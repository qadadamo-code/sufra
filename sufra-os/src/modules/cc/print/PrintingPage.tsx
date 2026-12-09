/** الطباعة: حالة الطابعات، سجل الطباعة وإعادة الطباعة بسبب، قواعد التوجيه والبديل، وملصقات المخزون. */
import { useMemo, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Activity, AlertTriangle, ArrowLeftRight, CheckCircle2, History, Printer, RotateCcw, Route as RouteIcon, Tag, XCircle } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { PrintJob } from "@/data/types";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, StatTile, Table, useToast, type Column } from "@/ui";
import { AreaGate, useArea, useTabs } from "../useAccess";
import { listsOf, num, toLine, lineUnit } from "../lib";
import { memberCan } from "../perms";
import { ExportButton } from "../ui";
import { printOf } from "./setup";
import { TestPrintButton } from "./TestPrint";
import { backupLoops, KIND_LABEL, noBackup, printerHealth, REPRINT_REASONS, reprintsBy, routingTable, STATUS_LABEL, type Health, type ReprintData } from "./log";
import { printLotLabels } from "../stores/LotLabel";
import { binsOf } from "../stores/lots";

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const HEALTH: Record<Health, { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = { ok: { label: "شغالة", tone: "ok" }, warn: { label: "فيها مشاكل", tone: "warn" }, down: { label: "واقفة", tone: "danger" }, idle: { label: "مفيش شغل", tone: "neutral" } };

function usePrint() {
  const { staff, branchId, branches } = useSession();
  const settings = useLive("mfgSettings").data[0];
  const lists = settings ? listsOf(settings) : null;
  const branch = branchId ?? branches.find((b) => b.isDefault)?.id ?? branches[0]?.id ?? "";
  const setup = printOf(lists, branch);
  return { staff, lists, branch, setup, canReprint: memberCan(staff, lists, "print.reprint"), name: (id: string) => setup.printers.find((p) => p.id === id)?.name ?? "طابعة محذوفة" };
}

export function usePrintingTabs() {
  return useTabs([
    { to: "/printing", end: true, label: "حالة الطابعات", icon: <Activity />, area: "print.health" },
    { to: "/printing/log", label: "سجل الطباعة", icon: <History />, area: "print.log" },
    { to: "/printing/routing", label: "قواعد التوجيه", icon: <RouteIcon />, area: "print.routing" },
    { to: "/printing/labels", label: "ملصقات المخزون", icon: <Tag />, area: "print.labels" },
  ]);
}

export default function PrintingPage() {
  const { tabs, first } = usePrintingTabs();
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Printer />} title="الطباعة" subtitle="حالة كل طابعة، اللي اتطبع وإعادة الطباعة، توجيه الطلبيات والطابعة البديلة" />
      <RouteTabs label="الطباعة" items={tabs} />
      <Routes>
        <Route index element={<AreaGate id="print.health" fallback={first === "/printing" ? null : first}><HealthTab /></AreaGate>} />
        <Route path="log" element={<AreaGate id="print.log" fallback={first}><LogTab /></AreaGate>} />
        <Route path="routing" element={<AreaGate id="print.routing" fallback={first}><RoutingTab /></AreaGate>} />
        <Route path="labels" element={<AreaGate id="print.labels" fallback={first}><LabelsTab /></AreaGate>} />
        <Route path="*" element={<Navigate to="/printing" replace />} />
      </Routes>
    </div>
  );
}

/* ───────── health ───────── */

function HealthTab() {
  const k = usePrint();
  const jobs = useLive("printJobs").data;
  const [now] = useState(() => Date.now());
  const rows = useMemo(() => printerHealth(k.setup.printers, jobs, now), [k.setup.printers, jobs, now]);
  const down = rows.filter((r) => r.state === "down");
  const cols: Column<(typeof rows)[number]>[] = [
    { key: "n", header: "الطابعة", cell: (r) => <span><b>{r.printer.name}</b> <span className="text-muted">· {r.printer.kind === "label" ? "ستيكرات" : r.printer.kind === "kitchen" ? "مطبخ" : "فواتير"} · {r.printer.paper} مم</span>{r.printer.ip ? <span dir="ltr" className="num block text-[12px] text-muted">{r.printer.ip}</span> : null}</span> },
    { key: "s", header: "الحالة", cell: (r) => <Badge size="sm" tone={HEALTH[r.state].tone}>{HEALTH[r.state].label}</Badge> },
    { key: "c", header: "آخر 24 ساعة", align: "center", cell: (r) => <span className="num">{r.done}<span className="text-muted"> اتطبع</span>{r.failed ? <> · <span className="text-danger">{r.failed} فشل</span></> : null}{r.waiting ? <> · <span className="text-warn">{r.waiting} مستني</span></> : null}</span> },
    { key: "p", header: "نسبة النجاح", align: "end", hideOnMobile: true, cell: (r) => (r.successPct == null ? "—" : <span className={r.successPct < 90 ? "num text-danger" : "num"}>{r.successPct}%</span>) },
    { key: "m", header: "وقت الطباعة", align: "end", hideOnMobile: true, cell: (r) => (r.medianSec == null ? "—" : <span className="num">{r.medianSec} ث</span>) },
    { key: "l", header: "آخر نجاح · آخر فشل", hideOnMobile: true, cell: (r) => <span className="num text-[12.5px]">{at(r.lastOkAt)} · <span className={r.lastFailAt ? "text-danger" : ""}>{at(r.lastFailAt)}</span>{r.lastError ? <span className="block text-muted" dir="ltr">{r.lastError}</span> : null}</span> },
    { key: "b", header: "البديلة", hideOnMobile: true, cell: (r) => (r.backup ? <span>{r.backup.name}{r.reroutedAway ? <Badge size="sm" tone="warn" className="ms-1">{r.reroutedAway} اتحولت</Badge> : null}</span> : r.printer.kind === "label" ? "—" : <Badge size="sm" tone="warn">من غير بديلة</Badge>) },
    { key: "t", header: "", cell: (r) => (k.lists ? <TestPrintButton lists={k.lists} branchId={k.branch} printer={r.printer} label="تجربة" /> : null) },
  ];
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label="طابعات الفرع" value={<span className="num">{rows.length}</span>} icon={<Printer />} />
        <StatTile index={1} label="واقفة دلوقتي" value={<span className="num">{down.length}</span>} sub={down.map((r) => r.printer.name).join("، ") || "ولا واحدة"} icon={<XCircle />} tone={down.length ? "danger" : "ok"} />
        <StatTile index={2} label="اتطبع (24 ساعة)" value={<span className="num">{rows.reduce((s, r) => s + r.done, 0)}</span>} sub={`${rows.reduce((s, r) => s + r.failed, 0)} فشل`} icon={<CheckCircle2 />} tone="info" />
        <StatTile index={3} label="محطة الطباعة" value={k.setup.stationOn ? "شغالة" : "مقفولة"} sub={k.setup.stationOn ? "الأجهزة بتبعت لكمبيوتر المحطة" : "كل جهاز بيطبع من المتصفح"} icon={<Activity />} tone={k.setup.stationOn ? "ok" : "neutral"} />
      </div>
      {rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(r) => r.printer.id} /></Card> : <Card><EmptyState compact icon={<Printer />} title="مفيش طابعات للفرع" body="ضيف الطابعات من اعدادات التشغيل ← الطابعات." /></Card>}
    </div>
  );
}

/* ───────── log & reprint ───────── */

function LogTab() {
  const k = usePrint();
  const db = useDb();
  const area = useArea();
  const { toast } = useToast();
  const jobs = useLive("printJobs", { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 400 }).data;
  const reprints = useLive("ccDocs", { where: { kind: "reprint" } }).data;
  const members = useLive("memberships").data;
  const who = (id: string | null) => members.find((m) => m.id === id)?.name ?? "—";
  const [printer, setPrinter] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [again, setAgain] = useState<PrintJob | null>(null);
  const [reason, setReason] = useState(REPRINT_REASONS[0]);
  const [other, setOther] = useState("");
  const [copies, setCopies] = useState("1");
  const rows = jobs.filter((j) => (!printer || j.printerId === printer) && (!kind || j.kind === kind) && (!status || j.status === status));
  const reprintCount = new Map<string, number>();
  for (const r of reprints) { const d = r.data as unknown as ReprintData; reprintCount.set(d.jobId, (reprintCount.get(d.jobId) ?? 0) + 1); }
  const canAgain = (j: PrintJob) => !!(j.data?.length || Object.keys(j.payload ?? {}).length);
  const doAgain = async () => {
    if (!again) return;
    const why = reason === "سبب تاني" ? other.trim() : reason;
    if (!why) return toast({ tone: "error", title: "اكتب السبب" });
    try {
      const n = Math.max(1, Math.min(5, Number(copies) || 1));
      const job = await db.insert("printJobs", { printerId: again.printerId, kind: again.kind, payload: { ...(again.payload ?? {}), reprintOf: again.id }, copies: n, status: "queued", error: null, createdBy: k.staff?.id ?? null, branchId: again.branchId ?? db.branchId, data: again.data ?? null, dedupe: null });
      const data: ReprintData = { jobId: again.id, printerId: again.printerId, kind: again.kind, reason: why, byName: k.staff?.name ?? "", newJobId: job.id, copies: n };
      await db.insert("ccDocs", { kind: "reprint", code: "", name: KIND_LABEL[again.kind], branchId: again.branchId ?? null, memberId: k.staff?.id ?? null, status: "done", date: new Date().toISOString().slice(0, 10), amount: 0, data: data as unknown as Record<string, unknown>, createdBy: k.staff?.id ?? null });
      await db.audit("print.reprint", "printJobs", again.id, { reason: why, copies: n, newJobId: job.id });
      toast({ tone: "success", title: "اتبعتت إعادة الطباعة", description: "واتسجلت في السجل باسمك والسبب." });
      setAgain(null);
    } catch (e) { toast({ tone: "error", title: "تعذرت إعادة الطباعة", description: err(e) }); }
  };
  const cols: Column<PrintJob>[] = [
    { key: "t", header: "الوقت", cell: (j) => <span className="num whitespace-nowrap">{at(j.createdAt)}</span> },
    { key: "k", header: "النوع", cell: (j) => <span>{KIND_LABEL[j.kind]}{(j.payload as { reprintOf?: string })?.reprintOf ? <Badge size="sm" tone="info" className="ms-1">إعادة</Badge> : null}{(j.payload as { fallbackFrom?: string })?.fallbackFrom ? <Badge size="sm" tone="warn" className="ms-1">من {k.name((j.payload as { fallbackFrom: string }).fallbackFrom)}</Badge> : null}</span> },
    { key: "p", header: "الطابعة", cell: (j) => k.name(j.printerId) },
    { key: "c", header: "نسخ", align: "center", hideOnMobile: true, cell: (j) => <span className="num">{j.copies}</span> },
    { key: "s", header: "الحالة", cell: (j) => <span><Badge size="sm" tone={j.status === "done" ? "ok" : j.status === "failed" ? "danger" : "warn"}>{STATUS_LABEL[j.status]}</Badge>{j.error ? <span className="ms-1 text-[12px] text-muted" dir="ltr">{j.error.slice(0, 40)}</span> : null}</span> },
    { key: "b", header: "بواسطة", hideOnMobile: true, cell: (j) => who(j.createdBy) },
    { key: "r", header: "", cell: (j) => <span className="flex items-center justify-end gap-1">{reprintCount.get(j.id) ? <Badge size="sm" tone="neutral">اتعاد {reprintCount.get(j.id)}</Badge> : null}{k.canReprint && j.kind !== "test" ? <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} disabled={!canAgain(j)} title={canAgain(j) ? "إعادة الطباعة" : "اتطبع ومحتواه اتمسح من المحطة. اطبعه من الطلب نفسه"} onClick={() => { setReason(REPRINT_REASONS[0]); setOther(""); setCopies("1"); setAgain(j); }}>إعادة</Button> : null}</span> },
  ];
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const top = reprintsBy(reprints, since);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Select label="الطابعة" className="w-44" value={printer} onChange={(e) => setPrinter(e.target.value)} options={[{ value: "", label: "كل الطابعات" }, ...k.setup.printers.map((p) => ({ value: p.id, label: p.name }))]} />
          <Select label="النوع" className="w-36" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: "", label: "الكل" }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))]} />
          <Select label="الحالة" className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "الكل" }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
        </div>
        {area.export ? <ExportButton file="سجل الطباعة" head={["الوقت", "النوع", "الطابعة", "النسخ", "الحالة", "الخطأ"]} rows={() => rows.map((j) => [at(j.createdAt), KIND_LABEL[j.kind], k.name(j.printerId), j.copies, STATUS_LABEL[j.status], j.error ?? ""])} /> : null}
      </div>
      {top.length ? <Card className="flex flex-wrap items-center gap-2 p-3 text-[13.5px]"><span className="font-semibold">إعادة الطباعة آخر 7 أيام:</span>{top.map((t) => <Badge key={t.name} tone={t.n >= 5 ? "warn" : "neutral"}>{t.name}: <span className="num ms-1">{t.n}</span></Badge>)}</Card> : null}
      {rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(j) => j.id} /></Card> : <Card><EmptyState compact icon={<History />} title="مفيش طباعة" body="كل اللي بيتبعت لمحطة الطباعة بيتسجل هنا." /></Card>}
      <Dialog open={!!again} onClose={() => setAgain(null)} size="sm" title={again ? `إعادة طباعة ${KIND_LABEL[again.kind]}` : ""} description="إعادة الطباعة بتتسجل باسمك وسببها، والمالك يقدر يراجعها." footer={<Button size="lg" block onClick={() => void doAgain()}>اطبع تاني</Button>}>
        <div className="grid gap-3">
          <Select label="السبب" value={reason} onChange={(e) => setReason(e.target.value)} options={REPRINT_REASONS.map((r) => ({ value: r, label: r }))} />
          {reason === "سبب تاني" ? <Input label="اكتب السبب" value={other} onChange={(e) => setOther(e.target.value)} /> : null}
          <Input label="عدد النسخ" inputMode="numeric" dir="ltr" className="num" value={copies} onChange={(e) => setCopies(e.target.value)} />
        </div>
      </Dialog>
    </div>
  );
}

/* ───────── routing ───────── */

function RoutingTab() {
  const k = usePrint();
  const cats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data;
  const [down, setDown] = useState<Set<string>>(new Set());
  const rows = routingTable(k.setup, cats.map((c) => c.id), down);
  const catName = new Map(cats.map((c) => [c.id, c.name.ar]));
  const loops = backupLoops(k.setup);
  const bare = noBackup(k.setup);
  const problems = rows.filter((r) => r.problem);
  const cols: Column<(typeof rows)[number]>[] = [
    { key: "c", header: "فئة المنيو", cell: (r) => <b>{catName.get(r.categoryId)}</b> },
    { key: "p", header: "بتتطبع على", cell: (r) => (r.printers.length ? <span className="flex flex-wrap gap-1">{r.printers.map((p) => <Badge key={p.id} size="sm" tone={down.has(p.id) ? "danger" : "info"}>{p.name}</Badge>)}{r.viaDefault ? <span className="text-[12px] text-muted">(الافتراضية)</span> : null}</span> : <span className="text-muted">—</span>) },
    { key: "f", header: "لو طابعتها وقفت", cell: (r) => <span className="flex flex-wrap gap-1">{r.printers.map((p) => { const to = r.fallback[p.id]; return down.has(p.id) ? (to ? <span key={p.id} className="flex items-center gap-1 text-[13px]"><ArrowLeftRight className="size-3.5" />{to.name}</span> : <Badge key={p.id} size="sm" tone="danger">مفيش بديل</Badge>) : <span key={p.id} className="text-[13px] text-muted">{p.backupId ? `← ${k.name(p.backupId)}` : "من غير بديلة"}</span>; })}</span> },
    { key: "x", header: "", cell: (r) => (r.problem ? <Badge size="sm" tone="danger">{r.problem}</Badge> : null) },
  ];
  return (
    <div className="grid gap-4">
      <Card className="grid gap-2 p-3 text-[14px]">
        <span>فواتير الكاشير: <b>{k.setup.receiptPrinterId ? k.name(k.setup.receiptPrinterId) : "من المتصفح"}</b> · طابعة المطبخ الافتراضية: <b>{k.setup.kitchenDefaultPrinterId ? k.name(k.setup.kitchenDefaultPrinterId) : "—"}</b> · الستيكرات: <b>{k.setup.stickerPrinterId ? k.name(k.setup.stickerPrinterId) : "—"}</b> · طباعة المطبخ: <b>{k.setup.kitchenPrint ? "شغالة" : "مقفولة (شاشة المطبخ بس)"}</b></span>
        <div className="flex flex-wrap items-center gap-2"><span className="text-muted">جرّب لو طابعة وقفت:</span>{k.setup.printers.filter((p) => p.kind !== "label").map((p) => { const on = down.has(p.id); return <button key={p.id} type="button" aria-pressed={on} onClick={() => { const s = new Set(down); if (on) s.delete(p.id); else s.add(p.id); setDown(s); }} className={on ? "rounded-full bg-danger px-2.5 py-1 text-[12.5px] text-white" : "rounded-full border border-line px-2.5 py-1 text-[12.5px]"}>{p.name}{on ? " (واقفة)" : ""}</button>; })}</div>
      </Card>
      {problems.length || bare.length || loops.length ? (
        <Card className="divide-y divide-line">
          {problems.map((r) => <div key={r.categoryId} className="flex items-center gap-2 p-2.5 text-[13.5px]"><AlertTriangle className="size-4 text-danger" />{catName.get(r.categoryId)}: {r.problem}</div>)}
          {bare.length ? <div className="flex items-center gap-2 p-2.5 text-[13.5px]"><AlertTriangle className="size-4 text-warn" />من غير طابعة بديلة: {bare.map((p) => p.name).join("، ")}. حدد البديلة من اعدادات التشغيل ← الطابعات.</div> : null}
          {loops.length ? <div className="flex items-center gap-2 p-2.5 text-[13.5px] text-muted"><ArrowLeftRight className="size-4" />بديل متبادل: {loops.map((id) => k.name(id)).join(" ⇄ ")}. لو الاتنين وقفوا مع بعض الطلبيات هتستنى.</div> : null}
        </Card>
      ) : null}
      {rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(r) => r.categoryId} /></Card> : <Card><EmptyState compact icon={<RouteIcon />} title="مفيش فئات في المنيو" /></Card>}
    </div>
  );
}

/* ───────── stock labels ───────── */

function LabelsTab() {
  const batches = useLive("stockBatches").data;
  const items = useLive("stockItems").data;
  const locations = useLive("storageLocations").data;
  const docs = useLive("ccDocs", { where: { kind: "bin" } }).data;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [copies, setCopies] = useState("1");
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = batches.filter((b) => b.remaining > 0).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 80);
  const qty = (b: (typeof rows)[number]) => { const it = byId.get(b.itemId); return it ? `${num(toLine(b.remaining, it))} ${lineUnit(it).label}` : num(b.remaining); };
  const print = () => void printLotLabels(rows.filter((b) => picked.has(b.id)).map((b) => { const it = byId.get(b.itemId); return { name: it?.name.ar ?? "", sku: it?.sku ?? "", lot: b.lot, received: b.receivedAt, expires: b.expiresOn, qty: qty(b), place: binsOf(b.itemId, docs).map((x) => x.code).join("، ") || (locations.find((l) => l.id === b.locationId)?.name.ar ?? ""), storeType: "" }; }), Number(copies) || 1);
  const cols: Column<(typeof rows)[number]>[] = [
    { key: "s", header: "", cell: (b) => <input type="checkbox" className="size-4" aria-label="اختار" checked={picked.has(b.id)} onChange={(e) => { const s = new Set(picked); if (e.target.checked) s.add(b.id); else s.delete(b.id); setPicked(s); }} /> },
    { key: "i", header: "الصنف", cell: (b) => <b>{byId.get(b.itemId)?.name.ar ?? "—"}</b> },
    { key: "l", header: "الدفعة", cell: (b) => <span dir="ltr" className="num">{b.lot}</span> },
    { key: "q", header: "الكمية", align: "end", cell: (b) => <span className="num">{qty(b)}</span> },
    { key: "e", header: "الصلاحية", cell: (b) => <span className="num">{b.expiresOn ? b.expiresOn.split("-").reverse().join("/") : "—"}</span> },
  ];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <p className="max-w-xl text-[13.5px] text-muted">ملصق لكل دفعة: الاسم، رقم الدفعة، الاستلام والصلاحية والمكان، وQR بيتقري بالموبايل. بيتطبع على طابعة الستيكرات بنفس مقاس ستيكر الصلاحية.</p>
        <div className="flex items-end gap-2">
          <Input label="نسخ لكل دفعة" inputMode="numeric" dir="ltr" className="num" value={copies} onChange={(e) => setCopies(e.target.value)} wrapClassName="w-28" />
          <Button icon={<Tag className="size-4" />} disabled={!picked.size} onClick={print}>اطبع ({picked.size})</Button>
        </div>
      </div>
      {rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(b) => b.id} /></Card> : <Card><EmptyState compact icon={<Tag />} title="مفيش دفعات" /></Card>}
    </div>
  );
}
