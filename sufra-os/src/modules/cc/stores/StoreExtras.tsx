/**
 * المخازن (additions): الصلاحية والدفعات (FEFO + lot labels), أماكن التخزين (shelves / bins), الاستلام والفحص
 * (quality check with temperature), جدولة الجرد والفروقات (stocktake schedule + variance alerts), حدود الطلب (par levels).
 */
import { useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardCheck, PackageSearch, Pencil, Plus, Printer, ShoppingCart, Tag, Thermometer, Trash2, XCircle } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import type { StockItem } from "@/data/inventoryTypes";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, StatTile, Table, Textarea, useToast, type Column } from "@/ui";
import { useArea } from "../useAccess";
import { listsOf, num, toBaseQty, toLine, lineUnit } from "../lib";
import { memberCan } from "../perms";
import { ExportButton } from "../ui";
import { useCc } from "../useCc";
import { fmt } from "../finance/ui";
import {
  binsOf, countVariances, fefoPick, lotRows, planStates, qcCheck, QC_KIND_LABEL, qcKindOf, qcSummary, reorderRows,
  type BinData, type CountPlanData, type ExpiryState, type PlanEvery, type QcData, type QcKind,
} from "./lots";
import { issueFefo, removeBin, saveBin, savePlan, saveQcReceipt } from "./lotsOps";
import { printBinLabels, printLotLabels } from "./LotLabel";

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const d2 = (s: string | null | undefined) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");
const STATE: Record<ExpiryState, { label: string; tone: "danger" | "warn" | "ok" | "neutral" }> = { expired: { label: "منتهي", tone: "danger" }, today: { label: "ينتهي النهارده", tone: "danger" }, soon: { label: "قرب ينتهي", tone: "warn" }, ok: { label: "سليم", tone: "ok" }, none: { label: "من غير تاريخ", tone: "neutral" } };
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function useStoreKit() {
  const cc = useCc();
  const { staff } = useSession();
  const docs = useLive("ccDocs").data;
  const settings = useLive("mfgSettings").data[0];
  const lists = settings ? listsOf(settings) : null;
  const locName = (id: string | null | undefined) => cc.locations.find((l) => l.id === id)?.name.ar ?? "كل المخازن";
  const unitQty = (base: number, item: StockItem | undefined) => (item ? `${num(toLine(base, item))} ${lineUnit(item).label}` : num(base));
  return { cc, staff, docs, lists, locName, unitQty, can: (p: "stores.qc" | "stores.lots") => memberCan(staff, lists, p) };
}

/* ───────── الصلاحية والدفعات ───────── */

