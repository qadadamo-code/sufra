/** 3.1 مواد الخام: the list, add and edit, and the Excel import matched by the raw material code. */
import { useArea } from "../useAccess";
import { searchHit } from "@/lib/search";
import { useMemo, useState } from "react";
import { Boxes, Plus, Search } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { RawSpec, StockItem } from "@/data/types";
import { formatMoney, major } from "@/lib/money";
import { MoneyInput } from "@/modules/marketing/ui";
import { Num } from "@/modules/cc/costing/ui";
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, Switch, Table, useToast, type Column } from "@/ui";
import { conversionOf, fmtDay, mfgUnitPrice, nextCodeIn, num, rawRanges, specOf, stockFieldsOf, storeTypeOptions, allStoreTypes, storeType, storeTypeName } from "../lib";
import { ExportButton, ImageField, Result } from "../ui";
import { sheetCode, sheetNumber } from "../xlsx";
import { useCc, type Cc } from "../useCc";
import { BulkBar, useSelection, type DeleteResult } from "./Bulk";
import { ExcelImport, type ImportField, type ImportPlan } from "./Import";
import { stockItemUse } from "./usage";
import { importTick } from "../importProgress";

const FIELDS: ImportField[] = [
  { key: "كود الخام", aliases: ["الكود", "كود", "رقم الصنف", "كود الصنف", "code", "sku"] },
  { key: "اسم الخام", aliases: ["الاسم", "اسم الصنف", "الصنف", "name"] },
  { key: "فئة الخام", aliases: ["الفئة", "فئة", "المجموعة", "القسم", "category"] },
  { key: "وحدة التخزين", aliases: ["الوحدة", "وحدة", "unit"] },
  { key: "نوع التخزين", aliases: ["نوع المخزن", "التخزين"] },
  { key: "اخر سعر شراء", aliases: ["السعر", "سعر الشراء", "آخر سعر شراء", "التكلفة", "price", "cost"] },
  { key: "تاريخ اخر عملية شراء", aliases: ["تاريخ اخر شراء", "تاريخ الشراء"] },
  { key: "تاريخ الصلاحية", aliases: ["الصلاحية", "تاريخ الانتهاء"] },
  { key: "وحدة التصنيع" },
  { key: "الكمية في وحدة التخزين", aliases: ["الكمية في الوحدة", "معامل التحويل"] },
];
const money = (u: number) => formatMoney(u, { lang: "ar" });
const typeByName = (v: string) => { const n = v.trim().replace(/^مخزن\s+/, ""); return allStoreTypes().find((t) => t.name === v.trim() || t.name.replace(/^مخزن\s+/, "") === n)?.id; };
const isoDay = (s: string) => {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  // an Excel date cell is a day count
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Math.round((Number(t) - 25569) * 86_400_000)).toISOString().slice(0, 10);
  return null;
};

/** A new stock row for a raw material card. */
function newRaw(cc: Cc, name: string, sku: string, spec: RawSpec, mfg: boolean): Omit<StockItem, "id" | "createdAt" | "updatedAt" | "restaurantId"> {
  const store = cc.warehouses.find((l) => (l.type ?? "raw") === "raw") ?? cc.warehouses[0];
  return {
    name: { ar: name, en: name }, sku, category: "dry", kind: "raw", ...stockFieldsOf(spec, cc.lists), account: "food", levels: { min: 0, par: 0, max: 0 }, branchLevels: {},
    supplierIds: [], preferredSupplierId: null, defaultLocationIds: store ? [store.id] : [], trackBatches: false, shelfLifeDays: null, vatBp: 0, yieldBp: 10_000, allergens: [], active: true,
    note: spec.category, marketKey: null, mfg, spec,
  };
}

