/** 4- ثوابت النظام: the definitions of the document, in tabs by the main menu they belong to (2026-11-22): المخازن والفروع, التصنيع، الحسابات (خدمة التوصيل صارت قائمة رئيسية لوحدها في الإعدادات). */
import { AreaGate, useArea } from "../useAccess";
import { useState, type ReactNode } from "react";
import { Factory, Landmark, Plus, Settings2, Trash2, Warehouse, X } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import { RouteTabs } from "@/modules/marketing/ui";
import { useDb, useDbNow, useLive } from "@/data/hooks";
import type { CodeRange, MfgCategoryDef, MfgLists, MfgSettings, MfgUnitDef, RawCatKind, StoreTypeDef } from "@/data/types";
import { RAW_KIND_LABEL, rawKinds } from "@/modules/production/methodSetup";
import { uuid } from "@/lib/id";
import { PageHeader } from "@/shell/PageHeader";
import { Num } from "@/modules/production/ui";
import { Button, Card, CardHeader, EmptyState, IconButton, Input, Select, useToast } from "@/ui";
import { cn } from "@/lib/cn";
import { codeRanges, rangeProblem, rawRanges, specOf, STORE_TYPES, type CodeKind } from "../lib";
import { useCc } from "../useCc";
import FinanceConstants from "./FinanceConstants";
import { DraftScope, useDrafts } from "../Drafts";
import { FINANCE_ON } from "../finance/flag";

/** what each recipe kind is and where it is used (Saqr 2026-11-28), from the rules of the recipe lists (recipeItems) */
const RECIPE_HELP = {
  main: "المنتج المصنع النهائي اللي بيدخل في أصناف البيع (زي البرجر أو الكوردن بلو). ممكن يدخل في مكوناتها وصفات فرعية وجزئية ومواد خام.",
  sub: "منتج نص مصنع بيدخل في وصفة رئيسية (زي صوص أو عجينة). ممكن يدخل في مكوناتها وصفات جزئية ومواد خام، ومينفعش يدخل فيها وصفة رئيسية.",
  marinade: "أصغر وصفة (زي التتبيلة أو خلطة البهارات) بتدخل في الوصفات الرئيسية والفرعية. مكوناتها مواد خام بس، ووزنها بيتحسب كوزن تتبيلة في التشغيلة.",
} as const;

const BASE_LABEL: Record<MfgUnitDef["base"], string> = { g: "وزن (جرام)", ml: "حجم (مل)", pc: "عدد (قطعة)" };

export default function ConstantsPage() {
  // خدمة التوصيل moved to its own main menu (2026-11-23): an old link still lands there
  if (useLocation().pathname.replace(/\/+$/, "").endsWith("/constants/delivery")) return <Navigate to="/delivery" replace />;
  // التعديلات بتتنفذ بعد «حفظ التعديلات» بس (Saqr 2026-12-08)
  return <AreaGate id="constants"><DraftScope><ConstantsPageBody /></DraftScope></AreaGate>;
}

/** the main menus that have constants (المستخدمين keeps its roles on its own screen) */
const CONSTANT_TABS = [
  { to: "/constants", end: true, label: "المخازن والفروع", icon: <Warehouse /> },
  { to: "/constants/mfg", label: "التصنيع", icon: <Factory /> },
  ...(FINANCE_ON ? [{ to: "/constants/finance", label: "الحسابات", icon: <Landmark /> }] : []),
];