export function Lots() {
  const k = useStoreKit();
  const area = useArea();
  const batches = useLive("stockBatches").data;
  const [loc, setLoc] = useState("");
  const [filter, setFilter] = useState<"attention" | "all">("attention");
  const [pick, setPick] = useState(false);
  const t = today();
  const items = k.cc.itemById;
  const rows = useMemo(() => lotRows(batches.filter((b) => (!loc || b.locationId === loc) && k.cc.inView(b.branchId)), items, t), [batches, loc, items, t, k.cc]);
  const shown = filter === "attention" ? rows.filter((r) => r.state !== "ok" && r.state !== "none") : rows;
  const expired = rows.filter((r) => r.state === "expired");
  const soon = rows.filter((r) => r.state === "soon" || r.state === "today");
  const print = (rs: typeof rows) => void printLotLabels(rs.map((r) => { const it = items.get(r.batch.itemId); return { name: it?.name.ar ?? "", sku: it?.sku ?? "", lot: r.batch.lot, received: r.batch.receivedAt, expires: r.batch.expiresOn, qty: k.unitQty(r.batch.remaining, it), place: binsOf(r.batch.itemId, k.docs).map((b) => b.code).join("، ") || k.locName(r.batch.locationId), storeType: "" }; }));
  const cols: Column<(typeof rows)[number]>[] = [
    { key: "i", header: "الصنف", cell: (r) => <b>{items.get(r.batch.itemId)?.name.ar ?? "—"}</b> },
    { key: "lot", header: "الدفعة", cell: (r) => <span dir="ltr" className="num">{r.batch.lot}</span> },
    { key: "w", header: "المخزن · المكان", hideOnMobile: true, cell: (r) => <span>{k.locName(r.batch.locationId)}{binsOf(r.batch.itemId, k.docs).length ? <span className="text-muted"> · {binsOf(r.batch.itemId, k.docs).map((b) => b.code).join("، ")}</span> : null}</span> },
    { key: "q", header: "الباقي", align: "end", cell: (r) => <span className="num">{k.unitQty(r.batch.remaining, items.get(r.batch.itemId))}</span> },
    { key: "r", header: "استلام", hideOnMobile: true, cell: (r) => <span className="num">{d2(r.batch.receivedAt)}</span> },
    { key: "e", header: "الصلاحية", cell: (r) => <span className="num">{d2(r.batch.expiresOn)}{r.left != null ? <span className="text-muted"> ({r.left} يوم)</span> : null}</span> },
    { key: "s", header: "", cell: (r) => <Badge size="sm" tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge> },
    { key: "v", header: "القيمة", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{fmt(r.value)}</span> },
    { key: "x", header: "", cell: (r) => <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} aria-label="اطبع ملصق الدفعة" onClick={() => print([r])} /> },
  ];
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label="دفعات فيها رصيد" value={<span className="num">{rows.length}</span>} icon={<Tag />} />
        <StatTile index={1} label="منتهية الصلاحية" value={<span className="num">{expired.length}</span>} sub={`قيمتها ${fmt(expired.reduce((s, r) => s + r.value, 0))}`} icon={<XCircle />} tone={expired.length ? "danger" : "ok"} />
        <StatTile index={2} label="تنتهي خلال 3 أيام" value={<span className="num">{soon.length}</span>} sub={`قيمتها ${fmt(soon.reduce((s, r) => s + r.value, 0))}`} icon={<AlertTriangle />} tone={soon.length ? "warn" : "ok"} />
        <StatTile index={3} label="قيمة الدفعات" value={<span className="num">{fmt(rows.reduce((s, r) => s + r.value, 0))}</span>} icon={<PackageSearch />} tone="info" />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Select label="المخزن" className="w-48" value={loc} onChange={(e) => setLoc(e.target.value)} options={[{ value: "", label: "كل المخازن" }, ...k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))]} />
          <Segmented size="sm" label="العرض" value={filter} onChange={setFilter} options={[{ value: "attention", label: "المنتهي والقريب" }, { value: "all", label: "كل الدفعات" }]} />
        </div>
        <div className="flex flex-wrap gap-2">
          {area.add && k.can("stores.lots") ? <Button icon={<ClipboardCheck className="size-4" />} onClick={() => setPick(true)}>سحب بالأقدم صلاحية (FEFO)</Button> : null}
          {k.can("stores.lots") && shown.length ? <Button variant="outline" icon={<Printer className="size-4" />} onClick={() => print(shown)}>اطبع ملصقات ({shown.length})</Button> : null}
          <ExportButton file="الدفعات والصلاحية" head={["الصنف", "الدفعة", "المخزن", "الباقي", "الاستلام", "الصلاحية", "الحالة"]} rows={() => shown.map((r) => [items.get(r.batch.itemId)?.name.ar ?? "", r.batch.lot, k.locName(r.batch.locationId), r.batch.remaining, d2(r.batch.receivedAt), d2(r.batch.expiresOn), STATE[r.state].label])} />
        </div>
      </div>
      {shown.length ? <Card className="overflow-hidden"><Table columns={cols} rows={shown} rowKey={(r) => r.batch.id} /></Card> : <Card><EmptyState compact icon={<CheckCircle2 />} title={filter === "attention" ? "مفيش حاجة منتهية أو قربت" : "مفيش دفعات"} body="الدفعات بتتسجل من «الاستلام والفحص» بالـ lot وتاريخ الصلاحية." /></Card>}
      {pick ? <FefoDialog k={k} onClose={() => setPick(false)} /> : null}
    </div>
  );
}

