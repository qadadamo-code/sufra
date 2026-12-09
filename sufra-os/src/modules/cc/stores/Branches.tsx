/** الفروع: the branches of the restaurant; every warehouse sits in one of them. */
import { coordsOf } from "../finance/delivery";
import { useArea } from "../useAccess";
import { useEffect, useState } from "react";
import { ExternalLink, Pencil, Plus, Store, Trash2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb } from "@/data/hooks";
import type { Branch } from "@/data/types";
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, Table, useToast, type Column } from "@/ui";
import { ReadOnly } from "../ui";
import { useCc, type Cc } from "../useCc";
import { ensureBranchAccounts } from "../finance/treasuryOps";

/** كود الفرع: the saved code, else the branch's place in the list (the first branch is 1) */
export const branchCode = (b: Branch, all: Branch[]) => b.code ?? all.indexOf(b) + 1;

export default function Branches() {
  const cc = useCc();
  const { role } = useSession();
  const [edit, setEdit] = useState<Branch | "new" | null>(null);
  const [del, setDel] = useState<Branch | null>(null);
  // the database lets only the account owner and the users-management level define branches
  const manage = role === "owner" || role === "admin";
  const area = useArea();
  const nextCode = Math.max(0, ...cc.branches.map((b) => branchCode(b, cc.branches))) + 1;
  const columns: Column<Branch>[] = [
    { key: "code", header: "كود الفرع", cell: (b) => <span className="num text-muted">{branchCode(b, cc.branches)}</span> },
    { key: "name", header: "اسم الفرع", cell: (b) => <span className="font-semibold">{b.name.ar}{b.isCentral ? <Badge tone="info" size="sm" className="ms-2">مطبخ مركزي</Badge> : null}</span> },
    { key: "address", header: "عنوان الفرع", hideOnMobile: true, cell: (b) => b.address?.ar || "—" },
    { key: "map", header: "موقع الفرع", hideOnMobile: true, cell: (b) => (b.mapUrl ? <a className="inline-flex items-center gap-1 font-semibold text-primary" href={b.mapUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>لوكيشن <ExternalLink className="size-3.5" /></a> : "—") },
    { key: "manager", header: "مدير الفرع", cell: (b) => cc.memberById.get(b.managerId ?? "")?.name ?? "—" },
    { key: "stores", header: "المخازن", align: "end", cell: (b) => <span className="num">{cc.warehouses.filter((l) => l.branchId === b.id).length}</span> },
    ...(manage && (area.edit || area.delete) ? [{ key: "edit", header: "", align: "end" as const, cell: (b: Branch) => (
      <span className="inline-flex gap-2" onClick={(e) => e.stopPropagation()}>
        {area.edit ? <Button size="sm" variant="outline" icon={<Pencil className="size-4" />} onClick={() => setEdit(b)}>تعديل</Button> : null}
        {area.delete ? <Button size="sm" variant="outline" className="text-danger" icon={<Trash2 className="size-4" />} onClick={() => setDel(b)}>حذف</Button> : null}
      </span>
    ) }] : []),
  ];
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-bold">قائمة الفروع</h2>
        {manage && area.add ? <Button icon={<Plus />} onClick={() => setEdit("new")}>اضافة فرع</Button> : null}
      </div>
      <Card className="overflow-hidden">
        <Table columns={columns} rows={cc.branches.filter((b) => cc.inView(b.id))} rowKey={(b) => b.id} onRowClick={manage && area.edit ? (b) => setEdit(b) : undefined} empty={<EmptyState compact icon={<Store />} title="لا توجد فروع" />} />
      </Card>
      {edit ? <BranchDialog key={edit === "new" ? "new" : edit.id} row={edit === "new" ? null : edit} code={edit === "new" ? nextCode : branchCode(edit, cc.branches)} cc={cc} onClose={() => setEdit(null)} /> : null}
      {del ? <DeleteBranch key={del.id} row={del} cc={cc} onClose={() => setDel(null)} /> : null}
    </div>
  );
}