function ConstantsPageBody() {
  const path = useLocation().pathname.replace(/\/+$/, "");
  const tab = path.endsWith("/mfg") ? "mfg" : path.endsWith("/finance") ? "finance" : path.endsWith("/ops") ? "ops" : "stores";
  const readOnly = !useArea().edit;
  const cc = useCc();
  const db = useDb();
  const prod = cc.prod;
  const s = prod.settings;
  const saleCats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data;
  const locations = useLive("storageLocations").data;
  const { toast } = useToast();
  const drafts = useDrafts();
  const dbNow = useDbNow();
  if (!s) return <EmptyState icon={<Settings2 />} title="لا توجد ثوابت لهذا المطعم" />;
  const lists = cc.lists;
  const patch = (p: Partial<MfgSettings>) => db.update("mfgSettings", s.id, p);
  const setLists = (p: Partial<MfgLists>) => patch({ lists: { ...lists, ...p } });
  const cats = prod.categories;
  const setCat = (id: string, p: Partial<MfgCategoryDef>) => patch({ productCategories: cats.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  const usedCats = new Set(prod.products.map((x) => x.category));
  const burgerCats = new Set(prod.products.filter((x) => x.method === "burger").map((x) => x.category));
  const usedRawCats = new Set(cc.raws.map((i) => specOf(i, lists).category));
  const usedTypes = new Set<string>([...locations.map((l) => l.type ?? ""), ...cc.raws.map((i) => specOf(i, lists).storeType ?? ""), ...prod.products.map((x) => x.storeType ?? "")].filter(Boolean));
  // مدى أكواد كل فئة: a new item takes the next free code of its category
  const ranges: Record<CodeKind, Record<string, CodeRange>> = {
    raw: rawRanges(lists, cc.raws),
    sale: codeRanges(lists.codeRanges?.sale, saleCats.map((c) => c.id)),
    product: codeRanges(lists.codeRanges?.product, cats.map((c) => c.id)),
  };
  const saveRange = (kind: CodeKind, key: string, next: CodeRange) => setLists({ codeRanges: { ...lists.codeRanges, [kind]: { ...ranges[kind], [key]: next } } });
  // تعديل اسم فئة خام: the list, its code range, the meat and packaging choices and every raw material of the category follow the new name
  const renameRawCat = async (old: string, typed: string): Promise<boolean> => {
    const next = typed.trim();
    if (!next || next === old) return false;
    // renaming moves raw materials now, so the changes held before it are saved first
    if (drafts?.dirty && !(await drafts.save())) return false;
    if (lists.rawCategories.includes(next)) {
      toast({ tone: "error", title: "الاسم مستخدم", description: `فيه فئة خام تانية اسمها ${next}` });
      return false;
    }
    const raw = Object.fromEntries(Object.entries(ranges.raw).map(([k, v]) => [k === old ? next : k, v]));
    const packCat = lists.packagingCategory ?? lists.rawCategories.find((c) => c.includes("تغليف")) ?? "";
    const meatCat = lists.meatCategory ?? lists.rawCategories.find((c) => c.includes("لحوم")) ?? "";
    const kinds: Record<string, RawCatKind> = Object.fromEntries(Object.entries(rawKinds(lists)).map(([k, v]) => [k === old ? next : k, v]));
    const moved = cc.raws.filter((i) => specOf(i, lists).category === old);
    await dbNow.update("mfgSettings", s.id, { lists: { ...lists, rawCategories: lists.rawCategories.map((c) => (c === old ? next : c)), codeRanges: { ...lists.codeRanges, raw }, rawCategoryKinds: kinds, ...(meatCat === old ? { meatCategory: next } : {}), ...(packCat === old ? { packagingCategory: next } : {}) } });
    for (const i of moved) await dbNow.update("stockItems", i.id, i.spec ? { spec: { ...i.spec, category: next } } : { note: next });
    toast({ tone: "success", title: "تم تعديل اسم الفئة", description: moved.length ? `اتنقل معاها ${moved.length} مادة خام` : undefined });
    return true;
  };
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Settings2 />} title="ثوابت النظام" />
      {/* one tab per main menu, holding the constants its screens choose from */}
      <RouteTabs label="ثوابت النظام" items={CONSTANT_TABS} />
      {readOnly ? <p className="rounded-xl border border-line px-3 py-2 text-[13.5px] text-muted">للمشاهدة بس: الدور بتاعك مالوش صلاحية تعديل ثوابت النظام.</p> : null}
      {tab === "finance" ? <FinanceConstants readOnly={readOnly} /> : null}
      {tab === "ops" ? <Navigate to="/ops-settings" replace /> : null}
      {/* without تعديل every field and button of the page is locked */}
      <fieldset disabled={readOnly} className={tab === "finance" || tab === "ops" ? "hidden" : "contents"}>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {tab === "stores" ? (
          <>
        <Chips title="تعريف وحدة التخزين لمواد الخام" subtitle="حذف الوحدة من هنا يشيلها من القائمة فقط، والخامات المسجلة بها تفضل كما هي" values={lists.storageUnits} onChange={(storageUnits) => setLists({ storageUnits })} placeholder="وحدة تخزين جديدة" />

        <StoreTypesCard lists={lists} setLists={setLists} used={usedTypes} />

        <Card className="lg:col-span-2">
          <CardHeader title="تعريف فئات مواد الخام" subtitle="طبيعة الفئة (لحوم، دجاج، تغليف) بيعرف منها النظام القوايم في تعريف المنتجات والباكيج والحسابات. ولكل فئة مدى أكواد: الخام الجديد ياخد أول كود فاضي في فئته" />
          <CompactList cols={RANGE_COLS} head={["اسم الفئة", "طبيعة الفئة", "بداية الكود", "عدد الأصناف", "الأكواد", ""]} wide>
            {lists.rawCategories.map((c) => (
              <CompactRow key={c} cols={RANGE_COLS}>
                <SmallInput aria-label="اسم الفئة" defaultValue={c} onBlur={(e) => { const el = e.target; void renameRawCat(c, el.value).then((ok) => { if (!ok) el.value = c; }); }} />
                <select aria-label="طبيعة الفئة" className="h-9 min-w-0 rounded-lg border border-line bg-surface px-2 text-[13px]" value={rawKinds(lists)[c] ?? ""}
                  onChange={(e) => { const k = { ...rawKinds(lists) }; if (e.target.value) k[c] = e.target.value as RawCatKind; else delete k[c]; void setLists({ rawCategoryKinds: k }); }}>
                  {(Object.keys(RAW_KIND_LABEL) as (RawCatKind | "")[]).map((k) => <option key={k} value={k}>{RAW_KIND_LABEL[k]}</option>)}
                </select>
                <RangeInputs id={c} ranges={ranges.raw} nameOf={(k) => k} onSave={(r) => saveRange("raw", c, r)} />
                <IconButton size="sm" label={usedRawCats.has(c) ? "مستخدمة في مواد خام" : "حذف"} disabled={usedRawCats.has(c)} onClick={() => setLists({ rawCategories: lists.rawCategories.filter((x) => x !== c) })}><Trash2 /></IconButton>
              </CompactRow>
            ))}
          </CompactList>
          <AddForm placeholder="فئة خام جديدة" onAdd={(v) => !lists.rawCategories.includes(v) && setLists({ rawCategories: [...lists.rawCategories, v] })} />
        </Card>

          </>
        ) : (
          <>
        <Card>
          <CardHeader title="تعريف وحدة التصنيع لمواد الخام" action={<Button size="sm" variant="outline" icon={<Plus />} onClick={() => setLists({ mfgUnits: [...lists.mfgUnits, { name: "وحدة جديدة", base: "g", factor: 1 }] })}>وحدة جديدة</Button>} />
          <ul className="grid gap-2 px-5 pb-5">
            {lists.mfgUnits.map((u, i) => (
              <li key={i} className="grid items-end gap-2 rounded-xl border border-line p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_auto]">
                <Input label="الاسم" defaultValue={u.name} onBlur={(e) => e.target.value.trim() && e.target.value !== u.name && setLists({ mfgUnits: lists.mfgUnits.map((x, j) => (j === i ? { ...x, name: e.target.value.trim() } : x)) })} />
                <Select label="النوع" value={u.base} onChange={(e) => setLists({ mfgUnits: lists.mfgUnits.map((x, j) => (j === i ? { ...x, base: e.target.value as MfgUnitDef["base"] } : x)) })} options={(Object.keys(BASE_LABEL) as MfgUnitDef["base"][]).map((b) => ({ value: b, label: BASE_LABEL[b] }))} />
                <Num label="تساوي" value={u.factor} onChange={(n) => setLists({ mfgUnits: lists.mfgUnits.map((x, j) => (j === i ? { ...x, factor: n > 0 ? n : 1 } : x)) })} />
                <IconButton label="حذف" disabled={lists.mfgUnits.length <= 1} onClick={() => setLists({ mfgUnits: lists.mfgUnits.filter((_, j) => j !== i) })}><Trash2 /></IconButton>
              </li>
            ))}
          </ul>
        </Card>

        <Chips title="عدد الوجبات في تصنيع صنف" subtitle="الأزرار الجاهزة اللي بيختار منها الشيف عدد الوجبات (بيضرب كميات الوصفة)" placeholder="رقم جديد، مثلا 3"
          values={(lists.mealOptions?.length ? lists.mealOptions : [0.5, 1, 2, 4, 8]).map(String)}
          onChange={(v) => { const n = [...new Set(v.map((x) => Number(x.replace(",", "."))).filter((x) => Number.isFinite(x) && x > 0))].sort((a, b) => a - b); if (n.length) setLists({ mealOptions: n }); }} />
        <Chips title="طريقة التخزين" subtitle="القائمة المعرفة مسبقاً في بيانات المنتج المصنع" values={s.storageMethods} onChange={(storageMethods) => patch({ storageMethods })} placeholder="طريقة تخزين جديدة" />
        {/* فئات أصناف البيع بتتعرف من المنيو بس (Saqr 2026-11-28 11:03) */}
        <Card>
          <CardHeader title="تعريف فئات الأصناف المصنعة" subtitle="كود الفئة هو أول رقم في رقم التشغيلة. علّم «فيها برجر؟» على الفئة اللي فيها منتجات برجر (لحم أو دجاج بيتحدد على كل منتج)"
            action={<Button size="sm" variant="outline" icon={<Plus />} onClick={() => patch({ productCategories: [...cats, { id: uuid(), name: { ar: "فئة جديدة", en: "New category" }, code: Math.max(0, ...cats.map((c) => c.code)) + 1, burger: null }] })}>فئة جديدة</Button>} />
          <CompactList cols={PRODUCT_COLS} head={["اسم الفئة", "كود الفئة", "فيها برجر؟", "بداية الكود", "عدد الأصناف", ""]}>
            {cats.map((c) => (
              <CompactRow key={c.id} cols={PRODUCT_COLS}>
                <SmallInput aria-label="اسم الفئة" defaultValue={c.name.ar} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name.ar && setCat(c.id, { name: { ar: e.target.value.trim(), en: e.target.value.trim() } })} />
                <SmallInput aria-label="كود الفئة" inputMode="numeric" dir="ltr" className="num" defaultValue={String(c.code)} onBlur={(e) => { const n = Math.max(0, Math.round(Number(e.target.value) || 0)); if (n !== c.code) setCat(c.id, { code: n }); }} />
                <label className="flex items-center justify-center" title={c.burger && burgerCats.has(c.id) ? "فيها منتجات برجر" : undefined}>
                  <input type="checkbox" aria-label={`${c.name.ar}: فيها برجر`} className="size-5 accent-[var(--sf-primary)]" checked={!!c.burger} disabled={!!c.burger && burgerCats.has(c.id)} onChange={(e) => setCat(c.id, { burger: e.target.checked ? "beef" : null })} />
                </label>
                <RangeInputs noText id={c.id} ranges={ranges.product} nameOf={(k) => cats.find((x) => x.id === k)?.name.ar ?? ""} onSave={(r) => saveRange("product", c.id, r)} />
                <IconButton size="sm" label={usedCats.has(c.id) ? "فيها منتجات، انقلها أولاً" : "حذف"} disabled={usedCats.has(c.id)} onClick={() => patch({ productCategories: cats.filter((x) => x.id !== c.id) })}><Trash2 /></IconButton>
              </CompactRow>
            ))}
          </CompactList>
          <div className="pb-4" />
        </Card>


        <Card className="lg:col-span-2">
          <CardHeader title="تعريف اسماء الوصفات" subtitle="الرئيسية، الفرعية، الجزئية. تحت كل اسم: الوصفة دي إيه وبتستخدم في إيه" />
          <div className="grid gap-3 px-5 pb-5 sm:grid-cols-3">
            {(["main", "sub", "marinade"] as const).map((k) => (
              <div key={k} className="grid content-start gap-2">
                <Input label={k === "main" ? "الرئيسية" : k === "sub" ? "الفرعية" : "الجزئية"} defaultValue={lists.recipeNames[k]} onBlur={(e) => e.target.value.trim() && e.target.value !== lists.recipeNames[k] && setLists({ recipeNames: { ...lists.recipeNames, [k]: e.target.value.trim() } })} />
                <p className="rounded-lg bg-surface-2 px-3 py-2 text-[13px] leading-relaxed text-muted">{RECIPE_HELP[k]}</p>
              </div>
            ))}
          </div>
        </Card>

          </>
        )}
      </div>
      </fieldset>
    </div>
  );
}

