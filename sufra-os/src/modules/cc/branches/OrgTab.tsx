/** 1. تنظيم الفروع: the org tree (brands → branches → halls), each branch's profile, hours, receipt and money setup. */
import { useMemo, useState } from "react";
import { Building2, Clock, Copy, MapPin, Plus, Receipt, Store } from "lucide-react";
import { Badge, Button, EmptyState, Input, Segmented, Select, Sheet, Switch, Textarea, useToast } from "@/ui";
import { useLive } from "@/data/hooks";
import type { Brand, BranchProfile, BranchStatus, Interval, OrderType } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { useArea } from "../useAccess";
import { Panel, KV, NumField, PctField } from "./bits";
import { branchCodeFor, buildOrgTree, canTransition, cloneProfile, defaultProfile, hoursFor, isOpenAt, nextStatuses, priceBreakdown, ramadanRange, receiptLines, validateProfile } from "./org";
import { putDoc } from "./docs";
import { useBranches, pct } from "./useBranches";

const STATUS: Record<BranchStatus, { ar: string; en: string; tone: "ok" | "warn" | "neutral" | "danger" }> = {
  draft: { ar: "تحت التجهيز", en: "Draft", tone: "neutral" },
  active: { ar: "شغال", en: "Active", tone: "ok" },
  paused: { ar: "موقوف مؤقتاً", en: "Paused", tone: "warn" },
  closed: { ar: "مقفول", en: "Closed", tone: "danger" },
};
const DAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const TYPES: { id: OrderType; ar: string }[] = [
  { id: "dineIn", ar: "صالة" },
  { id: "takeaway", ar: "تيك أواي" },
  { id: "delivery", ar: "دليفري" },
];
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const ivText = (ivs: Interval[]) => (ivs.length ? ivs.map((i) => `${i.open}–${i.close}`).join("، ") : "مقفول");

