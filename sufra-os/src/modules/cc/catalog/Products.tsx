/** 3.2 المنتجات المصنعة: the table of products, add and edit. The recipe itself is defined under التصنيع > الوصفات. */
import { useArea } from "../useAccess";
import { searchHit } from "@/lib/search";
import { useMemo, useState } from "react";
import { ChefHat, Plus, Search, Trash2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { MfgChickenMode, MfgCut, MfgMethod, MfgMethodSetup, MfgProduct, MfgStorageTemp } from "@/data/types";
import { rawCatOf, rawCatsOf, setupOf } from "@/modules/production/methodSetup";
import { uuid } from "@/lib/id";
import { Num } from "@/modules/production/ui";
import { categoryName } from "@/modules/production/useProduction";
import { Button, Card, Dialog, EmptyState, IconButton, Input, Select, Table, Textarea, useToast, type Column } from "@/ui";
import { codeRanges, nextCodeIn, num, productStoreType, storeTypeOptions, storeTemp, storeTypeName, tempOfStoreType } from "../lib";
import { ExportButton, ImageField, ReadOnly } from "../ui";
import { sheetCode, sheetNumber } from "../xlsx";
import { useCc, type Cc } from "../useCc";
import { BulkBar, useSelection, type DeleteResult } from "./Bulk";
import { ExcelImport, type ImportField, type ImportPlan } from "./Import";
import { HAS_MOVES, IN_REQUEST, stockItemUse } from "./usage";
import { deleteVoidBatch } from "@/modules/production/ops";
import { importTick } from "../importProgress";

const FIELDS: ImportField[] = [
  { key: "كود المنتج", aliases: ["الكود", "كود", "رقم الصنف", "كود الصنف", "code", "sku"] },
  { key: "اسم المنتج", aliases: ["الاسم", "اسم الصنف", "الصنف", "name"] },
  { key: "فئة المنتج", aliases: ["الفئة", "فئة", "المجموعة", "القسم", "category"] },
  { key: "طريقة التخزين" },
  { key: "كمية وحدة التخزين", aliases: ["الكمية في وحدة التخزين"] },
  { key: "صلاحية المنتج", aliases: ["الصلاحية", "مدة الصلاحية", "ايام الصلاحية"] },
  { key: "وزن الحصة", aliases: ["وزن البورشن", "الحصة"] },
];
/** كود المنتج as the system writes it: a bare number in the file is the same code (12 = M012) */
const productCode = (v: string | undefined) => {
  const c = sheetCode(v).toUpperCase();
  return /^\d+$/.test(c) ? `M${c.padStart(3, "0")}` : c;
};

/** طريقة التصنيع, as the document lists the methods (5.1) */
export const METHOD_OPTIONS: { value: string; method: MfgMethod; mode: MfgChickenMode | null; label: string }[] = [
  { value: "weight", method: "weight", mode: null, label: "تصنيع مباشر للمنتج يخزن بالوزن" },
  { value: "portion", method: "portion", mode: null, label: "تصنيع مباشر للمنتج يخزن بحصة محددة (بورشن)" },
  { value: "chicken:weight", method: "chicken", mode: "weight", label: "من مادة خام واحدة: تصنيع مباشر لمنتج بالوزن" },
  { value: "chicken:pre_count", method: "chicken", mode: "pre_count", label: "من مادة خام واحدة: متبل قبل العد" },
  { value: "chicken:post_count", method: "chicken", mode: "post_count", label: "من مادة خام واحدة: متبل بعد العد" },
  { value: "burger", method: "burger", mode: null, label: "تصنيع البرجر (لحم / دجاج)" },
];
export const methodValue = (p: Pick<MfgProduct, "method" | "chickenMode">) => (p.method === "chicken" ? `chicken:${p.chickenMode ?? "weight"}` : p.method);
export const methodLabel = (p: Pick<MfgProduct, "method" | "chickenMode">) => METHOD_OPTIONS.find((o) => o.value === methodValue(p))?.label ?? "";
export const TEMP_LABEL: Record<MfgStorageTemp, string> = { chilled: "تبريد 5°", frozen: "تجميد -17°", room: "الغرفة 25°" };
const unitOf = (method: MfgMethod, mode: MfgChickenMode | null): "kg" | "pc" => (method === "weight" || (method === "chicken" && (mode ?? "weight") === "weight") ? "kg" : "pc");

export default function Products() {
  const cc = useCc();
  const db = useDb();
  const prod = cc.prod;
  const { can, staff } = useSession();
  const recipes = useLive("recipes").data;
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<MfgProduct | "new" | null>(null);
  const area = useArea();
  const manage = can("production.manage");
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return prod.products.filter((p) => (!cat || p.category === cat) && searchHit(n, p.name.ar, p.code));
  }, [prod.products, q, cat]);
  const sel = useSelection(rows, (p) => p.id);
  const columns: Column<MfgProduct>[] = [
    ...(manage ? [sel.column] : []),
    { key: "code", header: "كود المنتج", cell: (p) => <span className="num text-muted">{p.code}</span> },
    { key: "name", header: "اسم المنتج", cell: (p) => <span className="font-semibold">{p.name.ar}</span> },
    { key: "cat", header: "فئة المنتج", cell: (p) => categoryName(prod.categories, p.category).ar },
    { key: "unit", header: "وحدة التصنيع", hideOnMobile: true, cell: (p) => p.mfgUnit ?? (p.unit === "kg" ? "كيلو" : "قطعة") },
    { key: "sm", header: "طريقة التخزين", hideOnMobile: true, cell: (p) => p.storageMethod || "—" },
    { key: "sq", header: "كمية وحدة التخزين", align: "end", hideOnMobile: true, cell: (p) => (p.storageQty ? <span className="num">{num(p.storageQty)}</span> : "—") },
    { key: "stype", header: "نوع المخزن", hideOnMobile: true, cell: (p) => storeTypeName(productStoreType(p)) },
    { key: "temp", header: "درجة حرارة التخزين", hideOnMobile: true, cell: (p) => <span className="num" dir="ltr">{storeTemp(productStoreType(p))}</span> },
    { key: "life", header: "صلاحية المنتج", align: "end", cell: (p) => <span className="num">{p.shelfLifeDays} يوم</span> },
    { key: "por", header: "وزن الحصة", align: "end", hideOnMobile: true, cell: (p) => (p.portionGrams ? <span className="num">{p.portionGrams} جم</span> : "—") },
    { key: "m", header: "طريقة التصنيع", hideOnMobile: true, cell: (p) => <span className="text-[13px]">{methodLabel(p)}</span> },
  ];
  // `dry`: only say what the file would add and edit (the review step); nothing is written
  const importRows = async (sheet: Record<string, string>[], dry: boolean): Promise<ImportPlan> => {
    const plan: ImportPlan = { added: [], updated: [], skipped: 0 };
    const fresh = new Set<string>();
    const byCode = new Map(prod.products.map((p) => [p.code.toUpperCase(), p]));
    const catByName = new Map(prod.categories.map((c) => [c.name.ar.trim(), c]));
    const store = cc.warehouses.find((l) => l.type === "products")?.id ?? prod.settings?.productLocationId ?? null;
    let sort = prod.products.length;
    for (const [ri, r] of sheet.entries()) {
      await importTick(ri, sheet.length);
      const code = productCode(r["كود المنتج"]);
      if (!code) {
        plan.skipped++;
        continue;
      }
      const has = (k: string) => (r[k] ?? "").trim() !== "";
      const cur = byCode.get(code);
      const n = has("اسم المنتج") ? r["اسم المنتج"].trim() : (cur?.name.ar ?? "");
      const c = has("فئة المنتج") ? catByName.get(r["فئة المنتج"].trim()) : undefined;
      // a new product needs a name and a category defined in the constants (the batch number starts with it)
      const ok = cur ? true : !!n && !!c;
      if (dry || !ok) {
        if (cur) plan.updated.push({ code, name: n });
        else if (fresh.has(code)) continue;
        else if (ok) (fresh.add(code), plan.added.push({ code, name: n }));
        else plan.skipped++;
        continue;
      }
      const patch = {
        ...(has("طريقة التخزين") ? { storageMethod: r["طريقة التخزين"].trim() } : {}),
        ...(has("كمية وحدة التخزين") ? { storageQty: sheetNumber(r["كمية وحدة التخزين"]) || null } : {}),
        ...(has("صلاحية المنتج") ? { shelfLifeDays: Math.round(sheetNumber(r["صلاحية المنتج"])) } : {}),
        ...(has("وزن الحصة") ? { portionGrams: sheetNumber(r["وزن الحصة"]) || null } : {}),
      };
      if (cur) {
        const name = { ar: n, en: cur.name.en && cur.name.en !== cur.name.ar ? cur.name.en : n };
        await db.update("mfgProducts", cur.id, { name, ...(c ? { category: c.id, categoryCode: c.code } : {}), ...patch });
        if (n !== cur.name.ar) await db.update("stockItems", cur.stockItemId, { name });
        if (fresh.has(code)) continue;
        plan.updated.push({ code, name: n });
      } else {
        // a new product is stocked by weight (تصنيع مباشر بالوزن) until its method is chosen on its card
        const name = { ar: n, en: n };
        const item = await db.insert("stockItems", {
          name, baseUnit: "g", countUnit: "kg", sku: code, category: "prep", kind: "prep", packs: [], account: "food", levels: { min: 0, par: 0, max: 0 }, branchLevels: {}, supplierIds: [], preferredSupplierId: null, lastCost: 0,
          defaultLocationIds: store ? [store] : [], trackBatches: true, shelfLifeDays: null, vatBp: 0, yieldBp: 10_000, allergens: [], active: true, note: "منتج مصنع", marketKey: null,
        });
        const made = await db.insert("mfgProducts", {
          name, imageUrl: null, category: c!.id, categoryCode: c!.code, mfgUnit: "كيلو", storageMethod: "", storageQty: null, storageTemp: "chilled", shelfLifeDays: 0, ingredientsText: "", portionGrams: null,
          method: "weight", chickenMode: null, unit: "kg", ...patch, code, recipeType: "main", lines: [], packaging: [], stockItemId: item.id, active: true, sort: ++sort,
        });
        byCode.set(code, made);
        fresh.add(code);
        plan.added.push({ code, name: n });
      }
    }
    return plan;
  };
  const move = async (category: string) => {
    const c = prod.categories.find((x) => x.id === category);
    if (!c) return 0;
    for (const p of sel.rows) if (p.category !== c.id) await db.update("mfgProducts", p.id, { category: c.id, categoryCode: c.code });
    return sel.rows.length;
  };
  const remove = async (): Promise<DeleteResult> => {
    const out: DeleteResult = { deleted: 0, refused: [] };
    for (const p of sel.rows) {
      // a product made only in cancelled batches can go: its cancelled batches are deleted with it
      const runs = prod.batches.filter((b) => b.outputs.some((o) => o.productId === p.id));
      const voided = runs.filter((b) => b.status === "void");
      const why = runs.length > voided.length ? "له تشغيلات سارية (ألغيها الأول من سجل التشغيلات)" : await stockItemUse(db, cc, recipes, p.stockItemId, p.id, new Set(voided.map((b) => b.id)));
      // the stock card has history elsewhere (transfers, counts, other batches): the product goes, the card is hidden and its history kept
      const keepCard = why === HAS_MOVES || why === IN_REQUEST;
      if (why && !keepCard) {
        out.refused.push({ name: p.name.ar, why });
        continue;
      }
      try {
        for (const b of voided) await deleteVoidBatch(db, b.id, staff?.id ?? null);
        await db.remove("mfgProducts", p.id);
        if (keepCard) await db.update("stockItems", p.stockItemId, { active: false });
        else await db.remove("stockItems", p.stockItemId);
        out.deleted++;
      } catch {
        out.refused.push({ name: p.name.ar, why: "مرتبط ببيانات أخرى" });
      }
    }
    return out;
  };
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto_auto_auto]">
        <Input icon={<Search />} placeholder="ابحث باسم المنتج أو الكود" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: "", label: "كل الفئات" }, ...prod.categories.map((c) => ({ value: c.id, label: c.name.ar }))]} />
        <ExportButton file="المنتجات المصنعة" head={["كود المنتج", "اسم المنتج", "فئة المنتج", "وحدة التصنيع", "طريقة التخزين", "كمية وحدة التخزين", "نوع المخزن", "درجة حرارة التخزين", "صلاحية المنتج (يوم)", "وزن الحصة (جم)", "طريقة التصنيع"]}
          rows={() => rows.map((p) => [p.code, p.name.ar, categoryName(prod.categories, p.category).ar, p.mfgUnit ?? (p.unit === "kg" ? "كيلو" : "قطعة"), p.storageMethod, p.storageQty, storeTypeName(productStoreType(p)), storeTemp(productStoreType(p)), p.shelfLifeDays, p.portionGrams, methodLabel(p)])} />
        {manage ? <ExcelImport fields={FIELDS} run={importRows} skipNote="من غير كود، أو منتج جديد من غير اسم أو من غير فئة معرفة في ثوابت النظام." /> : null}
        {manage && area.add ? <Button icon={<Plus />} onClick={() => setEdit("new")}>اضافة منتج</Button> : null}
      </div>
      {manage ? <BulkBar count={sel.rows.length} noun="منتج" onClear={sel.clear} onEdit={() => setEdit(sel.rows[0])} categories={prod.categories.map((c) => ({ value: c.id, label: c.name.ar }))} onMove={move} onDelete={remove} /> : null}
      <Card className="overflow-hidden">
        <Table columns={columns} rows={rows} rowKey={(p) => p.id} dense onRowClick={(p) => setEdit(p)} empty={<EmptyState compact icon={<ChefHat />} title="لا توجد منتجات مصنعة" />} />
      </Card>
      {edit ? <ProductDialog key={edit === "new" ? "new" : edit.id} product={edit === "new" ? null : edit} cc={cc} readOnly={!manage || (edit === "new" ? !area.add : !area.edit)} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function ProductDialog({ product, cc, readOnly, onClose }: { product: MfgProduct | null; cc: Cc; readOnly: boolean; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const prod = cc.prod;
  const [d, setD] = useState(() => ({
    name: product?.name.ar ?? "", imageUrl: product?.imageUrl ?? null, category: product?.category ?? prod.categories[0]?.id ?? "", mfgUnit: product?.mfgUnit ?? "",
    storageMethod: product?.storageMethod ?? "", storageQty: product?.storageQty ?? 0, storeType: product ? productStoreType(product) : "cold", shelfLifeDays: product?.shelfLifeDays ?? 0,
    ingredientsText: product?.ingredientsText ?? "", portionGrams: product?.portionGrams ?? 0, method: product ? methodValue(product) : "weight",
  }));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  // أسئلة طريقة التصنيع (Saqr 2026-11-28): an older product starts from the old constants it followed
  const [setup, setSetup] = useState<Required<Omit<MfgMethodSetup, "cuts">> & { cuts: MfgCut[] }>(() => {
    const r = setupOf(product ?? { setup: null, category: d.category }, prod.settings, prod.categories);
    return { rawItemId: r.rawItemId, burger: r.burger, cuts: r.cuts.map(({ id, stockItemId, fatGramsPerKg }) => ({ id, stockItemId, fatGramsPerKg })), fatItemId: r.fatItemId, minceItemId: r.minceItemId };
  });
  // كود المنتج: the next free code of the category's range (ثوابت النظام)
  const nextNo = nextCodeIn(codeRanges(cc.lists.codeRanges?.product, prod.categories.map((c) => c.id))[d.category], prod.products.map((p) => p.code));
  const nextCode = nextNo ? `M${String(nextNo).padStart(3, "0")}` : "";
  // the way a product is made decides how it is stocked (kilos or pieces): fixed once it has batches
  const locked = !!product && prod.batches.some((b) => b.outputs.some((o) => o.productId === product.id));
  const opt = METHOD_OPTIONS.find((o) => o.value === d.method) ?? METHOD_OPTIONS[0];
  const unit = unitOf(opt.method, opt.mode);
  const mfgUnit = d.mfgUnit || (unit === "kg" ? "كيلو" : "قطعة");
  const save = async () => {
    setBusy(true);
    try {
      const n = d.name.trim();
      const name = { ar: n, en: product?.name.en && product.name.en !== product.name.ar ? product.name.en : n };
      const c = prod.categories.find((x) => x.id === d.category);
      const fields = {
        name, imageUrl: d.imageUrl, category: d.category, categoryCode: c?.code ?? product?.categoryCode ?? 0, mfgUnit, storageMethod: d.storageMethod, storageQty: d.storageQty || null, storeType: d.storeType, storageTemp: tempOfStoreType(d.storeType),
        shelfLifeDays: Math.round(d.shelfLifeDays), ingredientsText: d.ingredientsText, portionGrams: d.portionGrams || null, method: opt.method, chickenMode: opt.mode, unit,
      };
      const answers: MfgMethodSetup | undefined = opt.method === "chicken" ? { ...(product?.setup ?? {}), rawItemId: setup.rawItemId }
        : opt.method === "burger" ? { ...(product?.setup ?? {}), burger: setup.burger, ...(setup.burger === "beef" ? { cuts: setup.cuts.filter((c) => c.stockItemId), fatItemId: setup.fatItemId } : { minceItemId: setup.minceItemId }) }
        : undefined;
      if (answers) Object.assign(fields, { setup: answers });
      // a raw material picked here that the warehouses kept out of manufacturing comes in
      for (const id of [answers?.rawItemId, answers?.fatItemId, answers?.minceItemId, ...(answers?.cuts ?? []).map((c) => c.stockItemId)]) if (id && cc.itemById.get(id)?.mfg === false) await db.update("stockItems", id, { mfg: true });
      const stock = { name, baseUnit: unit === "kg" ? ("g" as const) : ("pc" as const), countUnit: unit === "kg" ? "kg" : "pc" };
      if (product) {
        await db.update("mfgProducts", product.id, fields);
        await db.update("stockItems", product.stockItemId, locked ? { name } : stock);
      } else {
        const store = cc.warehouses.find((l) => l.type === "products")?.id ?? prod.settings?.productLocationId ?? null;
        const item = await db.insert("stockItems", {
          ...stock, sku: nextCode, category: "prep", kind: "prep", packs: [], account: "food", levels: { min: 0, par: 0, max: 0 }, branchLevels: {}, supplierIds: [], preferredSupplierId: null, lastCost: 0,
          defaultLocationIds: store ? [store] : [], trackBatches: true, shelfLifeDays: null, vatBp: 0, yieldBp: 10_000, allergens: [], active: true, note: "منتج مصنع", marketKey: null,
        });
        await db.insert("mfgProducts", { ...fields, code: nextCode, recipeType: "main", lines: [], packaging: [], stockItemId: item.id, active: true, sort: prod.products.length + 1 });
      }
      toast({ tone: "success", title: "تم حفظ المنتج" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error).message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={product ? "تعديل منتج" : "اضافة منتج"}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{readOnly ? "إغلاق" : "إلغاء"}</Button>{readOnly ? null : <Button loading={busy} disabled={!d.name.trim() || !d.category || (!product && !nextCode)} onClick={save}>حفظ</Button>}</div>}>
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="اسم المنتج" value={d.name} onChange={(e) => set({ name: e.target.value })} />
          <ReadOnly label="كود المنتج"><span className="num">{product?.code ?? (nextCode || "أكواد الفئة خلصت")}</span></ReadOnly>
        </div>
        <ImageField value={d.imageUrl} onChange={(imageUrl) => set({ imageUrl })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="فئة المنتج" value={d.category} onChange={(e) => set({ category: e.target.value })} options={[...(prod.categories.some((c) => c.id === d.category) ? [] : [{ value: d.category, label: "—" }]), ...prod.categories.map((c) => ({ value: c.id, label: c.name.ar }))]} />
          <Select label="وحدة التصنيع" value={mfgUnit} onChange={(e) => set({ mfgUnit: e.target.value })} options={[...new Set([...cc.lists.mfgUnits.map((u) => u.name), mfgUnit])].map((u) => ({ value: u, label: u }))} />
          <Select label="طريقة التخزين" value={d.storageMethod} onChange={(e) => set({ storageMethod: e.target.value })} options={[{ value: "", label: "—" }, ...[...new Set([...(prod.settings?.storageMethods ?? []), d.storageMethod].filter(Boolean))].map((s) => ({ value: s, label: s }))]} />
          <Num label="كمية وحدة التخزين" value={d.storageQty} onChange={(storageQty) => set({ storageQty })} hint={d.storageMethod ? `الكمية لكل ${d.storageMethod}` : "الكمية لكل وحدة تخزين"} />
          <Select label="نوع المخزن" value={d.storeType} onChange={(e) => set({ storeType: e.target.value })} options={storeTypeOptions()} />
          <ReadOnly label="درجة حرارة التخزين"><span className="num" dir="ltr">{storeTemp(d.storeType)}</span></ReadOnly>
          <Num label="صلاحية المنتج" suffix="يوم" value={d.shelfLifeDays} onChange={(shelfLifeDays) => set({ shelfLifeDays })} />
          <Num label="وزن الحصة" suffix="جم" value={d.portionGrams} onChange={(portionGrams) => set({ portionGrams })} hint="ان وجد" />
          <Select label="طريقة التصنيع" disabled={locked} hint={locked ? "لا تتغير بعد تسجيل تشغيلات" : undefined} value={d.method} onChange={(e) => set({ method: e.target.value })} options={METHOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
        </div>
        {opt.method === "chicken" || opt.method === "burger" ? <MethodQuestions cc={cc} method={opt.method} category={d.category} selfStockId={product?.stockItemId} setup={setup} onChange={(p) => setSetup((x) => ({ ...x, ...p }))} /> : null}
        <Textarea label="المكونات (شرح مبسط للمكونات لطباعة ستيكر الصلاحية)" rows={2} value={d.ingredientsText} onChange={(e) => set({ ingredientsText: e.target.value })} />
      </fieldset>
    </Dialog>
  );
}

/** أسئلة طريقة التصنيع على المنتج (Saqr 2026-11-28), instead of أنواع البرجر وتعريف اللحوم in the constants */
function MethodQuestions({ cc, method, category, selfStockId, setup, onChange }: {
  cc: Cc; method: "chicken" | "burger"; category: string; selfStockId?: string;
  setup: { rawItemId: string | null; burger: "beef" | "chicken"; cuts: MfgCut[]; fatItemId: string | null; minceItemId: string | null };
  onChange: (p: Partial<{ rawItemId: string | null; burger: "beef" | "chicken"; cuts: MfgCut[]; fatItemId: string | null; minceItemId: string | null }>) => void;
}) {
  const prod = cc.prod;
  const lists = cc.lists;
  const made = new Set(prod.products.map((p) => p.stockItemId));
  const raws = cc.raws.filter((i) => i.active && !made.has(i.id));
  const rawOpt = (i: (typeof raws)[number]) => ({ value: i.id, label: `${i.name.ar} · ${i.sku}` });
  const ofKinds = (...k: Parameters<typeof rawCatsOf> extends [unknown, ...infer R] ? R : never) => { const cats = rawCatsOf(lists, ...k); return raws.filter((i) => cats.has(rawCatOf(i))); };
  const keep = (list: { value: string; label: string }[], id: string | null) => (id && !list.some((o) => o.value === id) && cc.itemById.get(id) ? [...list, { value: id, label: cc.itemById.get(id)!.name.ar }] : list);
  const productOpts = (filter: (p: MfgProduct) => boolean) => prod.products.filter((p) => p.active && p.stockItemId !== selfStockId && filter(p) && cc.itemById.has(p.stockItemId)).map((p) => ({ value: p.stockItemId, label: `${p.name.ar} · ${p.code} (منتج مصنع)` }));
  const none = { value: "", label: "—" };
  const cat = prod.categories.find((c) => c.id === category);
  if (method === "chicken") {
    return (
      <div className="grid gap-2 rounded-2xl border border-primary/40 bg-primary-soft/40 p-3">
        <p className="text-[14px] font-bold">من مادة خام واحدة</p>
        <Select label="من أنهي مادة خام؟" hint="الشيف بيوزنها في التشغيلة، وممكن أكتر من منتج يطلعوا من نفس المادة الخام" value={setup.rawItemId ?? ""} onChange={(e) => onChange({ rawItemId: e.target.value || null })}
          options={keep([none, ...raws.map(rawOpt)], setup.rawItemId)} />
      </div>
    );
  }
  const meatRaws = ofKinds("meat");
  const cutOpts = keep([none, ...(meatRaws.length ? meatRaws : raws).map(rawOpt)], null);
  const fatOpts = keep([none, ...ofKinds("meat", "chicken").map(rawOpt), ...productOpts(() => true)], setup.fatItemId);
  const chickenRaws = ofKinds("chicken");
  const minceOpts = keep([none, ...(chickenRaws.length ? chickenRaws : ofKinds("meat")).map(rawOpt), ...productOpts((p) => p.method !== "burger")], setup.minceItemId);
  const setCut = (id: string, p: Partial<MfgCut>) => onChange({ cuts: setup.cuts.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  return (
    <div className="grid gap-3 rounded-2xl border border-primary/40 bg-primary-soft/40 p-3">
      <p className="text-[14px] font-bold">تصنيع البرجر</p>
      {cat && !cat.burger ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] font-semibold text-warn">الفئة «{cat.name.ar}» مش متعلم عليها «فيها برجر؟» في ثوابت النظام › التصنيع. علّمها علشان المنتج يظهر في تشغيلة البرجر.</p> : null}
      <div className="flex gap-2">
        {(["beef", "chicken"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={setup.burger === k} onClick={() => onChange({ burger: k })}
            className={`min-h-10 flex-1 rounded-xl border px-3 text-[14px] font-semibold ${setup.burger === k ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface"}`}>{k === "beef" ? "برجر لحم" : "برجر دجاج"}</button>
        ))}
      </div>
      {setup.burger === "beef" ? (
        <>
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold">قطعيات اللحم <span className="text-[12px] font-normal text-muted">(الشيف بيختار منها وقت التشغيلة)</span></span>
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => onChange({ cuts: [...setup.cuts, { id: uuid(), stockItemId: null, fatGramsPerKg: 200 }] })}>قطعية</Button>
            </div>
            {setup.cuts.map((c) => (
              <div key={c.id} className="grid grid-cols-[minmax(0,1fr)_150px_auto] items-end gap-2">
                <Select aria-label="مادة الخام" value={c.stockItemId ?? ""} onChange={(e) => setCut(c.id, { stockItemId: e.target.value || null })} options={keep(cutOpts, c.stockItemId)} />
                <Num label="جرام دهن لكل كيلو" suffix="جم" value={c.fatGramsPerKg} onChange={(n) => setCut(c.id, { fatGramsPerKg: Math.max(0, Math.round(n)) })} />
                <IconButton label="حذف القطعية" onClick={() => onChange({ cuts: setup.cuts.filter((x) => x.id !== c.id) })}><Trash2 /></IconButton>
              </div>
            ))}
            {!setup.cuts.length ? <p className="text-[13px] text-muted">ضيف القطعيات من خامات فئة «لحوم».</p> : null}
          </div>
          <Select label="الدهن من أنهي صنف؟" hint="خامات اللحوم والدجاج أو منتج مصنع (زي الدهن الجاهز)، سعره وكميته من المخزن" value={setup.fatItemId ?? ""} onChange={(e) => onChange({ fatItemId: e.target.value || null })} options={fatOpts} />
        </>
      ) : (
        <Select label="دجاج الفرم من أنهي صنف؟" hint="مادة خام من فئة «دجاج»، أو منتج مصنع" value={setup.minceItemId ?? ""} onChange={(e) => onChange({ minceItemId: e.target.value || null })} options={minceOpts} />
      )}
    </div>
  );
}