function FefoDialog({ k, onClose }: { k: ReturnType<typeof useStoreKit>; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const batches = useLive("stockBatches").data;
  const [itemId, setItemId] = useState("");
  const [loc, setLoc] = useState(k.cc.viewWarehouses[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const [purpose, setPurpose] = useState("صرف للمطبخ");
  const item = k.cc.itemById.get(itemId);
  const tracked = [...new Set(batches.filter((b) => b.remaining > 0 && (!loc || b.locationId === loc)).map((b) => b.itemId))].map((id) => k.cc.itemById.get(id)).filter((x): x is StockItem => !!x);
  const base = item ? toBaseQty(Number(qty) || 0, item) : 0;
  const plan = item ? fefoPick(batches.filter((b) => b.itemId === itemId && b.locationId === loc), base, today()) : null;
  const go = async () => {
    try { const r = await issueFefo(db, { itemId, locationId: loc, qty: base, purpose, today: today() }, { id: k.staff?.id ?? null, name: k.staff?.name ?? "" }); toast({ tone: r.short ? "warn" : "success", title: "اتسحب من الدفعات", description: r.short ? `ناقص ${k.unitQty(r.short, item)} مالهاش دفعات` : undefined }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر السحب", description: err(e) }); }
  };
  return (
    <Dialog open onClose={onClose} size="md" title="قائمة سحب بالأقدم صلاحية" description="السيستم بيختار الدفعة اللي هتنتهي الأول، والمنتهية ما بتتسحبش." footer={<Button size="lg" block disabled={!plan?.picks.length} onClick={() => void go()}>أكد السحب</Button>}>
      <div className="grid gap-3">
        <Select label="المخزن" value={loc} onChange={(e) => { setLoc(e.target.value); setItemId(""); }} options={k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))} />
        <Select label="الصنف" value={itemId} onChange={(e) => setItemId(e.target.value)} options={[{ value: "", label: "اختر الصنف" }, ...tracked.map((i) => ({ value: i.id, label: i.name.ar }))]} />
        <div className="grid grid-cols-2 gap-3">
          <Input label={`الكمية${item ? ` (${lineUnit(item).label})` : ""}`} inputMode="decimal" dir="ltr" className="num" value={qty} onChange={(e) => setQty(e.target.value)} />
          <Input label="الغرض" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </div>
        {plan && base > 0 ? (
          <Card className="divide-y divide-line">
            {plan.picks.map((p, i) => <div key={p.batch.id} className="flex items-center justify-between p-2.5 text-[14px]"><span><b className="num">{i + 1}.</b> دفعة <span dir="ltr" className="num">{p.batch.lot}</span> · صلاحية <span className="num">{d2(p.batch.expiresOn)}</span>{binsOf(itemId, k.docs)[0] ? <Badge size="sm" className="ms-1">{binsOf(itemId, k.docs)[0].code}</Badge> : null}</span><b className="num">{k.unitQty(p.qty, item)}</b></div>)}
            {plan.short ? <div className="p-2.5 text-[13px] text-warn">ناقص {k.unitQty(plan.short, item)} مالهاش دفعات</div> : null}
            {plan.skippedExpired ? <div className="p-2.5 text-[13px] text-danger">{k.unitQty(plan.skippedExpired, item)} منتهية الصلاحية اتسابت (اتلفها من الحركات المخزنية)</div> : null}
          </Card>
        ) : null}
      </div>
    </Dialog>
  );
}

/* ───────── أماكن التخزين ───────── */

export function Bins() {
  const k = useStoreKit();
  const db = useDb();
  const area = useArea();
  const { toast } = useToast();
  const [edit, setEdit] = useState<CcDoc | "new" | null>(null);
  const [loc, setLoc] = useState("");
  const [find, setFind] = useState("");
  const bins = k.docs.filter((d) => d.kind === "bin" && (!loc || (d.data as unknown as BinData).locationId === loc) && k.cc.inView(d.branchId)).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  const found = find ? k.cc.raws.filter((i) => i.name.ar.includes(find) || i.sku.includes(find)).slice(0, 8) : [];
  const cols: Column<CcDoc>[] = [
    { key: "c", header: "الكود", cell: (b) => <b dir="ltr" className="num">{b.code}</b> },
    { key: "n", header: "الاسم", cell: (b) => b.name || "—" },
    { key: "w", header: "المخزن · المنطقة", cell: (b) => <span>{k.locName((b.data as unknown as BinData).locationId)}{(b.data as unknown as BinData).zone ? <span className="text-muted"> · {(b.data as unknown as BinData).zone}</span> : null}</span> },
    { key: "t", header: "الحرارة", hideOnMobile: true, cell: (b) => (b.data as unknown as BinData).temp || "—" },
    { key: "i", header: "الأصناف", cell: (b) => <span className="text-[13px]">{(b.data as unknown as BinData).itemIds.map((id) => k.cc.itemById.get(id)?.name.ar).filter(Boolean).join("، ") || "—"}</span> },
    {
      key: "x", header: "", cell: (b) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} aria-label={`اطبع ملصق ${b.code}`} onClick={() => void printBinLabels([{ code: b.code, name: b.name, place: k.locName((b.data as unknown as BinData).locationId) }])} />
          {area.edit ? <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} aria-label={`تعديل ${b.code}`} onClick={() => setEdit(b)} /> : null}
          {area.delete ? <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} aria-label={`حذف ${b.code}`} onClick={() => void removeBin(db, b.id).then(() => toast({ tone: "success", title: "اتحذف المكان" }))} /> : null}
        </div>
      ),
    },
  ];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Select label="المخزن" className="w-48" value={loc} onChange={(e) => setLoc(e.target.value)} options={[{ value: "", label: "كل المخازن" }, ...k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))]} />
          <Input label="الصنف ده فين؟" placeholder="اسم الخامة أو الكود" value={find} onChange={(e) => setFind(e.target.value)} wrapClassName="w-56" />
        </div>
        <div className="flex gap-2">
          {area.add ? <Button icon={<Plus className="size-4" />} onClick={() => setEdit("new")}>مكان جديد</Button> : null}
          {bins.length ? <Button variant="outline" icon={<Printer className="size-4" />} onClick={() => void printBinLabels(bins.map((b) => ({ code: b.code, name: b.name, place: k.locName((b.data as unknown as BinData).locationId) })))}>اطبع الملصقات</Button> : null}
        </div>
      </div>
      {found.length ? (
        <Card className="divide-y divide-line">
          {found.map((i) => <div key={i.id} className="flex items-center justify-between p-2.5 text-[14px]"><b>{i.name.ar}</b><span>{binsOf(i.id, k.docs).map((b) => <Badge key={b.id} size="sm" className="ms-1">{b.code} · {k.locName((b.data as unknown as BinData).locationId)}</Badge>)}{!binsOf(i.id, k.docs).length ? <span className="text-muted">مالوش مكان محدد</span> : null}</span></div>)}
        </Card>
      ) : null}
      {bins.length ? <Card className="overflow-hidden"><Table columns={cols} rows={bins} rowKey={(b) => b.id} /></Card> : <Card><EmptyState compact icon={<PackageSearch />} title="مفيش أماكن تخزين" body="قسّم المخزن لأرفف وأماكن (A-01-02) وحدد كل خامة مكانها، عشان السحب والجرد يبقوا أسرع." /></Card>}
      {edit ? <BinDialog k={k} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function BinDialog({ k, row, onClose }: { k: ReturnType<typeof useStoreKit>; row: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const d = row ? (row.data as unknown as BinData) : null;
  const [v, setV] = useState({ code: row?.code ?? "", name: row?.name ?? "", locationId: d?.locationId ?? k.cc.viewWarehouses[0]?.id ?? "", zone: d?.zone ?? "", temp: d?.temp ?? "", note: d?.note ?? "" });
  const [itemIds, setItemIds] = useState<string[]>(d?.itemIds ?? []);
  const loc = k.cc.locations.find((l) => l.id === v.locationId);
  const candidates = k.cc.raws.filter((i) => !loc || k.cc.fits(loc, i));
  const save = async () => {
    try { await saveBin(db, row, { code: v.code, name: v.name, branchId: loc?.branchId ?? null, data: { locationId: v.locationId, zone: v.zone.trim(), temp: v.temp.trim(), itemIds, note: v.note.trim() } }); toast({ tone: "success", title: "اتحفظ المكان" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e) }); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={row ? `تعديل ${row.code}` : "مكان تخزين جديد"} footer={<Button size="lg" block onClick={() => void save()}>حفظ</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="الكود" placeholder="A-01-02" dir="ltr" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} />
          <Input label="الاسم" placeholder="رف الألبان" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          <Select label="المخزن" value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })} options={k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))} />
          <Input label="المنطقة / الممر" value={v.zone} onChange={(e) => setV({ ...v, zone: e.target.value })} />
          <Input label="الحرارة المطلوبة" placeholder="0–4°" value={v.temp} onChange={(e) => setV({ ...v, temp: e.target.value })} />
          <Input label="ملاحظة" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-ink-2">الخامات اللي بتتحط هنا ({itemIds.length})</span>
          <div className="flex max-h-56 flex-wrap gap-1.5 overflow-auto rounded-xl border border-line p-2">
            {candidates.map((i) => { const on = itemIds.includes(i.id); return <button type="button" key={i.id} aria-pressed={on} onClick={() => setItemIds(on ? itemIds.filter((x) => x !== i.id) : [...itemIds, i.id])} className={on ? "rounded-full bg-primary px-2.5 py-1 text-[12.5px] text-on-primary" : "rounded-full border border-line px-2.5 py-1 text-[12.5px]"}>{i.name.ar}</button>; })}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/* ───────── الاستلام والفحص ───────── */

