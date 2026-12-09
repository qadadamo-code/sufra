/**
 * «مسح فاتورة مورد» in purchasing: a photo / PDF of the supplier's invoice → Claude reads supplier, date, lines, VAT and total
 * → the reviewer matches the supplier and each line to a raw material → the normal purchase-invoice dialog opens prefilled.
 * Posting stays manual (the invoice dialog's «حفظ وترحيل»): this dialog never writes to the books.
 */
import { useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera, FileText, ImagePlus, ScanLine, Sparkles, X } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { FinDoc } from "@/data/financeTypes";
import { Badge, Button, Dialog, Input, Select, Spinner } from "@/ui";
import { needsKey, prepareFiles, readKey, readWithAi, saveKey, shrinkImage, ScanError } from "./client";
import { prefillTotals, SAMPLE_RECEIPT, toPrefill, type ReceiptPrefill } from "./receipt";
import type { ReceiptExtraction } from "./schema";

const today = () => new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
const n2 = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });

async function dataUrl(f: File): Promise<string | null> {
  if (!f.type.startsWith("image/")) return null;
  const b = await shrinkImage(f, 1400, 0.72);
  return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(null); r.readAsDataURL(b); });
}

export function ReceiptScanDialog({ suppliers, onClose, onReady }: { suppliers: FinDoc[]; onClose: () => void; onReady: (p: ReceiptPrefill) => void }) {
  const db = useDb();
  const items = useLive("stockItems").data;
  const [files, setFiles] = useState<File[]>([]);
  const [key, setKey] = useState(readKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ScanError | null>(null);
  const [p, setP] = useState<ReceiptPrefill | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const itemOptions = useMemo(() => [{ value: "", label: "اختار الخامة" }, ...items.filter((i) => i.active !== false).sort((a, b) => a.name.ar.localeCompare(b.name.ar, "ar")).map((i) => ({ value: i.id, label: i.name.ar }))], [items]);
  const supOptions = [{ value: "", label: "اختار المورد" }, ...suppliers.filter((s) => s.status === "active").map((s) => ({ value: s.id, label: s.name }))];
  const start = (x: ReceiptExtraction, attachments: { name: string; url: string }[]) => setP(toPrefill(x, { suppliers, items, today: today(), attachments }));
  const read = async () => {
    setBusy(true);
    setError(null);
    try {
      if (needsKey(db)) saveKey(key.trim());
      const parts = await prepareFiles(files);
      const r = await readWithAi<ReceiptExtraction>(db, "receipt-read", { files: parts });
      const shots = (await Promise.all(files.slice(0, 3).map(async (f) => ({ name: f.name, url: await dataUrl(f) })))).filter((a): a is { name: string; url: string } => !!a.url);
      start(r.result, shots);
    } catch (e) {
      setError(e instanceof ScanError ? e : new ScanError("error", String((e as Error)?.message ?? e), ""));
    } finally {
      setBusy(false);
    }
  };
  const setLine = (i: number, patch: Partial<ReceiptPrefill["lines"][number]>) => p && setP({ ...p, lines: p.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const unmatched = p ? p.lines.filter((l) => !l.itemId).length : 0;
  const t = p ? prefillTotals(p) : null;
  const off = p && t && p.printed.total !== null && Math.abs(t.total - p.printed.total) > 1;

  return (
    <Dialog open onClose={onClose} size="xl" title="مسح فاتورة مورد بالذكاء الاصطناعي" description="صوّر فاتورة المورد: بنطلع المورد والتاريخ والبنود والضريبة، وانت تراجع قبل الترحيل"
      footer={p ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="me-auto text-[13px]">{unmatched ? <b className="text-danger">{unmatched} بند من غير خامة</b> : "كل البنود مربوطة"}{t ? <> · الإجمالي <b className="num" dir="ltr">{n2(t.total)}</b>{p.printed.total !== null ? <> (المطبوع <span className="num" dir="ltr">{n2(p.printed.total)}</span>)</> : null}</> : null}</span>
          <Button variant="ghost" onClick={() => setP(null)}>صورة تانية</Button>
          <Button icon={<FileText />} onClick={() => onReady(p)}>افتح فاتورة الشراء للمراجعة</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" icon={<Sparkles />} onClick={() => start(SAMPLE_RECEIPT, [])}>جرّب بفاتورة مثال</Button>
          <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button icon={busy ? <Spinner /> : <ScanLine />} disabled={busy || !files.length} onClick={() => void read()}>{busy ? "بيقرا الفاتورة…" : "اقرا الفاتورة"}</Button></div>
        </div>
      )}>
      {!p ? (
        <div className="grid gap-3">
          <div className="grid place-items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-surface-2/50 px-4 py-7 text-center" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles(Array.from(e.dataTransfer.files).slice(0, 4)); }}>
            <p className="text-[15px] font-bold">صورة أو PDF لفاتورة المورد</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button icon={<ImagePlus />} onClick={() => pick.current?.click()}>اختار ملف</Button>
              <Button variant="outline" icon={<Camera />} onClick={() => cam.current?.click()}>صوّر الفاتورة</Button>
            </div>
            <input ref={pick} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => { setFiles(Array.from(e.target.files ?? []).slice(0, 4)); e.target.value = ""; }} />
            <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { setFiles(Array.from(e.target.files ?? []).slice(0, 1)); e.target.value = ""; }} />
          </div>
          {files.map((f, i) => <span key={i} className="inline-flex items-center gap-2 text-[13.5px]"><FileText className="size-4 text-muted" />{f.name}<button type="button" aria-label="شيل" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="size-4" /></button></span>)}
          {needsKey(db) ? <Input label="مفتاح خدمة سُفرة (SUFRA_API_KEY)" type="password" dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} /> : null}
          {error ? <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3 py-2.5 text-[14px]"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" /><b>{error.ar}</b></div> : null}
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="المورد" value={p.supplierId} onChange={(e) => setP({ ...p, supplierId: e.target.value })} options={supOptions} hint={p.supplierName && !p.supplierId ? `مكتوب في الفاتورة: «${p.supplierName}» — ضيفه كمورد لو مش موجود` : undefined} />
            <Input label="تاريخ الفاتورة" type="date" dir="ltr" value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })} />
            <Input label="رقم فاتورة المورد" dir="ltr" value={p.invoiceNo} onChange={(e) => setP({ ...p, invoiceNo: e.target.value })} />
          </div>
          {off ? <div className="flex items-center gap-2 rounded-xl border border-warn/50 bg-warn-soft px-3 py-2 text-[13.5px]"><AlertTriangle className="size-4 text-warning" />مجموع البنود مش زي الإجمالي المطبوع — راجع الكميات والأسعار</div> : null}
          <div className="grid gap-2">
            {p.lines.map((l, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_90px_110px_80px] sm:items-end">
                <div className="grid gap-1 text-[13.5px]"><span className="text-muted">في الفاتورة</span><b className="truncate">{l.memo}</b>{l.matchedBy === "similar" ? <Badge size="sm" tone="warn">ربط بالتشابه — اتأكد</Badge> : null}</div>
                <Select label="الخامة" value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value, matchedBy: null })} options={itemOptions} error={!l.itemId ? "اختار" : undefined} />
                <Input label="الكمية" dir="ltr" inputMode="decimal" className="num" value={String(l.qty)} onChange={(e) => setLine(i, { qty: Number(e.target.value) || 0 })} />
                <Input label="سعر الوحدة" dir="ltr" inputMode="decimal" className="num" value={String(l.price)} onChange={(e) => setLine(i, { price: Number(e.target.value) || 0 })} />
                <Input label="ضريبة %" dir="ltr" inputMode="decimal" className="num" value={String(l.vat)} onChange={(e) => setLine(i, { vat: Number(e.target.value) || 0 })} />
              </div>
            ))}
          </div>
          <p className="text-[12.5px] text-muted">الفاتورة بتتفتح في شاشة فاتورة الشراء العادية: تراجع وتعدّل وتدوس «حفظ وترحيل» بنفسك. مفيش ترحيل تلقائي.</p>
        </div>
      )}
    </Dialog>
  );
}
