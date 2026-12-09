/**
 * قراءة منيو بالذكاء الاصطناعي (/menu/scan): صور أو PDF أو رابط ← Claude يقرا المنيو ← جدول مراجعة قابل للتعديل
 * (الاسم بالعربي والإنجليزي، السعر، الأحجام والإضافات، الفئة) ← كشف الأصناف المكررة مع المنيو الحالي ← استيراد مع تراجع.
 * مفيش حاجة بتتكتب في المنيو قبل ما المراجع يدوس «استيراد».
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, Camera, CheckCircle2, FileText, ImagePlus, Link2, RotateCcw, ScanLine, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useViewBranch } from "@/auth/viewBranch";
import { useDb, useLive } from "@/data/hooks";
import type { MenuItem } from "@/data/types";
import { cn } from "@/lib/cn";
import { UNITS_PER_MAJOR } from "@/lib/money";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner, Textarea, useToast } from "@/ui";
import { AreaGate, useArea } from "../../useAccess";
import { listsOf } from "../../lib";
import { branchMenu, mainBranchOf } from "../menuBranch";
import { needsKey, prepareFiles, readKey, readWithAi, saveKey, ScanError } from "./client";
import { applyImport, priceOf, problems, SAMPLE_MENU, toReview, undoImport, type ReviewRow, type ReviewState, type RowAction, type UndoLog } from "./importPlan";
import type { MenuExtraction } from "./schema";

export default function ScanPage() {
  return <AreaGate id="menu"><Body /></AreaGate>;
}

const egp = (u: number) => (u / UNITS_PER_MAJOR).toLocaleString("en", { maximumFractionDigits: 2 });
const ACTIONS: { value: RowAction; label: string }[] = [{ value: "new", label: "جديد" }, { value: "update", label: "تحديث الموجود" }, { value: "skip", label: "تخطي" }];
const CONF: Record<ReviewRow["confidence"], { tone: "ok" | "warn" | "danger"; label: string }> = { high: { tone: "ok", label: "واضح" }, medium: { tone: "warn", label: "راجعه" }, low: { tone: "danger", label: "مش واضح" } };

function Body() {
  const db = useDb();
  const nav = useNavigate();
  const { toast } = useToast();
  const { can, branchId: working } = useSession();
  const area = useArea();
  const allowed = can("menu.edit") && area.edit && area.add;
  // the same branch menu the menu screen shows
  const vb = useViewBranch();
  const branches = useLive("branches").data;
  const tills = branches.filter((b) => !b.isCentral);
  const main = mainBranchOf(branches);
  const mb = [vb.value, working, main].find((id) => !!id && tills.some((b) => b.id === id)) ?? main;
  const catsAll = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data;
  const itemsLive = useLive("menuItems", { orderBy: [{ field: "sort" }] }).data;
  const deleted = listsOf(useLive("mfgSettings").data[0]).deletedItems;
  const itemsAll = useMemo(() => { const gone = new Set(deleted ?? []); return itemsLive.filter((i) => !gone.has(i.id)); }, [itemsLive, deleted]);
  const menu = useMemo(() => branchMenu({ cats: catsAll, items: itemsAll, groups: [], mods: [] }, mb, main), [catsAll, itemsAll, mb, main]);

  const [files, setFiles] = useState<File[]>([]);
  const [url, setUrl] = useState("");
  const [hint, setHint] = useState("");
  const [key, setKey] = useState(readKey);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(0);
  const [error, setError] = useState<ScanError | null>(null);
  const [scan, setScan] = useState<{ x: MenuExtraction; model: string; warnings: string[] } | null>(null);
  const [st, setSt] = useState<ReviewState | null>(null);
  const [importing, setImporting] = useState(false);
  const [done, setDone] = useState<UndoLog | null>(null);
  const [undoing, setUndoing] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    // copied now: the input is cleared right after, which empties its live FileList
    const picked = Array.from(list);
    setFiles((f) => [...f, ...picked].slice(0, 10));
    setError(null);
  };
  const begin = (x: MenuExtraction, model: string, warnings: string[]) => {
    setScan({ x, model, warnings });
    setSt(toReview(x, menu));
    setDone(null);
  };
  const read = async () => {
    setError(null);
    setBusy(true);
    setStarted(Date.now());
    abort.current = new AbortController();
    try {
      if (needsKey(db)) saveKey(key.trim());
      const parts = await prepareFiles(files);
      const r = await readWithAi<MenuExtraction>(db, "menu-read", { files: parts, url: url.trim(), hint }, abort.current.signal);
      begin(r.result, r.model, r.warnings);
    } catch (e) {
      setError(e instanceof ScanError ? e : new ScanError("error", String((e as Error)?.message ?? e), ""));
    } finally {
      setBusy(false);
    }
  };
  const doImport = async () => {
    if (!st) return;
    setImporting(true);
    try {
      const log = await applyImport(db, st, { cats: menu.cats, items: menu.items }, mb);
      setDone(log);
      toast({ tone: "success", title: "اتضاف للمنيو", description: `${log.counts.added} صنف جديد، ${log.counts.updated} اتحدث`, duration: 9000, action: { label: "تراجع", onClick: () => void undo(log) } });
    } catch (e) {
      const log = (e as Error & { log?: UndoLog }).log;
      if (log && (log.inserted.length || log.updated.length)) setDone(log);
      toast({ tone: "error", title: "الاستيراد وقف في النص", description: `${String((e as Error)?.message ?? e)} — تقدر تتراجع عن اللي اتكتب` });
    } finally {
      setImporting(false);
    }
  };
  const undo = async (log: UndoLog | null = done) => {
    if (!log) return;
    setUndoing(true);
    try {
      await undoImport(db, log);
      setDone(null);
      toast({ tone: "success", title: "اتلغى الاستيراد", description: "المنيو رجع زي ما كان" });
    } catch (e) {
      toast({ tone: "error", title: "تعذّر التراجع", description: String((e as Error)?.message ?? e) });
    } finally {
      setUndoing(false);
    }
  };

  if (!allowed) return <Card><EmptyState icon={<ScanLine />} title="قراءة المنيو للي بيعدّل المنيو بس" body="محتاج صلاحية تعديل وإضافة في المنيو." /></Card>;

  return (
    <div className="grid gap-4">
      <PageHeader icon={<ScanLine />} kicker="المنيو" title="قراءة منيو بالذكاء الاصطناعي" subtitle="صوّر المنيو أو ارفع PDF أو حط رابط، راجع الأصناف، وبعدين ضيفها للمنيو"
        actions={<Button variant="ghost" icon={<ArrowRight className="rtl:rotate-0 ltr:rotate-180" />} onClick={() => nav("/menu")}>رجوع للمنيو</Button>} />

      {!st ? (
        <Card className="grid gap-4 p-4 sm:p-5">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
            className="grid place-items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-surface-2/50 px-4 py-8 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary [&_svg]:size-7"><Sparkles /></span>
            <div>
              <p className="text-[16px] font-bold">اسحب صور المنيو أو ملف PDF هنا</p>
              <p className="mt-1 text-[13.5px] text-muted">لحد 10 صفحات في المرة · JPG / PNG / WebP / PDF · الصور بتتصغّر تلقائي قبل الرفع</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button icon={<ImagePlus />} onClick={() => pick.current?.click()}>اختار ملفات</Button>
              <Button variant="outline" icon={<Camera />} onClick={() => cam.current?.click()}>صوّر بالكاميرا</Button>
            </div>
            <input ref={pick} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </div>
          {files.length ? (
            <div className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="inline-flex h-10 max-w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 text-[13.5px]">
                  {f.type === "application/pdf" ? <FileText className="size-4 text-danger" /> : <ImagePlus className="size-4 text-primary" />}
                  <span className="truncate">صفحة {i + 1}: {f.name}</span>
                  <span className="num text-muted" dir="ltr">{Math.round(f.size / 1024)}KB</span>
                  <button type="button" aria-label="شيل الملف" className="grid size-7 place-items-center rounded-lg hover:bg-surface-2" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><X className="size-4" /></button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 lg:grid-cols-2">
            <Input label="أو رابط المنيو" icon={<Link2 />} dir="ltr" placeholder="https://…/menu.pdf" value={url} onChange={(e) => setUrl(e.target.value)} hint="صفحة منيو أونلاين أو صورة أو PDF منشور" />
            <Textarea label="ملاحظة للقراءة (اختياري)" rows={2} value={hint} onChange={(e) => setHint(e.target.value)} placeholder="مثلاً: الأسعار شاملة الضريبة، الصفحة الأخيرة عروض" />
          </div>
          {needsKey(db) ? (
            <Input label="مفتاح خدمة سُفرة (SUFRA_API_KEY)" type="password" dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} hint="النسخة دي شغالة من غير Supabase: السيرفر بيطلب المفتاح ده. بيتحفظ على الجهاز ده بس." />
          ) : null}
          {error ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3 py-2.5 text-[14px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <div className="grid gap-0.5"><b>{error.ar}</b>{error.en ? <span className="text-[12.5px] text-muted" dir="ltr">{error.en}</span> : null}</div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" icon={<Sparkles />} onClick={() => begin(SAMPLE_MENU, "sample", [])}>جرّب بمنيو مثال</Button>
            <div className="flex items-center gap-2">
              {busy ? <><Elapsed from={started} /><Button variant="ghost" onClick={() => abort.current?.abort()}>إلغاء</Button></> : null}
              <Button size="lg" icon={busy ? <Spinner /> : <ScanLine />} disabled={busy || (!files.length && !url.trim())} onClick={() => void read()}>{busy ? "بيقرا المنيو…" : "اقرا المنيو"}</Button>
            </div>
          </div>
        </Card>
      ) : (
        <Review st={st} setSt={setSt} scan={scan!} menuItems={menu.items} cats={menu.cats.map((c) => ({ id: c.id, name: c.name.ar }))} importing={importing} done={done} undoing={undoing}
          onImport={() => void doImport()} onUndo={() => void undo()} onRestart={() => { setSt(null); setScan(null); setDone(null); }} onOpenMenu={() => nav("/menu")} />
      )}
    </div>
  );
}

function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span className="num text-[13px] text-muted" dir="ltr">{Math.max(0, Math.round((now - from) / 1000))}s</span>;
}

function Review({ st, setSt, scan, menuItems, cats, importing, done, undoing, onImport, onUndo, onRestart, onOpenMenu }: {
  st: ReviewState; setSt: (s: ReviewState) => void; scan: { x: MenuExtraction; model: string; warnings: string[] }; menuItems: MenuItem[]; cats: { id: string; name: string }[];
  importing: boolean; done: UndoLog | null; undoing: boolean; onImport: () => void; onUndo: () => void; onRestart: () => void; onOpenMenu: () => void;
}) {
  const setRow = (key: string, p: Partial<ReviewRow>) => setSt({ ...st, rows: st.rows.map((r) => (r.key === key ? { ...r, ...p } : r)) });
  const count = (a: RowAction) => st.rows.filter((r) => r.action === a).length;
  const low = st.rows.filter((r) => r.confidence === "low" && r.action !== "skip").length;
  const issues = problems(st);
  const itemName = (id: string | null) => menuItems.find((i) => i.id === id);
  const catOptions = [{ value: "new", label: "فئة جديدة بنفس الاسم" }, ...cats.map((c) => ({ value: `existing:${c.id}`, label: `في: ${c.name}` }))];
  const warnings = [...scan.x.warnings, ...scan.warnings];
  if (done) {
    return (
      <Card className="grid place-items-center gap-3 p-8 text-center">
        <CheckCircle2 className="size-12 text-ok" />
        <h2 className="text-[20px] font-bold">اتضافت للمنيو</h2>
        <p className="text-[14.5px] text-muted">{done.counts.added} صنف جديد · {done.counts.updated} صنف اتحدث سعره · {done.counts.categories} فئة جديدة · {done.counts.groups} مجموعة خيارات</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={onOpenMenu}>افتح المنيو</Button>
          <Button variant="danger-soft" icon={<Undo2 />} loading={undoing} onClick={onUndo}>تراجع عن الاستيراد</Button>
          <Button variant="ghost" icon={<RotateCcw />} onClick={onRestart}>اقرا منيو تاني</Button>
        </div>
      </Card>
    );
  }
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["جديد", count("new"), "text-primary"], ["تحديث الموجود", count("update"), "text-brass"], ["تخطي", count("skip"), "text-muted"], ["محتاج مراجعة", low, low ? "text-danger" : "text-muted"]].map(([l, v, c]) => (
          <Card key={l as string} className="p-3"><div className="text-[12.5px] text-muted">{l}</div><div className={cn("num text-[22px] font-bold", c as string)}>{v}</div></Card>
        ))}
      </div>
      {warnings.length ? (
        <Card className="grid gap-1 border-warn/50 bg-warn-soft p-3 text-[13.5px]">
          {warnings.map((w, i) => <div key={i} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" /><span>{w}</span></div>)}
        </Card>
      ) : null}

      <Card className="grid gap-3 p-4">
        <h3 className="text-[15px] font-bold">الفئات</h3>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {st.cats.map((c, i) => (
            <div key={i} className="grid gap-1.5 rounded-xl border border-line p-3">
              <div className="flex items-center justify-between gap-2"><b className="truncate">{c.name.ar}</b><span className="truncate text-[12.5px] text-muted" dir="ltr">{c.name.en}</span></div>
              <Select aria-label={`فئة ${c.name.ar}`} value={c.target} onChange={(e) => setSt({ ...st, cats: st.cats.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)) })} options={catOptions} />
              <span className="text-[12px] text-muted">{st.rows.filter((r) => r.scanCat === i && r.action === "new").length} صنف جديد</span>
            </div>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="hidden grid-cols-[150px_minmax(0,1.3fr)_minmax(0,1.1fr)_110px_minmax(0,1fr)_96px] gap-2 border-b border-line bg-surface-2/60 px-3 py-2 text-[12.5px] font-semibold text-muted lg:grid">
          <span>الإجراء</span><span>الاسم بالعربي</span><span>الاسم بالإنجليزي</span><span>السعر (ج.م)</span><span>الأحجام والإضافات</span><span>القراءة</span>
        </div>
        {st.rows.map((r) => {
          const dup = itemName(r.dupOf);
          const repeat = r.repeatOf ? st.rows.find((x) => x.key === r.repeatOf) : null;
          return (
            <div key={r.key} className={cn("grid gap-2 border-b border-line/60 px-3 py-3 lg:grid-cols-[150px_minmax(0,1.3fr)_minmax(0,1.1fr)_110px_minmax(0,1fr)_96px] lg:items-start", r.action === "skip" && "opacity-60")}>
              <div className="flex items-center justify-between gap-2 lg:block">
                <span className="text-[12px] text-muted lg:hidden">{st.cats[r.scanCat]?.name.ar}</span>
                <Select aria-label={`إجراء ${r.nameAr}`} value={r.action} onChange={(e) => setRow(r.key, { action: e.target.value as RowAction })} options={ACTIONS.filter((a) => a.value !== "update" || r.dupOf)} />
              </div>
              <div className="grid gap-1">
                <Input aria-label="الاسم بالعربي" value={r.nameAr} onChange={(e) => setRow(r.key, { nameAr: e.target.value })} />
                {dup ? <span className="text-[12px] text-brass">موجود في المنيو: «{dup.name.ar}» بسعر {egp(dup.price)}{r.dupScore < 1 ? ` · تشابه ${Math.round(r.dupScore * 100)}%` : ""}</span> : null}
                {repeat ? <span className="text-[12px] text-muted">مكرر في القراءة (زي «{repeat.nameAr}»)</span> : null}
              </div>
              <Input aria-label="الاسم بالإنجليزي" dir="ltr" value={r.nameEn} onChange={(e) => setRow(r.key, { nameEn: e.target.value })} />
              <Input aria-label="السعر" dir="ltr" inputMode="decimal" className="num" value={r.price === null ? "" : String(r.price)} error={r.action !== "skip" && priceOf(r) <= 0 ? "السعر؟" : undefined}
                onChange={(e) => { const n = Number(e.target.value.replace(/[^\d.]/g, "")); setRow(r.key, { price: e.target.value.trim() === "" || !Number.isFinite(n) ? null : n, sizes: r.sizes.length > 1 ? [] : r.sizes }); }} />
              <div className="flex flex-wrap items-center gap-1 text-[12.5px]">
                {r.sizes.length > 1 ? <Badge size="sm" tone="primary">{r.sizes.map((s) => `${s.nameAr} ${s.price}`).join(" · ")}</Badge> : null}
                {r.modifiers.map((g, gi) => <Badge key={gi} size="sm" tone="neutral">{g.groupAr}: {g.options.length}</Badge>)}
                {r.tags.map((t) => <Badge key={t} size="sm" tone="info">{TAG[t]}</Badge>)}
                {r.descAr || r.notes ? <span className="w-full truncate text-muted">{[r.descAr, r.notes].filter(Boolean).join(" — ")}</span> : null}
                {r.sizes.length > 1 || r.modifiers.length ? (
                  <button type="button" className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-muted hover:bg-surface-2" onClick={() => setRow(r.key, { sizes: [], modifiers: [] })} title="شيل الأحجام والإضافات"><Trash2 className="size-3.5" /></button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Badge size="sm" tone={CONF[r.confidence].tone}>{CONF[r.confidence].label}</Badge>
                {r.page ? <span className="text-[12px] text-muted">ص {r.page}</span> : null}
              </div>
            </div>
          );
        })}
      </Card>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface/95 px-3 py-3 shadow-sf backdrop-blur">
        <div className="text-[13.5px]">
          {issues.length ? <span className="font-semibold text-danger">{issues.join(" · ")}</span> : <span>جاهز: <b className="num">{count("new")}</b> جديد و<b className="num">{count("update")}</b> تحديث{scan.model ? <span className="text-muted" dir="ltr"> · {scan.model}</span> : null}</span>}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" icon={<RotateCcw />} onClick={onRestart}>من الأول</Button>
          <Button loading={importing} disabled={!!issues.length} icon={<CheckCircle2 />} onClick={onImport}>استيراد للمنيو</Button>
        </div>
      </div>
    </div>
  );
}

const TAG: Record<string, string> = { spicy: "حار", veg: "نباتي", new: "جديد", popular: "مشهور", chef: "اختيار الشيف", kids: "أطفال", gluten_free: "خالي من الجلوتين" };