export function QcReceiving() {
  const k = useStoreKit();
  const area = useArea();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<CcDoc | null>(null);
  const list = k.docs.filter((d) => d.kind === "qc-receipt" && k.cc.inView(d.branchId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cols: Column<CcDoc>[] = [
    { key: "no", header: "رقم", cell: (d) => <b className="num">{d.code}</b> },
    { key: "s", header: "المورد", cell: (d) => d.name },
    { key: "w", header: "المخزن", hideOnMobile: true, cell: (d) => k.locName((d.data as unknown as QcData).locationId) },
    { key: "t", header: "حرارة العربية", hideOnMobile: true, cell: (d) => { const t = (d.data as unknown as QcData).vehicleTemp; return t == null ? "—" : <span dir="ltr" className="num">{t}°</span>; } },
    { key: "r", header: "مقبول · مرفوض", align: "center", cell: (d) => { const s = qcSummary((d.data as unknown as QcData).lines); return <span className="num"><span className="text-ok">{s.accepted}</span> · <span className={s.rejected ? "text-danger" : ""}>{s.rejected}</span></span>; } },
    { key: "by", header: "الفاحص", hideOnMobile: true, cell: (d) => (d.data as unknown as QcData).inspectorName },
    { key: "d", header: "التاريخ", cell: (d) => <span className="num">{d2(d.date)}</span> },
    { key: "x", header: "", cell: (d) => <Button size="sm" variant="ghost" onClick={() => setView(d)}>التفاصيل</Button> },
  ];
  const v = view ? (view.data as unknown as QcData) : null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-[13.5px] text-muted">قبل ما البضاعة تدخل المخزن: قيس حرارة المبرد (≤ 5°) والمجمد (≤ −18°)، شوف الصلاحية والشكل، والمقبول بيتسجل دفعة بالـ lot والصلاحية.</p>
        {area.add && k.can("stores.qc") ? <Button icon={<Thermometer className="size-4" />} onClick={() => setOpen(true)}>استلام بفحص</Button> : null}
      </div>
      {list.length ? <Card className="overflow-hidden"><Table columns={cols} rows={list} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<Thermometer />} title="مفيش استلامات بفحص" /></Card>}
      {open ? <QcDialog k={k} onClose={() => setOpen(false)} /> : null}
      <Dialog open={!!view} onClose={() => setView(null)} size="lg" title={view ? `استلام ${view.code}: ${view.name}` : ""}>
        {v ? (
          <div className="grid gap-2">
            {v.lines.map((l, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-2.5 text-[14px]">
                <span><b>{l.name}</b> · <span className="num">{k.unitQty(l.qty, k.cc.itemById.get(l.itemId))}</span> · <span dir="ltr" className="num">{l.lot}</span> · {QC_KIND_LABEL[l.kind]}{l.temp != null ? <span dir="ltr" className="num"> · {l.temp}°</span> : null}</span>
                <span>{l.accepted ? <Badge size="sm" tone="ok">مقبول</Badge> : <Badge size="sm" tone="danger">مرفوض</Badge>}{l.reasons.length ? <span className="ms-1 text-[12.5px] text-muted">{l.reasons.join("، ")}</span> : null}</span>
              </div>
            ))}
            {v.note ? <p className="text-[13.5px] text-muted">{v.note}</p> : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

interface QcRow { itemId: string; qty: string; lot: string; expiresOn: string; temp: string; kind: QcKind; look: "ok" | "bad"; override: boolean | null }

function QcDialog({ k, onClose }: { k: ReturnType<typeof useStoreKit>; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const suppliers = useLive("suppliers").data;
  const [loc, setLoc] = useState(k.cc.viewWarehouses[0]?.id ?? "");
  const [supplierId, setSupplierId] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<QcRow[]>([]);
  const t = today();
  const add = (itemId: string) => { const it = k.cc.itemById.get(itemId); if (!it) return; setRows([...rows, { itemId, qty: "", lot: "", expiresOn: it.shelfLifeDays ? new Date(Date.now() + it.shelfLifeDays * 86_400_000).toISOString().slice(0, 10) : "", temp: "", kind: qcKindOf(k.cc.storeTypeOf(it)), look: "ok", override: null }]); };
  const set = (i: number, p: Partial<QcRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const lineOf = (r: QcRow) => { const it = k.cc.itemById.get(r.itemId)!; return { itemId: r.itemId, name: it.name.ar, qty: toBaseQty(Number(r.qty) || 0, it), unit: it.baseUnit, lot: r.lot, expiresOn: r.expiresOn || null, temp: r.temp.trim() === "" ? null : Number(r.temp), kind: r.kind, look: r.look }; };
  const save = async () => {
    try {
      const sup = suppliers.find((s) => s.id === supplierId);
      const branchId = k.cc.locations.find((l) => l.id === loc)?.branchId ?? k.cc.branchId;
      const overrides = Object.fromEntries(rows.map((r, i) => [i, r.override]).filter(([, v]) => v != null)) as Record<number, boolean>;
      const d = await saveQcReceipt(db, { supplierId: supplierId || null, supplierName: sup?.name.ar ?? "", locationId: loc, vehicleTemp: vehicle.trim() === "" ? null : Number(vehicle), lines: rows.map(lineOf), photos: [], note, inspectorName: k.staff?.name ?? "", branchId, date: t, overrides }, { id: k.staff?.id ?? null, name: k.staff?.name ?? "" });
      const s = qcSummary((d.data as unknown as QcData).lines);
      toast({ tone: s.rejected ? "warn" : "success", title: `اتسجل الاستلام: ${s.accepted} مقبول${s.rejected ? `، ${s.rejected} مرفوض` : ""}` });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e) }); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title="استلام بضاعة بفحص الجودة" footer={<Button size="lg" block disabled={!rows.length} onClick={() => void save()}>حفظ الاستلام</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="المورد" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} options={[{ value: "", label: "اختر المورد" }, ...suppliers.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name.ar }))]} />
          <Select label="المخزن" value={loc} onChange={(e) => setLoc(e.target.value)} options={k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))} />
          <Input label="حرارة عربية النقل °" inputMode="decimal" dir="ltr" className="num" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
        </div>
        <Select label="أضف خامة" value="" onChange={(e) => add(e.target.value)} options={[{ value: "", label: "اختر خامة للإضافة" }, ...k.cc.raws.map((i) => ({ value: i.id, label: i.name.ar }))]} />
        {rows.map((r, i) => {
          const it = k.cc.itemById.get(r.itemId)!;
          const reasons = qcCheck({ ...lineOf(r) }, t);
          const accepted = r.override ?? reasons.length === 0;
          return (
            <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5">
              <div className="flex items-center justify-between gap-2"><b>{it.name.ar}</b><span className="flex items-center gap-1">{accepted ? <Badge size="sm" tone="ok">مقبول</Badge> : <Badge size="sm" tone="danger">مرفوض</Badge>}<Button size="sm" variant="ghost" aria-label="شيل البند" icon={<Trash2 className="size-4" />} onClick={() => setRows(rows.filter((_, j) => j !== i))} /></span></div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Input aria-label="الكمية" placeholder={`الكمية (${lineUnit(it).label})`} inputMode="decimal" dir="ltr" className="num" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} />
                <Input aria-label="رقم الدفعة" placeholder="Lot" dir="ltr" value={r.lot} onChange={(e) => set(i, { lot: e.target.value })} />
                <Input aria-label="الصلاحية" type="date" dir="ltr" value={r.expiresOn} onChange={(e) => set(i, { expiresOn: e.target.value })} />
                <Select aria-label="النوع" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as QcKind })} options={Object.entries(QC_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
                <Input aria-label="الحرارة" placeholder="الحرارة °" inputMode="decimal" dir="ltr" className="num" value={r.temp} onChange={(e) => set(i, { temp: e.target.value })} />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[13px]">
                <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4" checked={r.look === "bad"} onChange={(e) => set(i, { look: e.target.checked ? "bad" : "ok" })} />الشكل أو التغليف مش سليم</label>
                {reasons.length ? <span className="text-danger">{reasons.join("، ")}</span> : null}
                {reasons.length ? <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4" checked={r.override === true} onChange={(e) => set(i, { override: e.target.checked ? true : null })} />اقبله استثناء</label> : null}
              </div>
            </div>
          );
        })}
        <Textarea label="ملاحظات" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}