function BranchDialog({ row, code, cc, onClose }: { row: Branch | null; code: number; cc: Cc; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [d, setD] = useState({ name: row?.name.ar ?? "", address: row?.address?.ar ?? "", mapUrl: row?.mapUrl ?? "", managerId: row?.managerId ?? "", isCentral: !!row?.isCentral });
  // مواعيد العمل لكل يوم من / إلى (Saqr 2026-12-05)
  const [hours, setHours] = useState<WeekHours>(() => weekHoursOf(row?.openingHours ?? null));
  const [busy, setBusy] = useState(false);
  // فرع جديد: رسالة تأكيد، واختيار إنشاء خزنة وعهدة كاشير باسم الفرع في شجرة الحسابات (Saqr 2026-12-02)
  const [confirm, setConfirm] = useState(false);
  const [accounts, setAccounts] = useState(true);
  const save = async () => {
    setBusy(true);
    try {
      const n = d.name.trim();
      const a = d.address.trim();
      const fields = {
        name: { ar: n, en: row?.name.en && row.name.en !== row.name.ar ? row.name.en : n },
        address: { ar: a, en: row?.address?.en && row.address.en !== row.address.ar ? row.address.en : a },
        mapUrl: d.mapUrl.trim(), managerId: d.managerId || null, code, isCentral: d.isCentral,
        openingHours: hoursToSave(hours),
      };
      if (row) await db.update("branches", row.id, fields);
      else {
        const b = await db.insert("branches", { ...fields, slug: `branch-${code}-${Date.now().toString(36)}`, phone: null, isDefault: false, etaBranchCode: String(code) });
        if (accounts) {
          try {
            const made = await ensureBranchAccounts(db, b);
            if (made.length) toast({ tone: "success", title: "اتعملت حسابات الفرع", description: made.join("، ") });
          } catch (e) {
            toast({ tone: "warn", title: "الفرع اتحفظ، بس حسابات الفرع ما اتعملتش", description: String((e as Error).message ?? e) });
          }
        }
      }
      toast({ tone: "success", title: "تم حفظ الفرع" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error).message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={row ? "تعديل فرع" : "اضافة فرع"}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button loading={busy} disabled={!d.name.trim()} onClick={() => (row ? void save() : setConfirm(true))}>حفظ</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="اسم الفرع" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        <ReadOnly label="كود الفرع (تلقائي)"><span className="num">{code}</span></ReadOnly>
        <Input label="عنوان الفرع" value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} />
        <Input label="موقع الفرع (لينك لوكيشن أو الإحداثيات)" dir="ltr" placeholder="30.0626, 31.3417" value={d.mapUrl} onChange={(e) => setD({ ...d, mapUrl: e.target.value })}
          hint={!d.mapUrl.trim() ? "الإحداثيات من جوجل ماب: اضغط مطولاً على مكان الفرع وانسخ الرقمين" : coordsOf(d.mapUrl) ? `تمام: ${coordsOf(d.mapUrl)!.lat.toFixed(5)}, ${coordsOf(d.mapUrl)!.lng.toFixed(5)}` : "اللينك ده مفيهوش الإحداثيات (زي اللينك المختصر maps.app.goo.gl). في جوجل ماب اضغط مطولاً على مكان الفرع وانسخ الرقمين اللي بيظهروا فوق، وحطهم هنا"} />
        <Select label="اسم مدير الفرع" value={d.managerId} onChange={(e) => setD({ ...d, managerId: e.target.value })} options={[{ value: "", label: "اختر من المستخدمين" }, ...cc.members.map((m) => ({ value: m.id, label: m.name }))]} />
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 text-[14.5px] hover:bg-surface-2 sm:col-span-2">
          <input type="checkbox" className="size-4.5 accent-[var(--color-brand,#F8BB18)]" checked={d.isCentral} onChange={(e) => setD({ ...d, isCentral: e.target.checked })} />
          <span>مطبخ مركزي<span className="block text-[12.5px] text-muted">التشغيلات المصنعة تتخزن في مخازن هذا الفرع</span></span>
        </label>
        <WeekHoursEditor value={hours} onChange={setHours} />
      </div>
      <Dialog open={confirm} onClose={() => (busy ? undefined : setConfirm(false))} size="sm" title={`إنشاء فرع «${d.name.trim()}»؟`}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>رجوع</Button><Button loading={busy} onClick={() => void save()}>إنشاء الفرع</Button></div>}>
        <div className="grid gap-3 text-[14px]">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line p-3 hover:bg-surface-2">
            <input type="checkbox" className="mt-0.5 size-4.5 accent-[var(--color-brand,#F8BB18)]" checked={accounts} onChange={(e) => setAccounts(e.target.checked)} />
            <span>أنشئ حسابات الفرع في شجرة الحسابات
              <span className="block text-[12.5px] text-muted">خزنة {d.name.trim()} (تحت خزائن الفروع) وعهدة كاشير {d.name.trim()} (تحت عهد الكاشير).</span>
            </span>
          </label>
          <p className="text-[12.5px] text-muted">الإيرادات والمصروفات بتفضل حسابات واحدة لكل الفروع، وكل قيد بيتسجل عليه الفرع، فالتقارير بتطلع لكل فرع لوحده.</p>
        </div>
      </Dialog>
    </Dialog>
  );
}

/* ── مواعيد العمل (Saqr 2026-12-05) ── */
export const WEEK_DAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
type WeekHours = { open: string; close: string; closed: boolean }[];
function weekHoursOf(h: Branch["openingHours"]): WeekHours {
  return WEEK_DAYS.map((_, i) => {
    const d = h?.days?.[String(i)];
    return { open: d?.open ?? h?.open ?? "13:00", close: d?.close ?? h?.close ?? "01:00", closed: !!d?.closed };
  });
}
function hoursToSave(w: WeekHours): NonNullable<Branch["openingHours"]> {
  const first = w.find((x) => !x.closed) ?? w[0];
  return { open: first.open, close: first.close, days: Object.fromEntries(w.map((x, i) => [String(i), { open: x.open, close: x.close, ...(x.closed ? { closed: true } : {}) }])) };
}
function WeekHoursEditor({ value, onChange }: { value: WeekHours; onChange: (w: WeekHours) => void }) {
  const set = (i: number, p: Partial<WeekHours[number]>) => onChange(value.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="grid gap-2 rounded-xl border border-line p-3 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] font-semibold">مواعيد العمل<span className="block text-[12.5px] font-normal text-muted">ساعات العمل لكل يوم من / إلى. لو الإقفال بعد نص الليل اكتبه عادي (مثلاً من 13:00 إلى 01:00)</span></p>
        <Button size="sm" variant="outline" onClick={() => onChange(value.map((x) => ({ ...x, open: value[0].open, close: value[0].close })))}>نفس مواعيد الأحد لكل الأيام</Button>
      </div>
      {value.map((x, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-[14px] font-semibold">{WEEK_DAYS[i]}</span>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">من<input type="time" dir="ltr" disabled={x.closed} value={x.open} onChange={(e) => set(i, { open: e.target.value })} className="num h-9 rounded-lg border border-line bg-surface px-2 text-[14px] text-ink disabled:opacity-40" /></label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">إلى<input type="time" dir="ltr" disabled={x.closed} value={x.close} onChange={(e) => set(i, { close: e.target.value })} className="num h-9 rounded-lg border border-line bg-surface px-2 text-[14px] text-ink disabled:opacity-40" /></label>
          <label className="flex cursor-pointer items-center gap-1.5 text-[13px]"><input type="checkbox" className="size-4 accent-[var(--color-brand,#F8BB18)]" checked={x.closed} onChange={(e) => set(i, { closed: e.target.checked })} />إجازة</label>
        </div>
      ))}
    </div>
  );
}

/** حذف فرع: only a branch nothing was recorded under. Anything that still points at it keeps it, with the reason. */
function DeleteBranch({ row, cc, onClose }: { row: Branch; cc: Cc; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  // undefined = still checking, null = free to delete
  const [why, setWhy] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    (async () => {
      const has = async (table: "storageLocations" | "stockMoves" | "mfgBatches" | "stockRequests" | "orders" | "shifts") => (await db.list(table, { where: { branchId: row.id }, limit: 1 } as never)).length > 0;
      if (row.isDefault || cc.branches.length < 2) return "ده الفرع اللي السيستم شغال عليه، ما ينفعش يتحذف. تقدر تعدل اسمه وبياناته.";
      if (row.id === cc.branchId) return "انت شغال على الفرع ده دلوقتي.";
      if (await has("storageLocations")) return "الفرع له مخازن. احذف مخازنه أو انقلها لفرع تاني أولاً.";
      if (await has("stockMoves")) return "الفرع عليه حركات مخزنية مسجلة.";
      if (await has("mfgBatches")) return "الفرع عليه تشغيلات تصنيع مسجلة.";
      if (await has("stockRequests")) return "الفرع عليه طلبات توريد.";
      if ((await has("orders")) || (await has("shifts"))) return "الفرع عليه طلبات بيع أو ورديات مسجلة.";
      if (cc.members.some((m) => m.branchIds?.includes(row.id))) return "في مستخدمين مربوطين بالفرع ده.";
      return null;
    })().then((r) => live && setWhy(r), () => live && setWhy("تعذر التأكد من بيانات الفرع، حاول تاني."));
    return () => { live = false; };
  }, [db, row, cc.branches.length, cc.branchId, cc.members]);
  const remove = async () => {
    setBusy(true);
    try {
      await db.remove("branches", row.id);
      toast({ tone: "success", title: `تم حذف ${row.name.ar}` });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: String((e as Error).message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={() => (busy ? undefined : onClose())} size="sm" title={why ? `${row.name.ar} لا يمكن حذفه` : `حذف ${row.name.ar}؟`}
      description={why === undefined ? "جاري التأكد إن الفرع مش مستخدم…" : why ?? "الفرع مش مستخدم في أي حاجة وهيتحذف. تقدر ترجع عن الحذف من السجل والاسترجاع."}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>{why ? "تمام" : "إلغاء"}</Button>{why === null ? <Button variant="danger" loading={busy} icon={<Trash2 />} onClick={remove}>حذف الفرع</Button> : null}</div>}>
      {null}
    </Dialog>
  );
}
