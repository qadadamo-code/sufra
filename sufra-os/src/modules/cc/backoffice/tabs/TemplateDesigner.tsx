/**
 * مصمم القوالب: drag blocks from the palette onto the paper, drag them to reorder, edit their text in place. The preview
 * is drawn at the chosen printer's paper width (58 / 80 mm), and each printer keeps its own width. Every block also has
 * move up / down / remove buttons, so the designer works with a keyboard and on a phone where drag-and-drop does not.
 */
import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, GripVertical, Image, LayoutTemplate, Minus, Plus, QrCode, Receipt, Save, ScrollText, Sigma, TextCursorInput, Trash2, Type, Undo2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { Badge, Button, Input, Segmented, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { cn } from "@/lib/cn";
import type { PrintTemplate, Printer, TemplateBlock } from "@/data/backOfficeTypes";
import { useArea } from "../../useAccess";
import { useBo } from "../live";
import { savePrinter, saveTemplate } from "../ops";
import { charsPerLine, renderTemplate, templateIssues, type TemplateData } from "../printing";

type Kind = TemplateBlock["t"];
const PALETTE: { t: Kind; label: string; icon: ReactNode; make: () => TemplateBlock }[] = [
  { t: "header", label: "رأس الفاتورة", icon: <Receipt />, make: () => ({ t: "header" }) },
  { t: "logo", label: "الشعار", icon: <Image />, make: () => ({ t: "logo" }) },
  { t: "items", label: "جدول الأصناف", icon: <ScrollText />, make: () => ({ t: "items" }) },
  { t: "totals", label: "الإجماليات", icon: <Sigma />, make: () => ({ t: "totals" }) },
  { t: "qr", label: "QR", icon: <QrCode />, make: () => ({ t: "qr", field: "eta" }) },
  { t: "footer", label: "التذييل", icon: <LayoutTemplate />, make: () => ({ t: "footer", text: "شكراً لزيارتكم" }) },
  { t: "text", label: "نص حر", icon: <Type />, make: () => ({ t: "text", text: "نص", align: "center" }) },
  { t: "field", label: "حقل", icon: <TextCursorInput />, make: () => ({ t: "field", label: "رقم الفاتورة", field: "number" }) },
  { t: "line", label: "خط فاصل", icon: <Minus />, make: () => ({ t: "line" }) },
];
const LABEL = Object.fromEntries(PALETTE.map((p) => [p.t, p.label])) as Record<Kind, string>;
LABEL.barcode = "باركود";
const FIELDS: { value: string; label: string }[] = [
  { value: "number", label: "رقم الفاتورة" }, { value: "date", label: "التاريخ" }, { value: "order", label: "رقم الطلب" }, { value: "table", label: "الترابيزة" },
  { value: "station", label: "المحطة" }, { value: "cashier", label: "الكاشير" }, { value: "lot", label: "الدفعة" }, { value: "made", label: "الإنتاج" }, { value: "expiresAt", label: "الصلاحية" },
];
const QR = { eta: "الفاتورة الإلكترونية", feedback: "رأيك يهمنا", menu: "المنيو" } as const;
const NEW_BLOCKS: TemplateBlock[] = [{ t: "logo" }, { t: "header" }, { t: "line" }, { t: "items" }, { t: "line" }, { t: "totals" }, { t: "qr", field: "eta" }, { t: "footer", text: "شكراً لزيارتكم" }];
const MIME_NEW = "application/x-sufra-block", MIME_MOVE = "application/x-sufra-block-index";

export function TemplateDesigner() {
  const { d, rows, db } = useBo();
  const { restaurant } = useSession();
  const area = useArea();
  const { toast } = useToast();
  const templates = d.set.templates;
  const [tplId, setTplId] = useState<string | null>(null);
  // the draft is the template being edited (cleared on save, on «تراجع» and when another template is picked)
  const [draft, setDraft] = useState<PrintTemplate | null>(null);
  const saved = templates.find((x) => x.id === (draft?.id ?? tplId)) ?? (draft ? null : templates[0] ?? null);
  const t = draft ?? saved;
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const printers = d.set.printers.filter((p) => !t || p.kind === t.kind);
  const [prId, setPrId] = useState<string | null>(null);
  const printer = printers.find((p) => p.id === prId) ?? printers[0] ?? null;
  const width: 58 | 80 = printer?.width ?? t?.width ?? 80;
  const [over, setOver] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const edit = (f: (b: TemplateBlock[]) => TemplateBlock[]) => t && setDraft({ ...t, blocks: f([...t.blocks]) });
  const insert = (at: number, b: TemplateBlock) => edit((bs) => { bs.splice(at, 0, b); return bs; });
  const move = (from: number, to: number) => edit((bs) => { if (to < 0 || to >= bs.length + 1) return bs; const [b] = bs.splice(from, 1); bs.splice(to > from ? to - 1 : to, 0, b); return bs; });
  const patch = (i: number, p: Partial<TemplateBlock>) => edit((bs) => { bs[i] = { ...bs[i], ...p } as TemplateBlock; return bs; });
  const remove = (i: number) => edit((bs) => { bs.splice(i, 1); return bs; });

  const onDrop = (at: number) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    if (!area.edit) return;
    const kind = e.dataTransfer.getData(MIME_NEW) as Kind;
    const from = e.dataTransfer.getData(MIME_MOVE);
    if (kind) { const p = PALETTE.find((x) => x.t === kind); if (p) insert(at, p.make()); }
    else if (from !== "") move(Number(from), at);
  };
  const allow = (at: number) => (e: DragEvent) => { if (!area.edit) return; e.preventDefault(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes(MIME_NEW) ? "copy" : "move"; setOver(at); };

  const branch = d.set.branches[0];
  const data: TemplateData = useMemo(() => ({
    fields: { restaurant: restaurant?.name.ar ?? "", branch: branch?.name ?? "", address: "", taxId: "312456789", number: "1201", date: d.today, cashier: "سارة", station: "مطبخ ساخن", order: "881", table: "12", item: "صلصة طماطم", lot: "L2611", made: d.today, expiresAt: d.today },
    items: [{ name: "كفتة مشوية", qty: 2, amount: "300.00" }, { name: "كشري كبير", qty: 1, amount: "75.00", note: "بدون بصل" }, { name: "ليمون نعناع", qty: 3, amount: "150.00" }],
    totals: [{ label: "الإجمالي قبل الضريبة", value: "525.00" }, { label: "خدمة 12%", value: "63.00" }, { label: "ضريبة 14%", value: "82.32" }, { label: "الإجمالي", value: "670.32", bold: true }],
    qr: { eta: "https://invoicing.eta.gov.eg/receipts/search/…", feedback: "https://sufra.app/r", menu: "https://sufra.app/m" },
  }), [restaurant?.name.ar, branch?.name, d.today]);
  const preview = useMemo(() => (t ? renderTemplate({ ...t, width }, data) : []), [t, width, data]);
  const issues = t ? templateIssues(t, { etaOn: d.S<string>("prt.qr") === "eta" }) : [];

  const save = async () => {
    if (!t) return;
    setBusy(true);
    try {
      await saveTemplate(db, rows, t);
      setDraft(null);
      toast({ tone: "success", title: "اتحفظ القالب — واتسجل في سجل المراجعة" });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const setPaper = async (p: Printer, w: 58 | 80) => {
    try {
      await savePrinter(db, rows, { ...p, width: w });
      toast({ tone: "success", title: `${p.name}: ورق ${w} مم` });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    }
  };
  const create = () => {
    const id = `tp-${Date.now().toString(36)}`;
    setDraft({ id, kind: "receipt", name: "قالب جديد", width: 80, blocks: NEW_BLOCKS });
    setTplId(id);
  };

  if (!t) {
    return (
      <Section icon={<LayoutTemplate />} title="مصمم القوالب">
        <p className="text-[13px] text-muted">مفيش قوالب لسه.</p>
        {area.edit && <Button size="sm" className="mt-2" icon={<Plus />} onClick={create}>قالب جديد</Button>}
      </Section>
    );
  }

  return (
    <Section icon={<LayoutTemplate />} title="مصمم القوالب" subtitle={issues.length ? `ناقص: ${issues.map((x) => ({ "no-items": "جدول الأصناف", "no-totals": "الإجماليات", "no-eta-qr": "QR الفاتورة الإلكترونية", "no-expiry": "تاريخ الصلاحية" } as Record<string, string>)[x] ?? x).join("، ")}` : "القالب كامل — اسحب البلوكات من اليمين للورقة، واسحبها جوه الورقة عشان ترتبها"}
      action={<div className="flex flex-wrap items-end gap-2">
        <select aria-label="القالب" className="h-9 rounded-xl border border-line bg-surface px-2 text-[13px]" value={t.id} onChange={(e) => { setTplId(e.target.value); setDraft(null); }}>
          {[...templates, ...(draft && !templates.some((x) => x.id === draft.id) ? [draft] : [])].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        {area.edit && <Button size="sm" variant="secondary" icon={<Plus />} onClick={create}>جديد</Button>}
        {area.edit && dirty && <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={() => setDraft(null)}>تراجع</Button>}
        {area.edit && <Button size="sm" icon={<Save />} loading={busy} disabled={!dirty} onClick={save}>احفظ</Button>}
      </div>}>
      <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)_minmax(0,auto)]">
        {/* palette */}
        <div className="grid content-start gap-1.5">
          <p className="text-[12.5px] font-semibold text-muted">البلوكات</p>
          <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-1">
            {PALETTE.map((p) => (
              <button key={p.t} type="button" draggable={area.edit} disabled={!area.edit}
                onDragStart={(e) => { e.dataTransfer.setData(MIME_NEW, p.t); e.dataTransfer.effectAllowed = "copy"; }}
                onClick={() => insert(t.blocks.length, p.make())}
                className="flex cursor-grab items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 text-start text-[13px] hover:bg-surface-2 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-60 [&_svg]:size-4 [&_svg]:text-muted"
                aria-label={`أضف ${p.label}`}>
                {p.icon}<span>{p.label}</span>
              </button>
            ))}
          </div>
          <Input label="اسم القالب" value={t.name} disabled={!area.edit} onChange={(e) => setDraft({ ...t, name: e.target.value })} />
          <Segmented size="sm" label="نوعه" value={t.kind} onChange={(k) => setDraft({ ...t, kind: k })} options={[{ value: "receipt", label: "فاتورة" }, { value: "kitchen", label: "مطبخ" }, { value: "label", label: "ملصق" }]} />
        </div>

        {/* the blocks, in order */}
        <ol className="grid content-start gap-1.5" aria-label="ترتيب البلوكات" onDragLeave={() => setOver(null)}>
          {t.blocks.map((b, i) => (
            <li key={i} draggable={area.edit}
              onDragStart={(e) => { e.dataTransfer.setData(MIME_MOVE, String(i)); e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={allow(i)} onDrop={onDrop(i)}
              className={cn("rounded-2xl border border-line bg-surface p-2.5 transition-colors", over === i && "border-t-4 border-t-primary")}>
              <div className="flex items-center gap-1.5">
                <GripVertical className="size-4 shrink-0 cursor-grab text-muted" aria-hidden />
                <Badge size="sm" tone="neutral">{LABEL[b.t]}</Badge>
                <span className="flex-1" />
                {area.edit && <>
                  <Button size="sm" variant="ghost" aria-label="لفوق" disabled={i === 0} onClick={() => move(i, i - 1)} icon={<ArrowUp />} />
                  <Button size="sm" variant="ghost" aria-label="لتحت" disabled={i === t.blocks.length - 1} onClick={() => move(i, i + 2)} icon={<ArrowDown />} />
                  <Button size="sm" variant="ghost" aria-label="امسح" onClick={() => remove(i)} icon={<Trash2 />} />
                </>}
              </div>
              <BlockFields b={b} disabled={!area.edit} onChange={(p) => patch(i, p)} />
            </li>
          ))}
          <li onDragOver={allow(t.blocks.length)} onDrop={onDrop(t.blocks.length)}
            className={cn("grid place-items-center rounded-2xl border-2 border-dashed border-line p-4 text-[12.5px] text-muted", over === t.blocks.length && "border-primary text-primary")}>
            اسحب بلوك هنا
          </li>
        </ol>

        {/* the paper */}
        <div className="grid content-start gap-2">
          <div className="flex flex-wrap items-end gap-2">
            {printers.length ? (
              <select aria-label="الطابعة" className="h-9 rounded-xl border border-line bg-surface px-2 text-[13px]" value={printer?.id ?? ""} onChange={(e) => setPrId(e.target.value)}>
                {printers.map((p) => <option key={p.id} value={p.id}>{p.name} — {d.bn(p.branchId)}</option>)}
              </select>
            ) : <span className="text-[12.5px] text-muted">مفيش طابعة من النوع ده — المعاينة على {width} مم</span>}
            {printer && <Segmented size="sm" label="عرض الورق" value={String(printer.width)} onChange={(w) => area.edit && setPaper(printer, Number(w) as 58 | 80)} options={[{ value: "58", label: "58 مم" }, { value: "80", label: "80 مم" }]} />}
          </div>
          <div className="overflow-x-auto">
            <pre dir="rtl" aria-label={`معاينة على ورق ${width} مم`} style={{ width: `${charsPerLine(width) + 2}ch` }}
              className="mx-auto rounded-md border border-line bg-white p-[1ch] font-mono text-[12px] leading-5 text-black shadow-sm">
              {preview.map((l, i) => (l.kind === "text"
                ? <div key={i} className={cn("whitespace-pre", l.bold && "font-bold")}>{l.text}</div>
                : <div key={i} className="my-1 text-center text-neutral-500">{l.kind === "cut" ? "✂ ─ ─ ─ ─ ─" : `[${({ logo: "الشعار", qr: "QR", barcode: "باركود" } as const)[l.kind]}]`}</div>))}
            </pre>
          </div>
          <p className="text-center text-[12px] text-muted">{charsPerLine(width)} حرف في السطر · {printer ? `${printer.codepage === "raster" ? "صورة" : printer.codepage}` : ""}</p>
        </div>
      </div>
    </Section>
  );
}

function BlockFields({ b, disabled, onChange }: { b: TemplateBlock; disabled: boolean; onChange: (p: Partial<TemplateBlock>) => void }) {
  const sel = "h-8 rounded-lg border border-line bg-surface px-1.5 text-[12.5px]";
  switch (b.t) {
    case "text":
      return (
        <div className="mt-2 grid gap-1.5">
          <Input aria-label="النص" value={b.text} disabled={disabled} onChange={(e) => onChange({ text: e.target.value })} />
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <Segmented size="sm" label="المحاذاة" value={b.align ?? "start"} onChange={(a) => onChange({ align: a })} options={[{ value: "start", label: "يمين" }, { value: "center", label: "وسط" }, { value: "end", label: "شمال" }]} />
            <label className="flex items-center gap-1"><input type="checkbox" checked={!!b.bold} disabled={disabled} onChange={(e) => onChange({ bold: e.target.checked })} /> عريض</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={b.size === 2} disabled={disabled} onChange={(e) => onChange({ size: e.target.checked ? 2 : 1 })} /> كبير</label>
          </div>
        </div>
      );
    case "footer":
      return <textarea aria-label="نص التذييل" rows={2} disabled={disabled} value={b.text} onChange={(e) => onChange({ text: e.target.value })} className="mt-2 w-full rounded-xl border border-line bg-surface p-2 text-[13px]" />;
    case "field":
      return (
        <div className="mt-2 flex flex-wrap gap-2">
          <Input aria-label="العنوان" value={b.label} disabled={disabled} onChange={(e) => onChange({ label: e.target.value })} wrapClassName="min-w-0 flex-1" />
          <select aria-label="الحقل" className={sel} disabled={disabled} value={b.field} onChange={(e) => onChange({ field: e.target.value })}>
            {FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
      );
    case "qr":
      return (
        <select aria-label="محتوى الـQR" className={cn(sel, "mt-2")} disabled={disabled} value={b.field} onChange={(e) => onChange({ field: e.target.value as keyof typeof QR })}>
          {Object.entries(QR).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      );
    case "header":
      return <p className="mt-1 text-[12px] text-muted">اسم المطعم، الفرع، العنوان والرقم الضريبي — في النص</p>;
    default:
      return null;
  }
}
