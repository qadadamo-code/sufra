/**
 * قوائم الطابعات في اعدادات التشغيل (Saqr 2026-12-08): طابعات المطبخ في خانة المطبخ (كل طابعة بفرعها والفئات اللي
 * بتطبعها) وطابعات الستيكرات في خانة التصنيع، بنفس شكل قائمة الأجهزة: فلتر الفرع، «طابعة جديدة»، والضغط يفتح الإعدادات.
 */
import { useMemo, useState } from "react";
import { Check, Plus, Printer, Star, Trash2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDbNow, useLive } from "@/data/hooks";
import type { MfgSettings, PrinterDef } from "@/data/types";
import { uuid } from "@/lib/id";
import { cn } from "@/lib/cn";
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, Switch, Table, useToast, type Column } from "@/ui";
import { Confirm } from "../finance/ui";
import { listsOf } from "../lib";
import { useDialogChanges, useDrafts } from "../Drafts";
import { Head, HelpLabel } from "../Help";
import { mainBranchOf, onMenuOf } from "../menu/menuBranch";
import { allPrinters, savedPrintOf, withoutPrinter, withPrinter, type BranchPrinter } from "./setup";
import { IssuesBadge, IssuesBox, printerIssues, TestPrintButton } from "./TestPrint";
import { BackupPicker } from "../devices/DeviceList";

type Kind = "kitchen" | "label";
const ALL = "__all";

export function PrinterList({ settings, readOnly, kind, title, help }: { settings: MfgSettings; readOnly: boolean; kind: Kind; title: string; help: string }) {
  const { branches } = useSession();
  const lists = listsOf(settings);
  const [fBranch, setFBranch] = useState(ALL);
  const [open, setOpen] = useState<BranchPrinter | "new" | null>(null);
  const cats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data;
  const all = useMemo(() => allPrinters(lists, branches.map((b) => b.id)), [lists, branches]);
  // طابعة مطبخ قديمة من غير نوع لكنها متحددة لفئة بتفضل ظاهرة هنا
  const picked = (b: string) => { const s = savedPrintOf(lists, b); return new Set([s.kitchenDefaultPrinterId, ...Object.values(s.categoryPrinters).flat()]); };
  const mine = all.filter((p) => (kind === "label" ? p.kind === "label" : p.kind === "kitchen" || (p.kind !== "label" && picked(p.branchId).has(p.id))));
  const rows = mine.filter((p) => fBranch === ALL || p.branchId === fBranch);
  const bName = (id: string) => branches.find((b) => b.id === id)?.name.ar ?? "—";
  const isDefault = (p: BranchPrinter) => { const s = savedPrintOf(lists, p.branchId); return kind === "label" ? (s.stickerPrinterId ?? mine.find((x) => x.branchId === p.branchId)?.id) === p.id : s.kitchenDefaultPrinterId === p.id; };
  const catNames = (p: BranchPrinter) => {
    const s = savedPrintOf(lists, p.branchId);
    return cats.filter((c) => (s.categoryPrinters[c.id] ?? []).includes(p.id)).map((c) => c.name.ar || c.name.en);
  };
  const cols: Column<BranchPrinter>[] = [
    { key: "name", header: "الطابعة", cell: (p) => <span className="flex flex-wrap items-center gap-1.5"><b>{p.name}</b>{isDefault(p) ? <Badge size="sm" tone="info"><Star className="size-3" />{kind === "label" ? "الأساسية" : "الافتراضية"}</Badge> : null}<IssuesBadge issues={printerIssues(lists, p, kind === "kitchen" ? catNames(p).length : undefined)} /></span> },
    { key: "branch", header: "الفرع", cell: (p) => bName(p.branchId) },
    { key: "ip", header: "IP", cell: (p) => <span className="num" dir="ltr">{p.ip || "—"}</span> },
    ...(kind === "kitchen" ? [
      { key: "paper", header: "الورق", hideOnMobile: true, cell: (p: BranchPrinter) => `${p.paper} مم` },
      { key: "cats", header: "الفئات", cell: (p: BranchPrinter) => { const n = catNames(p); return n.length ? <span className="text-[13px]">{n.slice(0, 3).join("، ")}{n.length > 3 ? ` +${n.length - 3}` : ""}</span> : <span className="text-muted">—</span>; } },
    ] : []),
  ];
  return (
    <Card className="grid gap-3 p-4">
      <Head title={title} help={help} action={readOnly ? null : <Button size="sm" icon={<Plus />} onClick={() => setOpen("new")}>طابعة جديدة</Button>} />
      {branches.length > 1 ? <div className="w-48"><Select aria-label="الفرع" value={fBranch} onChange={(e) => setFBranch(e.target.value)} options={[{ value: ALL, label: "كل الفروع" }, ...branches.map((b) => ({ value: b.id, label: b.name.ar }))]} /></div> : null}
      {rows.length ? <div className="overflow-hidden rounded-2xl border border-line"><Table columns={cols} rows={rows} rowKey={(p) => p.id} onRowClick={(p) => setOpen(p)} /></div>
        : <EmptyState compact icon={<Printer />} title={mine.length ? "مفيش طابعات بالفلتر ده" : "مفيش طابعات لسه"} body={readOnly ? undefined : "دوس «طابعة جديدة» وعرّف الطابعة بفرعها."} />}
      {open ? <PrinterDialog settings={settings} kind={kind} printer={open === "new" ? null : open} isDefault={open !== "new" && isDefault(open)} readOnly={readOnly} onClose={() => setOpen(null)} /> : null}
    </Card>
  );
}

