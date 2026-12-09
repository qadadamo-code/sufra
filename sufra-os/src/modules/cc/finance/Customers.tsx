/** الزبائن: بياناتهم، إضافة وتعديل وحذف، واستيراد وتصدير إكسل (المطابقة برقم التليفون)، وتقرير بأكثرهم شراء. */
import { useEffect, useMemo, useState } from "react";
import { ContactRound, Pencil, Plus, Trash2 } from "lucide-react";
import type { Customer, DeliveryInfo } from "@/data/types";
import { useDb, useLive } from "@/data/hooks";
import { cn } from "@/lib/cn";
import { Button, Card, Dialog, EmptyState, IconButton, Input, Select, Switch, Textarea, useToast } from "@/ui";
import { openCustomerAccount, owedBy } from "./customerCredit";
import { methodsOf } from "./delivery";
import { ExcelImport, type ImportPlan } from "../catalog/Import";
import { ExportButton } from "../ui";
import { useFinPerms } from "./perms";
import { Confirm, fmt, fromText, toText, Toolbar } from "./ui";
import { importTick } from "../importProgress";

const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "");
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
interface Form { name: string; phone: string; email: string; address: string; area: string; birthday: string; gender: "" | "m" | "f"; tags: string; notes: string }
const formOf = (c: Customer | null): Form => ({ name: c?.name ?? "", phone: c?.phone ?? "", email: c?.email ?? "", address: c?.addresses?.[0]?.address ?? "", area: c?.addresses?.[0]?.area ?? "", birthday: c?.birthday ?? "", gender: c?.gender ?? "", tags: (c?.tags ?? []).join("، "), notes: c?.notes ?? "" });
/** استيراد وتصدير لحد 3 عناوين لكل زبون (Saqr 2026-12-04); the cashier can add more */
const ADDR_N = [1, 2, 3] as const;
const ADDR_HEAD = ADDR_N.flatMap((n) => [`العنوان ${n}`, `المنطقة ${n}`, `ملاحظات العنوان ${n}`]);
const ADDR_FIELDS = ADDR_N.flatMap((n) => [
  { key: `العنوان ${n}`, aliases: n === 1 ? ["العنوان", "address", "address 1"] : [`address ${n}`, `عنوان ${n}`] },
  { key: `المنطقة ${n}`, aliases: n === 1 ? ["المنطقة", "area", "zone", "area 1"] : [`area ${n}`, `منطقة ${n}`] },
  { key: `ملاحظات العنوان ${n}`, aliases: n === 1 ? ["علامة مميزة", "ملاحظات العنوان"] : [] },
]);
const addrCells = (c: Customer) => ADDR_N.flatMap((n) => { const a = c.addresses?.[n - 1]; return [a?.address ?? "", a?.area ?? "", a?.notes ?? ""]; });
const sheetAddrs = (r: Record<string, string>) =>
  ADDR_N.map((n) => ({ address: (r[`العنوان ${n}`] ?? "").trim(), area: (r[`المنطقة ${n}`] ?? "").trim(), notes: (r[`ملاحظات العنوان ${n}`] ?? "").trim(), lat: null, lng: null })).filter((a) => a.address || a.area);
const tagsOf = (t: string) => t.split(/[،,]/).map((x) => x.trim()).filter(Boolean);