export default function OrgTab() {
  const ctx = useBranches();
  const { state, branches, loc, db, perm, staff, today } = ctx;
  const area = useArea();
  const zones = useLive("zones").data;
  const tables = useLive("tables").data;
  const [editing, setEditing] = useState<string | null>(null);
  const [brandOpen, setBrandOpen] = useState<Brand | null>(null);
  const tree = useMemo(() => buildOrgTree(state.brands.map((b) => b.data), branches, state.profiles.map((p) => p.data), zones, tables), [state.brands, branches, state.profiles, zones, tables]);
  const canEdit = area.edit && perm("branches.profile");

  if (!branches.length) return <EmptyState icon={<Building2 />} title="مفيش فروع لسه" body="أضف أول فرع من المخازن والفروع ← الفروع، وبعدين ارجع هنا تكمّل بياناته." />;

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="البراندات" value={state.brands.length} />
        <Tile label="الفروع" value={tree.branches} />
        <Tile label="الصالات" value={tree.halls} />
        <Tile label="الكراسي" value={tree.seats} />
      </div>
      {tree.brands.map((node) => (
        <Panel
          key={node.brand?.id ?? "none"}
          icon={<Store />}
          title={node.brand ? loc(node.brand.name) : "فروع من غير براند"}
          subtitle={node.brand ? `${node.brand.cuisine} · ${node.branches.length} فرع` : "اختار البراند من بيانات الفرع"}
          action={node.brand && canEdit ? <Button size="sm" variant="ghost" onClick={() => setBrandOpen(node.brand)}>تعديل</Button> : null}
        >
          <ul className="grid gap-3 md:grid-cols-2">
            {node.branches.map((b) => {
              const p = b.profile;
              const open = p ? isOpenAt(p, Date.now(), state.settings.org.timezone, state.settings.org.ramadanAuto) : null;
              const st = STATUS[p?.status ?? "draft"];
              const hours = p ? hoursFor(p, today, state.settings.org.ramadanAuto) : null;
              return (
                <li key={b.branch.id} className="rounded-2xl border border-line p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="text-[15px]">{loc(b.branch.name)}</b>
                    {p?.code ? <Badge size="sm" className="num">{p.code}</Badge> : null}
                    {b.branch.isCentral ? <Badge tone="brass" size="sm">مطبخ مركزي</Badge> : null}
                    <Badge tone={st.tone} size="sm">{st.ar}</Badge>
                    {open ? <Badge tone={open.open ? "ok" : "neutral"} size="sm" dot>{open.open ? `فاتح لحد ${open.closesAt}` : open.opensAt ? `بيفتح ${open.opensAt.time}` : "مقفول"}</Badge> : null}
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-[12.5px] text-muted"><MapPin className="size-3.5" />{p ? `${p.area || ""} ${p.city || ""}`.trim() || loc(b.branch.address) : loc(b.branch.address)}</p>
                  {hours ? <p className="mt-1 flex items-center gap-1 text-[12.5px] text-muted"><Clock className="size-3.5" />النهارده: {ivText(hours.intervals)}{hours.source !== "weekly" ? ` (${hours.label})` : ""}</p> : null}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {b.halls.map((h) => <Badge key={h.zone.id} size="sm">{loc(h.zone.name)} · {h.tables} ترابيزة · {h.seats} كرسي</Badge>)}
                    {!b.halls.length ? <span className="text-[12px] text-muted">مفيش صالات متعرفة (الصالة ← تصميم)</span> : null}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(b.branch.id)}>{canEdit ? "البيانات والمواعيد" : "عرض البيانات"}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      ))}
      {canEdit && state.settings.org.multiBrand ? (
        <div>
          <Button variant="secondary" icon={<Plus />} onClick={() => setBrandOpen({ id: `brand-${Date.now().toString(36)}`, name: { ar: "", en: "" }, color: "#9a3412", logo: null, cuisine: "", active: true })}>براند جديد</Button>
        </div>
      ) : null}
      {editing ? <ProfileSheet branchId={editing} onClose={() => setEditing(null)} readOnly={!canEdit} role={staff?.role ?? ""} /> : null}
      {brandOpen ? <BrandSheet brand={brandOpen} onClose={() => setBrandOpen(null)} save={async (b) => { await putDoc(db, { kind: "brand", code: `brand:${b.id}`, name: b.name.ar, branchId: null, data: b }, state.brands.find((x) => x.data.id === b.id)?.id, "branches.brand.save"); setBrandOpen(null); }} /> : null}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="num text-[22px] font-bold">{value}</p>
    </div>
  );
}

function BrandSheet({ brand, onClose, save }: { brand: Brand; onClose: () => void; save: (b: Brand) => Promise<void> }) {
  const [b, setB] = useState(brand);
  return (
    <Sheet open onClose={onClose} title="البراند" footer={<Button disabled={!b.name.ar.trim()} onClick={() => save(b)}>حفظ</Button>}>
      <div className="grid gap-3">
        <Input label="الاسم بالعربي" value={b.name.ar} onChange={(e) => setB({ ...b, name: { ...b.name, ar: e.target.value } })} />
        <Input label="الاسم بالإنجليزي" dir="ltr" value={b.name.en} onChange={(e) => setB({ ...b, name: { ...b.name, en: e.target.value } })} />
        <Input label="نوع المطبخ" value={b.cuisine} onChange={(e) => setB({ ...b, cuisine: e.target.value })} />
        <Input label="اللون" type="color" value={b.color} onChange={(e) => setB({ ...b, color: e.target.value })} />
        <Switch label="البراند شغال" checked={b.active} onChange={(v) => setB({ ...b, active: v })} />
      </div>
    </Sheet>
  );
}

function ProfileSheet({ branchId, onClose, readOnly, role }: { branchId: string; onClose: () => void; readOnly: boolean; role: string }) {
  const { state, branches, loc, db, profileOf, today } = useBranches();
  const { toast } = useToast();
  const s = state.settings;
  const branch = branches.find((b) => b.id === branchId)!;
  const row = profileOf(branchId);
  const usedCodes = state.profiles.filter((x) => x.data.branchId !== branchId).map((x) => x.data.code ?? "").filter(Boolean);
  // an old profile without a code gets the next one under «بادئة كود الفرع»
  const [p, setP] = useState<BranchProfile>(() => (row?.data ? { ...row.data, code: row.data.code || branchCodeFor(branch, usedCodes, s.org.branchCodePrefix) } : defaultProfile(branch, s, usedCodes)));
  const [tab, setTab] = useState<"info" | "hours" | "money" | "receipt">("info");
  const [sample, setSample] = useState(200);
  const errors = validateProfile(p, s);
  const errOf = (f: string) => errors.find((e) => e.field === f)?.message.ar;
  const set = (patch: Partial<BranchProfile>) => setP({ ...p, ...patch });
  const brand = state.brands.find((b) => b.data.id === p.brandId)?.data ?? null;
  const receipt = receiptLines({ header: [], footer: ["شكراً لزيارتكم"] }, brand, p, loc(branch.name), s.org.receiptFooterInherit);

  const save = async (status?: BranchStatus) => {
    const next = status ? { ...p, status, openedOn: status === "active" && !p.openedOn ? new Date().toISOString().slice(0, 10) : p.openedOn } : p;
    if (validateProfile(next, s).length && (status === "active" || next.status === "active")) return toast({ title: "كمّل البيانات الناقصة الأول", tone: "warn" });
    await putDoc(db, { kind: "profile", code: `profile:${branchId}`, name: branch.name.ar, branchId, status: next.status, data: next }, row?.id, status ? `branches.status.${status}` : "branches.profile.save");
    setP(next);
    toast({ title: "اتحفظت بيانات الفرع", tone: "success" });
  };
  const copyFrom = (id: string) => {
    const src = profileOf(id)?.data;
    if (src) setP({ ...cloneProfile(src, branchId), code: p.code, address: p.address, status: p.status, brandId: src.brandId });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      size="lg"
      title={loc(branch.name)}
      description={`${STATUS[p.status].ar}${errors.length ? ` · ${errors.length} بيان ناقص` : ""}`}
      footer={
        readOnly ? null : (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save()}>حفظ</Button>
            {nextStatuses(p.status).filter((to) => canTransition(p.status, to, role)).map((to) => (
              <Button key={to} variant={to === "closed" ? "danger" : "secondary"} onClick={() => save(to)}>{to === "active" ? "تشغيل الفرع" : to === "paused" ? "إيقاف مؤقت" : "قفل نهائي"}</Button>
            ))}
          </div>
        )
      }
    >
      <fieldset disabled={readOnly} className="grid gap-4">
        <Segmented label="أقسام البيانات" value={tab} onChange={setTab} options={[{ value: "info", label: "البيانات" }, { value: "hours", label: "المواعيد" }, { value: "money", label: "الضريبة والخدمة" }, { value: "receipt", label: "الإيصال" }]} />
        {tab === "info" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="كود الفرع" dir="ltr" className="num" value={p.code ?? ""} error={p.code && usedCodes.includes(p.code) ? "الكود ده مستخدم في فرع تاني" : undefined} hint={`بيبدأ بـ ${s.org.branchCodePrefix} من الإعدادات`} onChange={(e) => set({ code: e.target.value.toUpperCase() })} />
            <Select label="البراند" value={p.brandId ?? ""} onChange={(e) => set({ brandId: e.target.value || null })} options={[{ value: "", label: "من غير براند" }, ...state.brands.map((b) => ({ value: b.data.id, label: loc(b.data.name) }))]} />
            <Select label="انسخ الإعداد من فرع" value="" onChange={(e) => copyFrom(e.target.value)} options={[{ value: "", label: "—" }, ...branches.filter((b) => b.id !== branchId && profileOf(b.id)).map((b) => ({ value: b.id, label: loc(b.name) }))]} hint="بينسخ المواعيد والضريبة والإيصال، مش البيانات الرسمية" />
            <Input label="المدينة" value={p.city} onChange={(e) => set({ city: e.target.value })} />
            <Input label="المنطقة" value={p.area} onChange={(e) => set({ area: e.target.value })} />
            <Input label="العنوان" wrapClassName="sm:col-span-2" value={p.address.ar} error={errOf("address")} onChange={(e) => set({ address: { ...p.address, ar: e.target.value } })} />
            <Input label="خط العرض" type="number" step="0.0001" className="num" dir="ltr" value={p.geo?.lat ?? ""} error={errOf("geo")} onChange={(e) => set({ geo: { lat: Number(e.target.value), lng: p.geo?.lng ?? 0 } })} />
            <Input label="خط الطول" type="number" step="0.0001" className="num" dir="ltr" value={p.geo?.lng ?? ""} onChange={(e) => set({ geo: { lat: p.geo?.lat ?? 0, lng: Number(e.target.value) } })} />
            <Input label="التليفون" dir="ltr" inputMode="tel" value={p.phone} error={errOf("phone")} onChange={(e) => set({ phone: e.target.value })} />
            <Input label="واتساب" dir="ltr" inputMode="tel" value={p.whatsapp} error={errOf("whatsapp")} onChange={(e) => set({ whatsapp: e.target.value })} />
            <Input label="الإيميل" dir="ltr" type="email" value={p.email} error={errOf("email")} onChange={(e) => set({ email: e.target.value })} />
            <NumField label="عدد الكراسي (لو مفيش صالات متصممة)" value={p.seats} onChange={(n) => set({ seats: n })} />
            <Input label="رقم التسجيل الضريبي" dir="ltr" className="num" value={p.taxRegNo} error={errOf("taxRegNo")} onChange={(e) => set({ taxRegNo: e.target.value })} />
            <Input label="السجل التجاري" dir="ltr" className="num" value={p.commercialRegNo} error={errOf("commercialRegNo")} onChange={(e) => set({ commercialRegNo: e.target.value })} />
            <Input label="كود الفرع في الفاتورة الإلكترونية" dir="ltr" className="num" value={p.etaBranchCode} error={errOf("etaBranchCode")} onChange={(e) => set({ etaBranchCode: e.target.value })} />
          </div>
        ) : null}
        {tab === "hours" ? (
          <div className="grid gap-4">
            {DAYS.map((d, wd) => (
              <div key={d} className="grid grid-cols-[5rem_1fr] items-center gap-2">
                <span className="text-[13.5px] font-semibold">{d}</span>
                <Input aria-label={`مواعيد ${d}`} dir="ltr" placeholder="12:00-01:00, 17:00-23:00 أو فاضي = مقفول" value={(p.hours[wd] ?? []).map((i) => `${i.open}-${i.close}`).join(", ")} onChange={(e) => set({ hours: { ...p.hours, [wd]: parseIntervals(e.target.value) } })} />
              </div>
            ))}
            {errOf("hours") ? <p className="text-[12.5px] text-danger">{errOf("hours")}</p> : null}
            <Panel title="رمضان" subtitle={s.org.ramadanAuto ? "مواعيد بتغلب على الأسبوع طول الشهر. من غير تواريخ، الشهر بيتحسب من التقويم الهجري (أم القرى)" : "مواعيد بتغلب على الأسبوع طول الشهر"}
              action={<Button size="sm" variant="ghost" onClick={() => { const r = ramadanRange(today); if (r) set({ ramadan: { ...p.ramadan, enabled: true, ...r } }); else toast({ title: "التقويم الهجري مش متاح على الجهاز ده", tone: "warn" }); }}>املا تواريخ رمضان الجاي</Button>}>
              <div className="grid gap-3 sm:grid-cols-3">
                <Switch label="مواعيد رمضان شغالة" checked={p.ramadan.enabled} onChange={(v) => set({ ramadan: { ...p.ramadan, enabled: v } })} />
                <Input label="من" type="date" value={p.ramadan.from} onChange={(e) => set({ ramadan: { ...p.ramadan, from: e.target.value } })} />
                <Input label="لحد" type="date" value={p.ramadan.to} onChange={(e) => set({ ramadan: { ...p.ramadan, to: e.target.value } })} />
                <Input label="المواعيد" wrapClassName="sm:col-span-3" dir="ltr" value={p.ramadan.intervals.map((i) => `${i.open}-${i.close}`).join(", ")} onChange={(e) => set({ ramadan: { ...p.ramadan, intervals: parseIntervals(e.target.value) } })} />
              </div>
            </Panel>
            <Panel title="الإجازات والأيام الخاصة" subtitle="يوم خاص بيغلب على رمضان والأسبوع">
              <ul className="grid gap-2">
                {p.specialDays.map((sd, i) => (
                  <li key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[9rem_1fr_1fr_auto]">
                    <Input aria-label="اليوم" type="date" value={sd.date} onChange={(e) => set({ specialDays: p.specialDays.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)) })} />
                    <Input aria-label="المناسبة" value={sd.label} placeholder="عيد الفطر" onChange={(e) => set({ specialDays: p.specialDays.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                    <Input aria-label="المواعيد" dir="ltr" disabled={sd.closed} value={sd.intervals.map((x) => `${x.open}-${x.close}`).join(", ")} onChange={(e) => set({ specialDays: p.specialDays.map((x, j) => (j === i ? { ...x, intervals: parseIntervals(e.target.value) } : x)) })} />
                    <Switch label="مقفول" checked={sd.closed} onChange={(v) => set({ specialDays: p.specialDays.map((x, j) => (j === i ? { ...x, closed: v } : x)) })} />
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="ghost" icon={<Plus />} className="mt-2" onClick={() => set({ specialDays: [...p.specialDays, { date: "", label: "", closed: true, intervals: [] }] })}>يوم خاص</Button>
            </Panel>
          </div>
        ) : null}
        {tab === "money" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="العملة" value={p.currency} onChange={(e) => set({ currency: e.target.value as BranchProfile["currency"] })} options={[{ value: "EGP", label: "جنيه مصري" }, { value: "SAR", label: "ريال سعودي" }]} />
            <Select label="الأسعار" value={p.vatMode} onChange={(e) => set({ vatMode: e.target.value as BranchProfile["vatMode"] })} options={[{ value: "inclusive", label: "شاملة الضريبة" }, { value: "exclusive", label: "الضريبة بتتضاف" }]} />
            <PctField label="ضريبة القيمة المضافة" bp={p.vatBp} onChange={(bp) => set({ vatBp: bp })} />
            {TYPES.map((t) => <PctField key={t.id} label={`خدمة ${t.ar}`} bp={p.serviceBp[t.id]} onChange={(bp) => set({ serviceBp: { ...p.serviceBp, [t.id]: bp } })} />)}
            <div className="sm:col-span-2">
              <NumField label="جرّب على مبلغ (جنيه)" value={sample} onChange={setSample} />
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {TYPES.map((t) => {
                  const b = priceBreakdown(major(sample), p, t.id);
                  return (
                    <div key={t.id} className="rounded-xl border border-line p-3">
                      <p className="mb-1 font-semibold">{t.ar}</p>
                      <KV k="الصافي" v={<Money u={b.net} />} />
                      <KV k={`خدمة ${pct(p.serviceBp[t.id])}`} v={<Money u={b.service} />} />
                      <KV k={`ضريبة ${pct(p.vatBp)}`} v={<Money u={b.vat} />} />
                      <KV k="الإجمالي" v={<Money u={b.total} />} />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}
        {tab === "receipt" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-3">
              <Textarea label="سطور زيادة في أول الإيصال" rows={3} value={p.receiptHeader.join("\n")} onChange={(e) => set({ receiptHeader: lines(e.target.value) })} />
              <Textarea label="سطور آخر الإيصال" hint={s.org.receiptFooterInherit ? "بتتضاف قبل سطور الشركة" : "بتحل محل سطور الشركة"} rows={3} value={p.receiptFooter.join("\n")} onChange={(e) => set({ receiptFooter: lines(e.target.value) })} />
            </div>
            <div className="rounded-xl border border-dashed border-line bg-surface-2 p-4 text-center font-mono text-[12.5px] leading-6" aria-label="معاينة الإيصال">
              <Receipt className="mx-auto mb-1 size-4 text-muted" />
              {receipt.header.map((l, i) => <p key={`h${i}`}>{l}</p>)}
              <p className="my-2 text-muted">— — — — — —</p>
              {receipt.footer.map((l, i) => <p key={`f${i}`}>{l}</p>)}
            </div>
          </div>
        ) : null}
      </fieldset>
      {!readOnly && !row ? <p className="mt-3 flex items-center gap-1 text-[12.5px] text-muted"><Copy className="size-3.5" />الفرع ده لسه ماتسجلتش بياناته: اتملت بالإعدادات العامة.</p> : null}
    </Sheet>
  );
}

function Money({ u }: { u: number }) {
  const { money } = useBranches();
  return <span className="num">{money(u)}</span>;
}

/** "12:00-01:00, 17:00-23:00" → intervals (bad pieces are dropped) */
export function parseIntervals(s: string): Interval[] {
  return s
    .split(/[,،]/)
    .map((x) => x.trim().split(/\s*[-–]\s*/))
    .filter((x) => x.length === 2 && /^\d{1,2}:\d{2}$/.test(x[0]) && /^\d{1,2}:\d{2}$/.test(x[1]))
    .map(([open, close]) => ({ open: open.padStart(5, "0"), close: close.padStart(5, "0") }));
}