export default function RawMaterials() {
  const cc = useCc();
  const db = useDb();
  const { can } = useSession();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<StockItem | "new" | null>(null);
  const area = useArea();
  const manage = can("inventory.manage");
  // فئة الخام: القائمة المعرفة في ثوابت النظام
  const cats = cc.lists.rawCategories;
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return cc.raws.filter((i) => (!cat || specOf(i, cc.lists).category === cat) && searchHit(n, i.name.ar, i.sku));
  }, [cc.raws, cc.lists, q, cat]);
  const recipes = useLive("recipes").data;
  const sel = useSelection(rows, (i) => i.id);
  const move = async (category: string) => {
    for (const i of sel.rows) {
      const spec = specOf(i, cc.lists);
      if (spec.category !== category) await db.update("stockItems", i.id, { note: category, spec: { ...spec, category } });
    }
    return sel.rows.length;
  };
  const remove = async (): Promise<DeleteResult> => {
    const out: DeleteResult = { deleted: 0, refused: [] };
    for (const i of sel.rows) {
      const why = await stockItemUse(db, cc, recipes, i.id);
      if (why) {
        out.refused.push({ name: i.name.ar, why });
        continue;
      }
      try {
        await db.remove("stockItems", i.id);
        out.deleted++;
      } catch {
        out.refused.push({ name: i.name.ar, why: "مرتبط ببيانات أخرى" });
      }
    }
    return out;
  };
  const columns: Column<StockItem>[] = [
    ...(manage ? [sel.column] : []),
    { key: "code", header: "كود الخام", cell: (i) => <span className="num text-muted">{i.sku}</span> },
    { key: "name", header: "اسم الخام", cell: (i) => <span className="font-semibold">{i.name.ar}{i.mfg === false ? <Badge tone="neutral" size="sm" className="ms-2">مخزن ومشتريات فقط</Badge> : null}</span> },
    { key: "cat", header: "فئة الخام", hideOnMobile: true, cell: (i) => specOf(i, cc.lists).category || "—" },
    { key: "st", header: "نوع التخزين", hideOnMobile: true, cell: (i) => (storeType(specOf(i, cc.lists).storeType) ? storeTypeName(specOf(i, cc.lists).storeType) : <span className="text-faint">—</span>) },
    { key: "su", header: "وحدة التخزين", hideOnMobile: true, cell: (i) => specOf(i, cc.lists).storageUnit },
    { key: "price", header: "اخر سعر شراء", align: "end", cell: (i) => <span className="num">{money(specOf(i, cc.lists).lastPrice)}</span> },
    { key: "date", header: "تاريخ اخر شراء", hideOnMobile: true, cell: (i) => <span className="num">{fmtDay(specOf(i, cc.lists).lastPurchaseDate)}</span> },
    { key: "mu", header: "وحدة التصنيع", hideOnMobile: true, cell: (i) => specOf(i, cc.lists).mfgUnit },
    { key: "per", header: "الكمية في وحدة التخزين", align: "end", hideOnMobile: true, cell: (i) => <span className="num">{num(specOf(i, cc.lists).perStorage)}</span> },
    { key: "conv", header: "معامل التحويل", align: "end", hideOnMobile: true, cell: (i) => <span className="num">{num(conversionOf(specOf(i, cc.lists).perStorage), 5)}</span> },
    { key: "mp", header: "سعر وحدة التصنيع", align: "end", cell: (i) => { const s = specOf(i, cc.lists); return <span className="num font-semibold">{money(mfgUnitPrice(s.lastPrice, s.perStorage))}</span>; } },
  ];
  // `dry`: only say what the file would add and edit (the review step); nothing is written
  const importRows = async (sheet: Record<string, string>[], dry: boolean): Promise<ImportPlan> => {
    const plan: ImportPlan = { added: [], updated: [], skipped: 0 };
    const fresh = new Set<string>();
    // a category or storage unit the file brings is defined in the constants first
    const col = (k: string) => [...new Set(sheet.map((r) => (r[k] ?? "").trim()).filter(Boolean))];
    const newCats = col("فئة الخام").filter((c) => !cc.lists.rawCategories.includes(c));
    const newUnits = col("وحدة التخزين").filter((u) => !cc.lists.storageUnits.includes(u));
    if (!dry && (newCats.length || newUnits.length) && cc.prod.settings) await db.update("mfgSettings", cc.prod.settings.id, { lists: { ...cc.lists, rawCategories: [...cc.lists.rawCategories, ...newCats], storageUnits: [...cc.lists.storageUnits, ...newUnits] } });
    const bySku = new Map(cc.raws.map((i) => [i.sku, i]));
    for (const [ri, r] of sheet.entries()) {
      await importTick(ri, sheet.length);
      const sku = sheetCode(r["كود الخام"]);
      if (!sku) {
        plan.skipped++;
        continue;
      }
      const cur = bySku.get(sku);
      const old = cur ? specOf(cur, cc.lists) : null;
      const has = (k: string) => (r[k] ?? "").trim() !== "";
      const spec: RawSpec = {
        image: old?.image ?? null,
        category: has("فئة الخام") ? r["فئة الخام"].trim() : (old?.category ?? ""),
        storageUnit: has("وحدة التخزين") ? r["وحدة التخزين"].trim() : (old?.storageUnit ?? cc.lists.storageUnits[0] ?? "كيلو"),
        mfgUnit: has("وحدة التصنيع") && cc.lists.mfgUnits.some((u) => u.name === r["وحدة التصنيع"].trim()) ? r["وحدة التصنيع"].trim() : (old?.mfgUnit ?? cc.lists.mfgUnits[0]?.name ?? "كيلو"),
        perStorage: has("الكمية في وحدة التخزين") ? sheetNumber(r["الكمية في وحدة التخزين"]) || 1 : (old?.perStorage ?? 1),
        lastPrice: has("اخر سعر شراء") ? major(sheetNumber(r["اخر سعر شراء"])) : (old?.lastPrice ?? 0),
        lastPurchaseDate: has("تاريخ اخر عملية شراء") ? isoDay(r["تاريخ اخر عملية شراء"]) : (old?.lastPurchaseDate ?? null),
        expiryDate: has("تاريخ الصلاحية") ? isoDay(r["تاريخ الصلاحية"]) : (old?.expiryDate ?? null),
        // نوع التخزين: by the type's name as the constants show it; a name the system does not know changes nothing
        storeType: (has("نوع التخزين") ? typeByName(r["نوع التخزين"]) : undefined) ?? old?.storeType,
      };
      const name = has("اسم الخام") ? r["اسم الخام"].trim() : (cur?.name.ar ?? "");
      if (dry) {
        if (cur) plan.updated.push({ code: sku, name });
        else if (fresh.has(sku)) continue;
        else if (name) (fresh.add(sku), plan.added.push({ code: sku, name }));
        else plan.skipped++;
        continue;
      }
      if (cur) {
        // an item that already moved keeps its base unit: only the price and the card change
        const moved = cc.levels.some((l) => l.itemId === cur.id);
        const fields = stockFieldsOf(spec, cc.lists);
        await db.update("stockItems", cur.id, moved && fields.baseUnit !== cur.baseUnit ? { name: { ar: name, en: name }, note: spec.category, spec: { ...spec, mfgUnit: old!.mfgUnit, perStorage: old!.perStorage } } : { name: { ar: name, en: name }, note: spec.category, spec, ...fields });
        if (fresh.has(sku)) continue;
        plan.updated.push({ code: sku, name });
      } else if (name) {
        // a code repeated lower in the same file then edits this new item instead of adding it twice
        bySku.set(sku, await db.insert("stockItems", newRaw(cc, name, sku, spec, true)));
        fresh.add(sku);
        plan.added.push({ code: sku, name });
      } else plan.skipped++;
    }
    return plan;
  };
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto_auto_auto]">
        <Input icon={<Search />} placeholder="ابحث باسم الخام أو الكود" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: "", label: "كل الفئات" }, ...cats.map((c) => ({ value: c, label: c }))]} />
        <ExportButton file="مواد الخام" head={["كود الخام", "اسم الخام", "فئة الخام", "نوع التخزين", "وحدة التخزين", "اخر سعر شراء", "تاريخ اخر عملية شراء", "تاريخ الصلاحية", "وحدة التصنيع", "الكمية في وحدة التخزين", "معامل التحويل", "سعر وحدة التصنيع"]}
          rows={() => rows.map((i) => { const s = specOf(i, cc.lists); return [i.sku, i.name.ar, s.category, storeType(s.storeType)?.name ?? "", s.storageUnit, s.lastPrice / 100, s.lastPurchaseDate ?? "", s.expiryDate ?? "", s.mfgUnit, s.perStorage, Math.round(conversionOf(s.perStorage) * 1e5) / 1e5, mfgUnitPrice(s.lastPrice, s.perStorage) / 100]; })} />
        {manage ? <ExcelImport fields={FIELDS} run={importRows} /> : null}
        {manage && area.add ? <Button icon={<Plus />} onClick={() => setEdit("new")}>اضافة مادة خام</Button> : null}
      </div>
      {manage ? <BulkBar count={sel.rows.length} noun="خام" onClear={sel.clear} onEdit={() => setEdit(sel.rows[0])} categories={cats.map((c) => ({ value: c, label: c }))} onMove={move} onDelete={remove} /> : null}
      <Card className="overflow-hidden">
        <Table columns={columns} rows={rows} rowKey={(i) => i.id} dense onRowClick={(i) => setEdit(i)} empty={<EmptyState compact icon={<Boxes />} title="لا توجد مواد خام" />} />
      </Card>
      {edit ? <RawDialog key={edit === "new" ? "new" : edit.id} item={edit === "new" ? null : edit} cc={cc} cats={cats} readOnly={!manage || (edit === "new" ? !area.add : !area.edit)} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function RawDialog({ item, cc, cats, readOnly, onClose }: { item: StockItem | null; cc: Cc; cats: string[]; readOnly: boolean; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [name, setName] = useState(item?.name.ar ?? "");
  const [typed, setTyped] = useState<string | null>(item?.sku ?? null);
  const [mfg, setMfg] = useState(item ? item.mfg !== false : true);
  const [s, setS] = useState<RawSpec>(() => (item ? specOf(item, cc.lists) : { image: null, category: cats[0] ?? "", storageUnit: cc.lists.storageUnits[0] ?? "كيلو", mfgUnit: cc.lists.mfgUnits[0]?.name ?? "كيلو", perStorage: 1, lastPrice: 0, lastPurchaseDate: null, expiryDate: null }));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<RawSpec>) => setS((x) => ({ ...x, ...p }));
  // المخزن التلقائي (Saqr 12-09): offered first on purchase invoices, still editable there; chosen from the warehouses of its نوع التخزين
  const [home, setHome] = useState(() => item?.defaultLocationIds.find((id) => cc.warehouses.some((l) => l.id === id)) ?? "");
  const homeChoices = cc.warehouses.filter((l) => !s.storeType || l.type === s.storeType || l.id === home);
  const many = cc.branches.length > 1;
  const homeIds = (old: string[]) => { const b = cc.warehouses.find((l) => l.id === home)?.branchId; return home ? [home, ...old.filter((id) => id !== home && cc.warehouses.find((l) => l.id === id)?.branchId !== b)] : old.filter((id) => !cc.warehouses.some((l) => l.id === id && l.branchId === cc.branchId)); };
  // once stock exists, the manufacturing unit cannot switch between weight, volume and pieces
  const moved = !!item && cc.levels.some((l) => l.itemId === item.id);
  const units = cc.lists.mfgUnits.filter((u) => !moved || u.base === item!.baseUnit);
  // كود الخام: the next free code of the category's range (ثوابت النظام), until the user types one
  const auto = nextCodeIn(rawRanges(cc.lists, cc.raws)[s.category], cc.raws.map((i) => i.sku));
  const sku = typed ?? (auto ? String(auto) : "");
  const setSku = setTyped;
  const dupe = cc.raws.some((i) => i.sku === sku.trim() && i.id !== item?.id);
  const valid = !!name.trim() && !!sku.trim() && !dupe && s.perStorage > 0;
  const save = async () => {
    setBusy(true);
    try {
      const n = name.trim();
      if (item) await db.update("stockItems", item.id, { name: { ar: n, en: item.name.en && item.name.en !== item.name.ar ? item.name.en : n }, sku: sku.trim(), note: s.category, mfg, spec: s, defaultLocationIds: homeIds(item.defaultLocationIds), ...stockFieldsOf(s, cc.lists) });
      else await db.insert("stockItems", { ...newRaw(cc, n, sku.trim(), s, mfg), defaultLocationIds: home ? [home] : [] });
      toast({ tone: "success", title: "تم حفظ مادة الخام" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error).message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={item ? "تعديل مادة خام" : "اضافة مادة خام"}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{readOnly ? "إغلاق" : "إلغاء"}</Button>{readOnly ? null : <Button loading={busy} disabled={!valid} onClick={save}>حفظ</Button>}</div>}>
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="اسم الخام" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="كود الخام" dir="ltr" className="num" value={sku} onChange={(e) => setSku(e.target.value)} error={dupe ? "الكود مستخدم لخام آخر" : undefined} hint={!item && typed === null ? (auto ? "تلقائي حسب فئة الخام" : "أكواد الفئة خلصت، زود عدد الأصناف من ثوابت النظام") : undefined} />
        </div>
        <ImageField value={s.image} onChange={(image) => set({ image })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="فئة الخام" value={s.category} onChange={(e) => set({ category: e.target.value })} options={[...(cats.includes(s.category) ? [] : [{ value: s.category, label: s.category || "—" }]), ...cats.map((c) => ({ value: c, label: c }))]} />
          <Select label="نوع التخزين" value={s.storeType ?? ""} onChange={(e) => set({ storeType: e.target.value || undefined })} options={[{ value: "", label: "اختر نوع المخزن" }, ...storeTypeOptions()]} />
          <Select label="المخزن التلقائي" value={home} onChange={(e) => setHome(e.target.value)} hint="يظهر تلقائي في فواتير المشتريات وتقدر تغيره هناك" options={[{ value: "", label: s.storeType ? "بدون (الفاتورة تعرض مخازن نوع التخزين)" : "بدون" }, ...homeChoices.map((l) => ({ value: l.id, label: many ? `${l.name.ar} · ${cc.branchName(l.branchId)}` : l.name.ar }))]} />
          <Select label="وحدة التخزين" value={s.storageUnit} onChange={(e) => set({ storageUnit: e.target.value })} options={[...new Set([...cc.lists.storageUnits, s.storageUnit])].map((u) => ({ value: u, label: u }))} />
          <MoneyInput label="اخر سعر شراء" value={s.lastPrice} onChange={(lastPrice) => set({ lastPrice })} hint={`لكل ${s.storageUnit}`} />
          <Input label="تاريخ اخر عملية شراء" type="date" dir="ltr" value={s.lastPurchaseDate ?? ""} onChange={(e) => set({ lastPurchaseDate: e.target.value || null })} />
          <Input label="تاريخ الصلاحية" type="date" dir="ltr" value={s.expiryDate ?? ""} onChange={(e) => set({ expiryDate: e.target.value || null })} />
          <Select label="وحدة التصنيع" value={s.mfgUnit} onChange={(e) => set({ mfgUnit: e.target.value })} hint={moved ? "للخام رصيد في المخزن، فتبقى الوحدة من نفس النوع" : undefined} options={units.map((u) => ({ value: u.name, label: u.name }))} />
          <Num label="الكمية في وحدة التخزين" suffix={s.mfgUnit} value={s.perStorage} onChange={(perStorage) => set({ perStorage })} hint={`كم ${s.mfgUnit} في ${s.storageUnit} واحدة`} />
          <Result label="معامل التحويل">{num(conversionOf(s.perStorage), 5)}</Result>
          <Result label="سعر وحدة التصنيع">{money(mfgUnitPrice(s.lastPrice, s.perStorage))} / {s.mfgUnit}</Result>
        </div>
        <Switch checked={mfg} onChange={setMfg} label="يدخل في الوصفات والتصنيع" description="لو مقفول: الصنف للمخازن والمشتريات فقط ولا يظهر في الوصفات ولا في التصنيع" />
      </fieldset>
    </Dialog>
  );
}