/* ───────── جدولة الجرد والفروقات ───────── */

export function CountPlans() {
  const k = useStoreKit();
  const area = useArea();
  const navigate = useNavigate();
  const counts = useLive("stockCounts").data;
  const [edit, setEdit] = useState<CcDoc | "new" | null>(null);
  const [days, setDays] = useState("30");
  const t = today();
  const plans = k.docs.filter((d) => d.kind === "count-plan");
  const states = planStates(plans, counts, t);
  const pct = plans.length ? Math.min(...plans.map((p) => (p.data as unknown as CountPlanData).thresholdPct)) : 5;
  const val = plans.length ? Math.min(...plans.map((p) => (p.data as unknown as CountPlanData).thresholdValue)) : 50_000_000;
  const since = new Date(Date.now() - (Number(days) || 30) * 86_400_000).toISOString();
  const variances = countVariances(counts.filter((c) => (c.submittedAt ?? c.startedAt) >= since), { thresholdPct: pct, thresholdValue: val });
  const flagged = variances.filter((v) => v.flagged);
  const pcols: Column<(typeof states)[number]>[] = [
    { key: "n", header: "الجدول", cell: (s) => <b>{s.plan.name}</b> },
    { key: "w", header: "المخزن", cell: (s) => k.locName((s.plan.data as unknown as CountPlanData).locationId) },
    { key: "e", header: "كل", cell: (s) => { const d = s.plan.data as unknown as CountPlanData; return d.every === "daily" ? "يوم" : d.every === "weekly" ? `أسبوع (${WEEKDAYS[d.weekday]})` : `شهر (يوم ${d.monthDay})`; } },
    { key: "l", header: "آخر جرد", cell: (s) => <span className="num">{d2(s.lastDone)}</span> },
    { key: "nx", header: "الجاي", cell: (s) => <span className="num">{d2(s.next)}</span> },
    { key: "s", header: "", cell: (s) => (s.overdue ? <Badge size="sm" tone="danger">متأخر من {d2(s.due)}</Badge> : <Badge size="sm" tone="ok">في معاده</Badge>) },
    { key: "x", header: "", cell: (s) => <div className="flex justify-end gap-1">{s.overdue ? <Button size="sm" icon={<ClipboardCheck className="size-4" />} onClick={() => navigate("/stores/count")}>ابدأ الجرد</Button> : null}{area.edit ? <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} aria-label="تعديل" onClick={() => setEdit(s.plan)} /> : null}</div> },
  ];
  const vcols: Column<(typeof variances)[number]>[] = [
    { key: "i", header: "الخامة", cell: (v) => <b>{k.cc.itemById.get(v.itemId)?.name.ar ?? "—"}</b> },
    { key: "w", header: "المخزن", hideOnMobile: true, cell: (v) => k.locName(v.locationId) },
    { key: "d", header: "يوم الجرد", hideOnMobile: true, cell: (v) => <span className="num">{d2(v.at)}</span> },
    { key: "e", header: "المفروض · المعدود", align: "end", cell: (v) => { const it = k.cc.itemById.get(v.itemId); return <span className="num">{k.unitQty(v.expected, it)} · {k.unitQty(v.counted, it)}</span>; } },
    { key: "p", header: "الفرق %", align: "end", cell: (v) => <span className={v.diff < 0 ? "num text-danger" : "num"}>{v.pct > 0 ? "+" : ""}{v.pct}%</span> },
    { key: "v", header: "قيمة الفرق", align: "end", cell: (v) => <b className={v.value < 0 ? "num text-danger" : "num"}>{fmt(v.value)}</b> },
  ];
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label="جداول الجرد" value={<span className="num">{states.length}</span>} icon={<CalendarClock />} />
        <StatTile index={1} label="جرد متأخر" value={<span className="num">{states.filter((s) => s.overdue).length}</span>} icon={<AlertTriangle />} tone={states.some((s) => s.overdue) ? "danger" : "ok"} />
        <StatTile index={2} label={`فروق فوق الحد (${days} يوم)`} value={<span className="num">{flagged.length}</span>} sub={`حد ${pct}% أو ${fmt(val)}`} icon={<XCircle />} tone={flagged.length ? "warn" : "ok"} />
        <StatTile index={3} label="صافي قيمة الفروق" value={<span className="num">{fmt(variances.reduce((s, v) => s + v.value, 0))}</span>} icon={<ClipboardCheck />} tone="info" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15.5px] font-bold">جداول الجرد</h2>
        {area.add ? <Button icon={<Plus className="size-4" />} onClick={() => setEdit("new")}>جدول جديد</Button> : null}
      </div>
      {states.length ? <Card className="overflow-hidden"><Table columns={pcols} rows={states} rowKey={(s) => s.plan.id} /></Card> : <Card><EmptyState compact icon={<CalendarClock />} title="مفيش جداول جرد" body="مثلاً: جرد يومي للحوم والأسماك، أسبوعي للمبرد يوم السبت، وشهري كامل أول الشهر." /></Card>}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-[15.5px] font-bold">فروق الجرد {flagged.length ? <Badge tone="warn" className="ms-1">{flagged.length} فوق الحد</Badge> : null}</h2>
        <Select label="الفترة" className="w-40" value={days} onChange={(e) => setDays(e.target.value)} options={[{ value: "7", label: "آخر 7 أيام" }, { value: "30", label: "آخر 30 يوم" }, { value: "90", label: "آخر 90 يوم" }]} />
      </div>
      {variances.length ? <Card className="overflow-hidden"><Table columns={vcols} rows={variances.filter((v) => v.diff !== 0)} rowKey={(v) => `${v.countId}${v.itemId}${v.locationId}`} rowClassName={(v) => (v.flagged ? "bg-danger/5" : "")} /></Card> : <Card><EmptyState compact icon={<CheckCircle2 />} title="مفيش جرد في الفترة دي" /></Card>}
      {edit ? <PlanDialog k={k} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function PlanDialog({ k, row, onClose }: { k: ReturnType<typeof useStoreKit>; row: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const d = row ? (row.data as unknown as CountPlanData) : null;
  const [v, setV] = useState({ name: row?.name ?? "", locationId: d?.locationId ?? "", every: (d?.every ?? "weekly") as PlanEvery, weekday: String(d?.weekday ?? 6), monthDay: String(d?.monthDay ?? 1), scope: d?.scope ?? "all", category: d?.category ?? "", topN: String(d?.topN ?? 20), thresholdPct: String(d?.thresholdPct ?? 5), thresholdValue: String((d?.thresholdValue ?? 50_000_000) / 100_000), blind: d?.blind ?? true, active: row ? row.status === "active" : true });
  const save = async () => {
    try {
      const loc = k.cc.locations.find((l) => l.id === v.locationId);
      await savePlan(db, row, { name: v.name, branchId: loc?.branchId ?? null, active: v.active, data: { locationId: v.locationId || null, every: v.every, weekday: Number(v.weekday), monthDay: Number(v.monthDay), scope: v.scope as CountPlanData["scope"], category: v.category, topN: Number(v.topN) || 20, thresholdPct: Number(v.thresholdPct) || 0, thresholdValue: Math.round((Number(v.thresholdValue) || 0) * 100_000), blind: v.blind } });
      toast({ tone: "success", title: "اتحفظ الجدول" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e) }); }
  };
  return (
    <Dialog open onClose={onClose} size="md" title={row ? `تعديل ${row.name}` : "جدول جرد جديد"} footer={<Button size="lg" block onClick={() => void save()}>حفظ</Button>}>
      <div className="grid gap-3">
        <Input label="الاسم" placeholder="جرد أسبوعي للمبرد" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Select label="المخزن" value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })} options={[{ value: "", label: "كل المخازن" }, ...k.cc.viewWarehouses.map((l) => ({ value: l.id, label: l.name.ar }))]} />
          <Select label="كل" value={v.every} onChange={(e) => setV({ ...v, every: e.target.value as PlanEvery })} options={[{ value: "daily", label: "يوم" }, { value: "weekly", label: "أسبوع" }, { value: "monthly", label: "شهر" }]} />
          {v.every === "weekly" ? <Select label="يوم" value={v.weekday} onChange={(e) => setV({ ...v, weekday: e.target.value })} options={WEEKDAYS.map((w, i) => ({ value: String(i), label: w }))} /> : null}
          {v.every === "monthly" ? <Input label="يوم في الشهر" inputMode="numeric" dir="ltr" className="num" value={v.monthDay} onChange={(e) => setV({ ...v, monthDay: e.target.value })} /> : null}
          <Select label="الأصناف" value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value as CountPlanData["scope"] })} options={[{ value: "all", label: "كل الأصناف" }, { value: "category", label: "فئة خام" }, { value: "top", label: "الأغلى قيمة" }]} />
          {v.scope === "category" ? <Select label="الفئة" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} options={[{ value: "", label: "اختر" }, ...(k.lists?.rawCategories ?? []).map((c) => ({ value: c, label: c }))]} /> : null}
          {v.scope === "top" ? <Input label="عدد الأصناف" inputMode="numeric" dir="ltr" className="num" value={v.topN} onChange={(e) => setV({ ...v, topN: e.target.value })} /> : null}
          <Input label="نبّه لو الفرق أكبر من %" inputMode="decimal" dir="ltr" className="num" value={v.thresholdPct} onChange={(e) => setV({ ...v, thresholdPct: e.target.value })} />
          <Input label="أو قيمته أكبر من" inputMode="decimal" dir="ltr" className="num" value={v.thresholdValue} onChange={(e) => setV({ ...v, thresholdValue: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={v.blind} onChange={(e) => setV({ ...v, blind: e.target.checked })} />جرد أعمى (اللي بيعد ما يشوفش الرصيد المفروض)</label>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />شغال</label>
      </div>
    </Dialog>
  );
}

/* ───────── حدود الطلب ───────── */

export function Reorder() {
  const k = useStoreKit();
  const area = useArea();
  const navigate = useNavigate();
  const rows = reorderRows(k.cc.raws, (id) => k.cc.viewOnHand(id), k.cc.viewBranch && k.cc.viewBranch !== "*" ? k.cc.viewBranch : k.cc.branchId);
  const need = rows.filter((r) => r.state === "out" || r.state === "low");
  const LABEL = { out: { t: "خلص", tone: "danger" as const }, low: { t: "تحت حد الطلب", tone: "warn" as const }, over: { t: "فوق الحد الأقصى", tone: "info" as const }, ok: { t: "كويس", tone: "ok" as const } };
  const cols: Column<(typeof rows)[number]>[] = [
    { key: "i", header: "الخامة", cell: (r) => <b>{r.item.name.ar}</b> },
    { key: "q", header: "الموجود", align: "end", cell: (r) => <span className="num">{k.unitQty(r.onHand, r.item)}</span> },
    { key: "m", header: "حد الطلب · المعتاد · الأقصى", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{num(toLine(r.levels.min, r.item))} · {num(toLine(r.levels.par, r.item))} · {num(toLine(r.levels.max, r.item))}</span> },
    { key: "s", header: "المقترح", align: "end", cell: (r) => (r.suggest ? <b className="num">{k.unitQty(r.suggest, r.item)}</b> : "—") },
    { key: "st", header: "", cell: (r) => <Badge size="sm" tone={LABEL[r.state].tone}>{LABEL[r.state].t}</Badge> },
  ];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-[13.5px] text-muted">كل خامة ليها حد طلب ورصيد معتاد وحد أقصى (من كارت الخامة). اللي نزل تحت حد الطلب بيتقترح يتطلب لحد المعتاد من غير ما يعدي الأقصى.</p>
        {area.add && need.length ? <Button icon={<ShoppingCart className="size-4" />} onClick={() => navigate("/stores/purchase", { state: { suggest: need.map((r) => ({ itemId: r.item.id, qty: toLine(r.suggest, r.item) })) } })}>طلب شراء بالمقترح ({need.length})</Button> : null}
      </div>
      {rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(r) => r.item.id} /></Card> : <Card><EmptyState compact icon={<ShoppingCart />} title="مفيش حدود طلب متحددة" body="حدد حد الطلب والرصيد المعتاد في كارت كل خامة." /></Card>}
    </div>
  );
}