function Chips({ title, subtitle, values, onChange, placeholder, used }: { title: ReactNode; subtitle?: ReactNode; values: string[]; onChange: (v: string[]) => void; placeholder: string; used?: Set<string> }) {
  const [text, setText] = useState("");
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} />
      <div className="grid gap-3 px-5 pb-5">
        <div className="flex flex-wrap gap-1.5">
          {values.map((m) => (
            <span key={m} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 py-1 ps-3 pe-1 text-[13.5px] font-semibold">
              {m}
              {used?.has(m) ? <span className="pe-2" title="مستخدمة في مواد خام" /> : <button type="button" aria-label="حذف" className="grid size-6 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-ink" onClick={() => onChange(values.filter((x) => x !== m))}><X className="size-3.5" /></button>}
            </span>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = text.trim(); if (v && !values.includes(v)) onChange([...values, v]); setText(""); }}>
          <Input wrapClassName="flex-1" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="outline" icon={<Plus />}>إضافة</Button>
        </form>
      </div>
    </Card>
  );
}

/* ───── compact lists (Saqr 2026-11-28: categories smaller and easier to handle): one short row per category ───── */
const RANGE_COLS = "grid-cols-[minmax(0,1fr)_84px_76px_76px_auto] sm:grid-cols-[minmax(0,1fr)_100px_96px_96px_110px_auto]";
const PRODUCT_COLS = "grid-cols-[minmax(0,1fr)_52px_56px_72px_72px_auto]";
const TYPE_COLS = "grid-cols-[minmax(0,1fr)_96px_auto]";