function PrinterDialog({ settings, kind, printer, isDefault, readOnly, onClose }: { settings: MfgSettings; kind: Kind; printer: BranchPrinter | null; isDefault: boolean; readOnly: boolean; onClose: () => void }) {
  const db = useDbNow();
  const drafts = useDrafts();
  const { toast } = useToast();
  const { branches, branchId } = useSession();
  const lists = listsOf(settings);
  const okBranches = kind === "kitchen" ? branches.filter((b) => !b.isCentral) : branches;
  const [name, setName] = useState(printer?.name ?? "");
  const [ip, setIp] = useState(printer?.ip ?? "");
  const [paper, setPaper] = useState<PrinterDef["paper"]>(printer?.paper ?? "80");
  const [branch, setBranch] = useState(printer?.branchId ?? (okBranches.some((b) => b.id === branchId) ? branchId! : okBranches[0]?.id ?? ""));
  const [def, setDef] = useState(isDefault);
  const [backup, setBackup] = useState(printer?.backupId ?? "");
  const [backupSec, setBackupSec] = useState(String(printer?.backupAfterSec ?? 30));
  const branchPrinters = allPrinters(lists, branches.map((b) => b.id)).filter((p) => p.branchId === branch && p.id !== printer?.id && p.kind !== "label" === (kind !== "label"));
  const startCats = printer ? Object.entries(savedPrintOf(lists, printer.branchId).categoryPrinters).filter(([, ids]) => ids.includes(printer.id)).map(([c]) => c) : [];
  const [picked, setPicked] = useState<string[]>(startCats);
  const cats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data.filter(onMenuOf(branch, mainBranchOf(branches)));
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const save = async () => {
    if (!name.trim()) return void toast({ tone: "warn", title: "اكتب اسم الطابعة" });
    setBusy(true);
    try {
      if (drafts?.dirty && !(await drafts.save())) return;
      const id = printer?.id ?? uuid();
      const l = withPrinter(lists, { id, name: name.trim(), ip: ip.trim(), paper, kind, branchId: branch, backupId: backup || null, backupAfterSec: Math.max(10, Number(backupSec) || 30) }, { isDefault: def, ...(kind === "kitchen" ? { categories: picked.filter((c) => cats.some((x) => x.id === c)) } : {}) });
      await db.update("mfgSettings", settings.id, { lists: l });
      toast({ tone: "success", title: printer ? "تم حفظ الطابعة" : `اتعرفت طابعة «${name.trim()}»` });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!printer) return;
    if (drafts?.dirty && !(await drafts.save())) return;
    await db.update("mfgSettings", settings.id, { lists: withoutPrinter(lists, printer.branchId, printer.id) });
    toast({ tone: "success", title: `اتشالت ${printer.name}` });
    onClose();
  };
  const guard = useDialogChanges(readOnly ? {} : { الاسم: name, IP: ip, الورق: paper, الفرع: branch, [kind === "label" ? "الطابعة الأساسية" : "الطابعة الافتراضية"]: def, الفئات: [...picked].sort(), "الطابعة الاحتياطية": backup, "التحويل للاحتياطية بعد": backupSec }, save, onClose);
  return (
    <Dialog open onClose={guard.close} size="lg" title={printer ? `إعدادات ${printer.name}` : kind === "label" ? "طابعة ستيكرات جديدة" : "طابعة مطبخ جديدة"}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {printer && !readOnly ? <Button variant="ghost" icon={<Trash2 />} className="me-auto text-danger" onClick={() => setDel(true)}>حذف الطابعة</Button> : null}
          <TestPrintButton lists={lists} branchId={branch} printer={{ id: printer?.id ?? "test", name: name.trim(), ip: ip.trim(), paper, kind }} />
          <Button variant="ghost" onClick={guard.close}>{readOnly ? "إغلاق" : "إلغاء"}</Button>
          {readOnly ? null : <Button loading={busy} onClick={() => void save()}>حفظ التعديلات</Button>}
        </div>
      }>
      {guard.el}
      <IssuesBox issues={printerIssues(lists, { id: "", name, ip, paper, kind, branchId: branch }, kind === "kitchen" ? (def ? 1 : picked.length) : undefined)} />
      <fieldset disabled={readOnly} className="mt-3 grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="اسم الطابعة" placeholder={kind === "label" ? "مثلاً: ستيكرات المطبخ المركزي" : "مثلاً: طابعة الجريل"} value={name} onChange={(e) => setName(e.target.value)} />
          <Select label={<HelpLabel label="الفرع" help={kind === "label" ? "الفرع اللي التشغيلات بتطبع ستيكراتها على الطابعة دي (عادة المطبخ المركزي)." : "الطابعة بتطبع طلبيات الفرع ده بس."} />} value={branch} onChange={(e) => setBranch(e.target.value)} options={okBranches.map((b) => ({ value: b.id, label: b.isCentral ? `${b.name.ar} (مطبخ مركزي)` : b.name.ar }))} />
          <Input label={<HelpLabel label="IP" help="عنوان الطابعة على الشبكة، محتاجه لما محطة الطباعة تكون شغالة." />} dir="ltr" placeholder="192.168.1.50" value={ip} onChange={(e) => setIp(e.target.value)} />
          {kind === "kitchen" ? <Select label="الورق" value={paper} onChange={(e) => setPaper(e.target.value as PrinterDef["paper"])} options={[{ value: "80", label: "80 مم" }, { value: "58", label: "58 مم" }]} /> : <Input label={<HelpLabel label="الورق" help="مقاس الستيكر بيتحدد وقت الطباعة." />} value="مقاس الستيكر" disabled />}
        </div>
        <BackupPicker printers={branchPrinters} value={backup} onChange={setBackup} sec={backupSec} onSec={setBackupSec} />
        <Switch checked={def} onChange={setDef} label={<HelpLabel label={kind === "label" ? "الطابعة الأساسية لستيكرات الفرع" : "طابعة المطبخ الافتراضية للفرع"} help={kind === "label" ? "ستيكرات الصلاحية بتطلع عليها. لو الفرع فيه طابعة ستيكرات واحدة بتبقى هي الأساسية لوحدها." : "أي فئة في المنيو مالهاش طابعة بتطبع على الطابعة دي."} />} />
        {kind === "kitchen" ? (
          <section className="grid gap-2">
            <span className="text-[13.5px] font-semibold"><HelpLabel label="الفئات اللي بتطبع على الطابعة دي" help="طلبيات المطبخ بتتطبع حسب فئة الصنف. الفئة ممكن تطبع على أكتر من طابعة." /></span>
            {cats.length ? (
              <div className="flex flex-wrap gap-2">
                {cats.map((c) => {
                  const on = picked.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => setPicked(on ? picked.filter((x) => x !== c.id) : [...picked, c.id])}
                      className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13.5px] font-semibold", on ? "border-brass bg-brass/15 text-brass-text" : "border-line text-muted hover:text-ink")}>
                      {on ? <Check className="size-3.5" /> : null}{c.name.ar || c.name.en}
                    </button>
                  );
                })}
              </div>
            ) : <p className="text-[13px] text-muted">مفيش فئات في منيو الفرع ده.</p>}
          </section>
        ) : null}
      </fieldset>
      <Confirm open={del} onClose={() => setDel(false)} danger confirmLabel="حذف" title={`حذف ${printer?.name ?? ""}؟`} description="الطابعة هتتشال من الفئات ومن الافتراضي لو كانت متحددة."
        onConfirm={() => { setDel(false); void remove(); }} />
    </Dialog>
  );
}