export default function Customers() {
  const rows = useLive("customers").data;
  const db = useDb();
  const { toast } = useToast();
  const can = useFinPerms().has("customers");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"spent" | "visits" | "name" | "recent">("spent");
  const [edit, setEdit] = useState<Customer | "new" | null>(null);
  const [del, setDel] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useMemo(() => {
    const t = q.trim(), p = digits(t);
    const live = rows.filter((c) => !c.mergedInto);
    const hit = t ? live.filter((c) => c.name.includes(t) || (p && digits(c.phone).includes(p)) || c.addresses?.some((a) => a.address.includes(t) || a.area.includes(t)) || c.tags?.some((x) => x.includes(t))) : live;
    const by: Record<typeof sort, (a: Customer, b: Customer) => number> = {
      spent: (a, b) => b.totalSpent - a.totalSpent, visits: (a, b) => b.visits - a.visits, name: (a, b) => a.name.localeCompare(b.name, "ar"), recent: (a, b) => (b.lastVisitAt ?? "").localeCompare(a.lastVisitAt ?? ""),
    };
    return [...hit].sort(by[sort]);
  }, [rows, q, sort]);
  const total = rows.filter((c) => !c.mergedInto);
  const spent = total.reduce((s, c) => s + c.totalSpent, 0);

  const importRows = async (sheet: Record<string, string>[], dry: boolean): Promise<ImportPlan> => {
    const plan: ImportPlan = { added: [], updated: [], skipped: 0 };
    const byPhone = new Map(rows.map((c) => [digits(c.phone), c]));
    for (const [ri, r] of sheet.entries()) {
      await importTick(ri, sheet.length);
      const phone = digits(r["التليفون"] ?? "");
      const name = (r["الاسم"] ?? "").trim();
      if (!phone) { plan.skipped++; continue; }
      const hit = byPhone.get(phone);
      const addrs = sheetAddrs(r);
      const fields: Partial<Customer> = {
        ...(name ? { name } : {}), ...(r["البريد"]?.trim() ? { email: r["البريد"].trim() } : {}), ...(r["تاريخ الميلاد"]?.trim() ? { birthday: r["تاريخ الميلاد"].trim().slice(0, 10) } : {}),
        ...(r["ملاحظات"]?.trim() ? { notes: r["ملاحظات"].trim() } : {}), ...(r["التصنيفات"]?.trim() ? { tags: tagsOf(r["التصنيفات"]) } : {}),
      };
      if (hit) {
        plan.updated.push({ code: phone, name: name || hit.name });
        if (!dry) {
          // an address already saved keeps its place (the sheet fills its area and notes); a new one is added
          let addresses = [...(hit.addresses ?? [])];
          for (const a of addrs) {
            const k = addresses.findIndex((x) => x.address.trim() === a.address && (a.address || x.area === a.area));
            if (k >= 0) addresses[k] = { ...addresses[k], area: a.area || addresses[k].area, notes: a.notes || addresses[k].notes };
            else addresses = [...addresses, a];
          }
          await db.update("customers", hit.id, { ...fields, addresses });
        }
      } else {
        if (!name) { plan.skipped++; continue; }
        plan.added.push({ code: phone, name });
        if (!dry) {
          const c = await db.insert("customers", { phone, name, email: null, visits: 0, lastVisitAt: null, totalSpent: 0, loyaltyPoints: 0, tags: [], notes: "", birthday: null, addresses: addrs, ...fields });
          byPhone.set(phone, c);
        }
      }
    }
    return plan;
  };

  return (
    <div className="grid gap-4">
      <Toolbar
        lead={<Input aria-label="بحث" placeholder="اسم أو تليفون أو عنوان" className="w-full sm:w-72" value={q} onChange={(e) => setQ(e.target.value)} />}
        actions={can ? <Button icon={<Plus />} onClick={() => setEdit("new")}>زبون جديد</Button> : null}
        more={<>
          <ExportButton file="الزبائن" head={["الاسم", "التليفون", "البريد", ...ADDR_HEAD, "تاريخ الميلاد", "التصنيفات", "عدد الزيارات", "إجمالي المشتريات", "آخر زيارة", "ملاحظات"]}
            rows={() => list.map((c) => [c.name, c.phone, c.email ?? "", ...addrCells(c), c.birthday ?? "", (c.tags ?? []).join("، "), c.visits, c.totalSpent / 100000, day(c.lastVisitAt), c.notes])} />
          {can ? <ExcelImport noun="زبائن" run={importRows} skipNote="سطر بدون تليفون، أو تليفون جديد بدون اسم. الزبون الموجود بيتعرف برقم التليفون."
            fields={[{ key: "التليفون", aliases: ["phone", "موبايل", "الموبايل", "رقم التليفون", "رقم الموبايل", "تليفون"] }, { key: "الاسم", aliases: ["name", "اسم الزبون", "العميل", "اسم العميل"] }, ...ADDR_FIELDS, { key: "البريد", aliases: ["email", "الايميل"] }, { key: "تاريخ الميلاد", aliases: ["birthday", "الميلاد"] }, { key: "التصنيفات", aliases: ["tags"] }, { key: "ملاحظات", aliases: ["notes"] }]} /> : null}
        </>}>
        <Select aria-label="الترتيب" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} options={[{ value: "spent", label: "الأكثر شراء" }, { value: "visits", label: "الأكثر زيارة" }, { value: "recent", label: "آخر زيارة" }, { value: "name", label: "الاسم" }]} />
      </Toolbar>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 max-sm:[&>*:last-child]:col-span-2">
        {[["عدد الزبائن", String(total.length)], ["إجمالي مشترياتهم", fmt(spent)], ["متوسط الزبون", fmt(total.length ? Math.round(spent / total.length) : 0)]].map(([l, v]) => <Card key={l} className="p-3"><div className="text-[12.5px] text-muted">{l}</div><div className="num text-[18px] font-bold" dir="ltr">{v}</div></Card>)}
      </div>

      {list.length ? (
        <Card className="overflow-hidden"><div className="overflow-x-auto thin-scrollbar"><table className="w-full text-[14px]">
          <thead><tr className="text-[12.5px] text-muted">{["الزبون", "التليفون", "العنوان", "الزيارات", "المشتريات", "آخر زيارة", ""].map((h, i) => <th key={i} className={cn("border-b border-line px-3 py-2.5 font-semibold", i === 3 || i === 4 ? "text-end" : "text-start")}>{h}</th>)}</tr></thead>
          <tbody>{list.slice(0, 500).map((c) => (
            <tr key={c.id} className="border-t border-line/60">
              <td className="px-3 py-2"><div className="font-semibold">{c.name}{c.creditOn ? <span className="ms-2 rounded-full bg-primary-soft px-2 text-[11.5px] font-bold text-primary">آجل{c.creditLimit != null ? ` · حد ${fmt(c.creditLimit)}` : ""}</span> : null}</div>{c.tags?.length ? <div className="text-[12px] text-muted">{c.tags.join("، ")}</div> : null}</td>
              <td className="num px-3 py-2" dir="ltr">{c.phone}</td>
              <td className="max-w-[260px] truncate px-3 py-2 text-muted">{[c.addresses?.[0]?.area, c.addresses?.[0]?.address].filter(Boolean).join(" · ") || "—"}</td>
              <td className="num px-3 py-2 text-end">{c.visits || "—"}</td>
              <td className="num px-3 py-2 text-end font-semibold" dir="ltr">{fmt(c.totalSpent, "—")}</td>
              <td className="num px-3 py-2 text-muted">{day(c.lastVisitAt) || "—"}</td>
              <td className="px-3 py-2"><div className="flex justify-end gap-1">
                {can ? <IconButton size="sm" label="تعديل" onClick={() => setEdit(c)}><Pencil /></IconButton> : null}
                {can ? <IconButton size="sm" label="حذف" onClick={() => setDel(c)}><Trash2 /></IconButton> : null}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>{list.length > 500 ? <p className="border-t border-line px-3 py-2 text-[13px] text-muted">ظاهر أول 500 زبون، استخدم البحث للباقي.</p> : null}</Card>
      ) : <Card><EmptyState compact icon={<ContactRound />} title={q ? "لا يوجد زبون بهذا البحث" : "لا يوجد زبائن بعد"} body={q ? undefined : "أضف زبون أو استورد قائمة الزبائن من إكسل."} /></Card>}

      {edit ? <CustomerDialog row={edit === "new" ? null : edit} all={rows} onClose={() => setEdit(null)} /> : null}
      <Confirm open={!!del} danger title="حذف الزبون" confirmLabel="حذف" loading={busy} onClose={() => setDel(null)}
        description={del ? `هيتحذف ${del.name} (${del.phone}) من قائمة الزبائن. تقدر ترجعه من السجل والاسترجاع.` : undefined}
        onConfirm={async () => { if (!del) return; setBusy(true); try { await db.remove("customers", del.id); toast({ tone: "success", title: "تم حذف الزبون" }); setDel(null); } catch (e) { toast({ tone: "error", title: "تعذر الحذف", description: String((e as Error)?.message ?? e) }); } finally { setBusy(false); } }} />
    </div>
  );
}

function CustomerDialog({ row, all, onClose }: { row: Customer | null; all: Customer[]; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [f, setF] = useState<Form>(formOf(row));
  const [busy, setBusy] = useState(false);
  // كل العناوين المسجلة وآخر خدمة توصيل لكل عنوان، قابلين للتعديل (Saqr 12-09)
  const [addrs, setAddrs] = useState<DeliveryInfo[]>(() => (row?.addresses ?? []).map((a) => ({ ...a })));
  const finData = useLive("finSettings").data[0]?.data;
  const providers = useMemo(() => methodsOf((finData ?? {}) as never).filter((m) => m.active !== false), [finData]);
  const setAddr = (i: number, p: Partial<DeliveryInfo>) => setAddrs((xs) => xs.map((a, k) => (k === i ? { ...a, ...p } : a)));
  // الزبون يقبل حساب آجل + حد الآجل
  const [creditOn, setCreditOn] = useState(!!row?.creditOn);
  const [limit, setLimit] = useState(row?.creditLimit != null ? toText(row.creditLimit) : "");
  const [owed, setOwed] = useState<number | null>(null);
  useEffect(() => { if (row) void owedBy(db, row.id).then(setOwed).catch(() => undefined); }, [db, row]);
  const set = (p: Partial<Form>) => setF({ ...f, ...p });
  const phone = digits(f.phone);
  const twin = phone ? all.find((c) => c.id !== row?.id && digits(c.phone) === phone) : null;
  const problem = !f.name.trim() ? "اكتب اسم الزبون" : phone.length < 5 ? "اكتب رقم التليفون" : twin ? `الرقم ده متسجل لـ ${twin.name}` : "";
  const save = async () => {
    setBusy(true);
    const addresses = addrs.map((a) => ({ ...a, address: a.address.trim(), area: a.area.trim(), notes: a.notes.trim() })).filter((a) => a.address || a.area);
    const fields = { name: f.name.trim(), phone, email: f.email.trim() || null, birthday: f.birthday || null, gender: f.gender || null, tags: tagsOf(f.tags), notes: f.notes.trim(), addresses, creditOn, creditLimit: creditOn && limit.trim() ? fromText(limit) : null };
    try {
      const saved = row ? await db.update("customers", row.id, fields) : await db.insert("customers", { ...fields, visits: 0, lastVisitAt: null, totalSpent: 0, loyaltyPoints: 0 });
      // فتح حساب للزبون في شجرة الحسابات تحت العملاء
      if (creditOn) await openCustomerAccount(db, saved).catch((e) => toast({ tone: "warn", title: "الزبون اتحفظ، بس حسابه في الشجرة ما اتفتحش", description: String((e as Error)?.message ?? e) }));
      toast({ tone: "success", title: row ? "تم تعديل الزبون" : "تمت إضافة الزبون" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error)?.message ?? e) }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={row ? `تعديل ${row.name}` : "زبون جديد"}
      footer={<div className="flex flex-wrap items-center justify-end gap-2">{problem ? <span className="me-auto text-[13px] font-semibold text-danger">{problem}</span> : null}<Button variant="ghost" onClick={onClose}>إلغاء</Button><Button loading={busy} disabled={!!problem} onClick={save}>حفظ</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="الاسم" autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} />
        <Input label="التليفون" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        <Input label="البريد الإلكتروني" dir="ltr" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
        <Input label="تاريخ الميلاد" dir="ltr" type="date" value={f.birthday} onChange={(e) => set({ birthday: e.target.value })} />
        <Select label="النوع" value={f.gender} onChange={(e) => set({ gender: e.target.value as Form["gender"] })} options={[{ value: "", label: "غير محدد" }, { value: "m", label: "ذكر" }, { value: "f", label: "أنثى" }]} />
        <Input label="التصنيفات" placeholder="مثال: VIP، شركات" value={f.tags} onChange={(e) => set({ tags: e.target.value })} />
        <div className="sm:col-span-2"><Textarea label="ملاحظات" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
        <div className="grid gap-2 sm:col-span-2">
          <div className="flex items-center justify-between"><span className="text-[14px] font-bold">العناوين ({addrs.length})</span><Button size="sm" variant="soft" icon={<Plus />} onClick={() => setAddrs((xs) => [...xs, { address: "", area: "", notes: "", lat: null, lng: null, providerId: null }])}>عنوان</Button></div>
          {addrs.length ? addrs.map((a, i) => (
            <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1fr_1.4fr_1fr_1fr_36px] sm:items-end">
              <Input label={i ? undefined : "المنطقة"} aria-label="المنطقة" value={a.area} onChange={(e) => setAddr(i, { area: e.target.value })} />
              <Input label={i ? undefined : "العنوان"} aria-label="العنوان" value={a.address} onChange={(e) => setAddr(i, { address: e.target.value })} />
              <Input label={i ? undefined : "علامة مميزة"} aria-label="علامة مميزة" value={a.notes} onChange={(e) => setAddr(i, { notes: e.target.value })} />
              <Select label={i ? undefined : "آخر خدمة توصيل"} aria-label="آخر خدمة توصيل" value={a.providerId ?? ""} onChange={(e) => setAddr(i, { providerId: e.target.value || null })} options={[{ value: "", label: "—" }, ...providers.map((m) => ({ value: m.id, label: m.name })), ...(a.providerId && !providers.some((m) => m.id === a.providerId) ? [{ value: a.providerId, label: "خدمة موقوفة" }] : [])]} />
              <IconButton size="sm" label="حذف العنوان" onClick={() => setAddrs((xs) => xs.filter((_, k) => k !== i))}><Trash2 /></IconButton>
            </div>
          )) : <p className="text-[13px] text-muted">مفيش عناوين. الكاشير بيضيفها مع طلبات التوصيل، أو اضغط «عنوان».</p>}
        </div>
        <div className="grid gap-2 rounded-xl border border-line p-3 sm:col-span-2">
          <Switch checked={creditOn} onChange={setCreditOn} label="الزبون يقبل حساب آجل" description={creditOn ? "له حساب تحت العملاء في الشجرة، بيظهر في السندات، والكاشير يقدر يبيعله آجل بموافقة المدير." : "نقدي: الكاشير ما يقدرش يبيعله على الحساب."} />
          {creditOn ? <div className="grid gap-2 sm:grid-cols-2">
            <Input label="حد الآجل (ج.م)" dir="ltr" inputMode="decimal" placeholder="بدون حد" value={limit} onChange={(e) => setLimit(e.target.value)} hint="أقصى مبلغ يكون عليه. لو الفاتورة هتعديه الكاشير يرفض." />
            {owed != null ? <div className="grid content-end gap-1 text-[14px]"><span className="text-muted">عليه دلوقتي</span><b className="num text-[18px]" dir="ltr">{fmt(owed, "0.00")}</b></div> : null}
          </div> : row?.creditOn && owed ? <p className="text-[13px] font-semibold text-warning">عليه {fmt(owed)} ج.م. حسابه هيفضل لحد ما يسدد، بس مش هيتباعله آجل جديد.</p> : null}
        </div>
        {row ? <p className="text-[13px] text-muted sm:col-span-2">زيارات {row.visits || 0} · مشتريات {fmt(row.totalSpent, "0.00")}{row.lastVisitAt ? ` · آخر زيارة ${day(row.lastVisitAt)}` : ""}</p> : null}
      </div>
    </Dialog>
  );
}