function CompactList({ cols, head, children, wide }: { cols: string; head: string[]; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("grid gap-1 px-5 pb-3", wide && "lg:max-w-3xl")}>
      <div className={cn("grid items-center gap-2 px-1 text-[12px] font-semibold text-muted", cols)}>
        {head.map((h, i) => <span key={i} className={cn(h === "الأكواد" && "max-sm:hidden")}>{h}</span>)}
      </div>
      {children}
    </div>
  );
}
function CompactRow({ cols, children }: { cols: string; children: ReactNode }) {
  return <div className={cn("grid items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-surface-2", cols)}>{children}</div>;
}
function SmallInput({ className, ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cn("h-9 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-[14px] outline-none focus:border-brass disabled:opacity-60", className)} />;
}

/** أنواع المخازن: the four fixed ones, and the ones the restaurant adds with their temperature (Saqr 2026-11-28) */
function StoreTypesCard({ lists, setLists, used }: { lists: MfgLists; setLists: (p: Partial<MfgLists>) => void; used: Set<string> }) {
  const extra = lists.storeTypes ?? [];
  const [name, setName] = useState("");
  const [temp, setTemp] = useState("");
  const { toast } = useToast();
  const tempOf = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
  const save = (next: StoreTypeDef[]) => setLists({ storeTypes: next });
  const add = () => {
    const n = name.trim();
    if (!n) return;
    if ([...STORE_TYPES, ...extra].some((t) => t.name === n || t.name.replace(/^مخزن\s+/, "") === n.replace(/^مخزن\s+/, ""))) return toast({ tone: "error", title: "النوع موجود" });
    save([...extra, { id: `t-${uuid().slice(0, 8)}`, name: n, temp: tempOf(temp) }]);
    setName("");
    setTemp("");
  };
  return (
    <Card>
      <CardHeader title="أنواع المخازن ودرجة حرارتها" subtitle="يختار منها نوع المخزن، ونوع تخزين الخام، ونوع مخزن المنتج المصنع. الأربعة الأولى ثابتة" />
      <CompactList cols={TYPE_COLS} head={["النوع", "الحرارة °", ""]}>
        {STORE_TYPES.map((t) => (
          <CompactRow key={t.id} cols={TYPE_COLS}>
            <span className="px-2.5 text-[14px] font-semibold">{t.name}</span>
            <span className="num px-2.5 text-[14px] text-muted" dir="ltr">{t.temp != null ? `${t.temp}°` : "—"}</span>
            <span className="w-8 text-center text-[11px] text-faint">ثابت</span>
          </CompactRow>
        ))}
        {extra.map((t) => (
          <CompactRow key={t.id} cols={TYPE_COLS}>
            <SmallInput aria-label="اسم النوع" defaultValue={t.name} onBlur={(e) => { const v = e.target.value.trim(); if (!v) e.target.value = t.name; else if (v !== t.name) save(extra.map((x) => (x.id === t.id ? { ...x, name: v } : x))); }} />
            <SmallInput aria-label="درجة الحرارة" inputMode="numeric" dir="ltr" className="num" placeholder="—" defaultValue={t.temp != null ? String(t.temp) : ""} onBlur={(e) => { const v = tempOf(e.target.value); if (v !== t.temp) save(extra.map((x) => (x.id === t.id ? { ...x, temp: v } : x))); }} />
            <IconButton size="sm" label={used.has(t.id) ? "مستخدم في مخازن أو أصناف" : "حذف"} disabled={used.has(t.id)} onClick={() => save(extra.filter((x) => x.id !== t.id))}><Trash2 /></IconButton>
          </CompactRow>
        ))}
      </CompactList>
      <form className="grid grid-cols-[minmax(0,1fr)_96px_auto] gap-2 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <SmallInput placeholder="نوع مخزن جديد" value={name} onChange={(e) => setName(e.target.value)} />
        <SmallInput placeholder="الحرارة" inputMode="numeric" dir="ltr" className="num" value={temp} onChange={(e) => setTemp(e.target.value)} />
        <Button type="submit" size="sm" variant="outline" icon={<Plus />}>إضافة</Button>
      </form>
    </Card>
  );
}

function AddForm({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form className="flex gap-2 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); const v = text.trim(); if (v) onAdd(v); setText(""); }}>
      <Input wrapClassName="flex-1" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" variant="outline" icon={<Plus />}>إضافة</Button>
    </form>
  );
}

/** بداية الكود وعدد الأصناف for one category, as row cells: refused when it crosses the range of another category. */
function RangeInputs({ id, ranges, nameOf, onSave, noText }: { noText?: boolean; id: string; ranges: Record<string, CodeRange>; nameOf: (key: string) => string; onSave: (r: CodeRange) => void }) {
  const { toast } = useToast();
  const [bump, setBump] = useState(0);
  const r = ranges[id] ?? { from: 1, count: 100 };
  const change = (from: number, count: number) => {
    if (from === r.from && count === r.count) return;
    const problem = rangeProblem(id, { from, count }, ranges, nameOf);
    if (problem) {
      toast({ tone: "error", title: "المدى غير مقبول", description: problem });
      setBump((n) => n + 1); // put the typed numbers back
      return;
    }
    onSave({ from, count });
  };
  const k = `${r.from}:${r.count}:${bump}`;
  return (
    <>
      <SmallInput key={`f${k}`} aria-label="بداية الكود" inputMode="numeric" dir="ltr" className="num" defaultValue={String(r.from)} onBlur={(e) => change(Number(e.target.value), r.count)} />
      <SmallInput key={`c${k}`} aria-label="عدد الأصناف" inputMode="numeric" dir="ltr" className="num" defaultValue={String(r.count)} onBlur={(e) => change(r.from, Number(e.target.value))} />
      {noText ? null : <span className="num text-[12.5px] text-muted max-sm:hidden" dir="ltr">{r.from} – {r.from + r.count - 1}</span>}
    </>
  );
}
