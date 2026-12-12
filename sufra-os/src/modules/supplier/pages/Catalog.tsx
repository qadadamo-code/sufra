/**
 * الكتالوج والأسعار — the supplier's products (packs, quantity tiers, stock, VAT, promotions), CSV import / export,
 * contract price lists per restaurant (discount + credit limit / days) and zone pricing per area.
 */
import { useMemo, useState } from "react";
import { Download, FileUp, MapPin, Package, Pencil, Plus, Search, Tags } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import type { MarketCategory, MarketPack, MarketPriceList, MarketProduct, MarketSupplier } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Switch, Textarea, useToast } from "@/ui";
import { MoneyInput, Section } from "@/modules/marketing/ui";
import { catalogToCsv, parseCatalogCsv, CSV_HEADER } from "@/modules/market/lib/csv";
import { AREAS } from "@/modules/market/lib/geo";
import { importProducts, savePriceList, saveProduct, saveSupplierProfile, supplierCan, type SupplierActor } from "@/modules/market/ops";
import { CATEGORIES, CATEGORY, errText, useMoney } from "@/modules/market/ui/shared";

export default function Catalog({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L } = useT();
  const [tab, setTab] = useState<"products" | "lists" | "zones">("products");
  return (
    <div className="grid gap-4">
      <Segmented label={L("القسم", "Section")} value={tab} onChange={setTab} options={[{ value: "products", label: L("المنتجات", "Products") }, { value: "lists", label: L("أسعار المطاعم", "Restaurant price lists") }, { value: "zones", label: L("أسعار المناطق", "Zone pricing") }]} />
      {tab === "products" ? <Products supplier={supplier} actor={actor} /> : tab === "lists" ? <Lists supplier={supplier} actor={actor} /> : <Zones supplier={supplier} actor={actor} />}
    </div>
  );
}

function Products({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, loc } = useT();
  const money = useMoney();
  const products = useLive("marketProducts", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<MarketProduct | "new" | null>(null);
  const [csv, setCsv] = useState(false);
  const rows = products.filter((p) => !q || p.name.ar.includes(q) || p.name.en.toLowerCase().includes(q.toLowerCase()) || p.key.includes(q.toLowerCase())).sort((a, b) => a.category.localeCompare(b.category) || a.name.ar.localeCompare(b.name.ar, "ar"));
  const download = () => {
    const blob = new Blob(["﻿" + catalogToCsv(products)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${supplier.slug}-catalogue.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <Section icon={<Package />} title={L(`المنتجات (${products.length})`, `Products (${products.length})`)} action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="ghost" icon={<Download />} onClick={download}>CSV</Button>{supplierCan(actor, "catalog") ? <><Button size="sm" variant="secondary" icon={<FileUp />} onClick={() => setCsv(true)}>{L("استيراد", "Import")}</Button><Button size="sm" icon={<Plus />} onClick={() => setEdit("new")}>{L("منتج", "Product")}</Button></> : null}</span>}>
      <Input wrapClassName="mb-3 max-w-sm" icon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} aria-label={L("بحث", "Search")} placeholder={L("بحث…", "Search…")} />
      {!rows.length ? <EmptyState icon={<Package />} title={L("لسه مفيش منتجات", "No products yet")} body={L("أضف منتج أو استورد ملف CSV.", "Add a product or import a CSV.")} compact /> : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-start">{L("المنتج", "Product")}</th><th className="p-2">{L("القسم", "Category")}</th><th className="p-2">{L("العبوات", "Packs")}</th><th className="p-2">{L("مخزون", "Stock")}</th><th className="p-2">{L("ضريبة", "VAT")}</th><th className="p-2" /></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id} className={`border-t border-line ${p.active ? "" : "opacity-50"}`}>
                <td className="p-2"><b>{loc(p.name)}</b> <span className="text-muted">{[p.brand, p.grade].filter(Boolean).join(" · ")}</span>{p.promo ? <Badge size="sm" tone="danger" className="ms-1">{p.promo.pct}%</Badge> : null}</td>
                <td className="p-2 text-center">{loc(CATEGORY[p.category].label)}</td>
                <td className="p-2">{p.packs.map((k) => <span key={k.id} className="block">{loc(k.label)} · <span className="num">{money(k.price)}</span>{k.tiers.length ? <span className="text-ok"> ({k.tiers.map((t) => `${t.minQty}+ ${money(t.price, true)}`).join(", ")})</span> : null}</span>)}</td>
                <td className={`num p-2 text-center ${p.stock <= 5 ? "font-bold text-danger" : ""}`}>{p.stock}</td>
                <td className="num p-2 text-center">{p.vatBp / 100}%</td>
                <td className="p-2 text-end">{supplierCan(actor, "catalog") ? <Button size="sm" variant="ghost" icon={<Pencil />} aria-label={L("تعديل", "Edit")} onClick={() => setEdit(p)} /> : null}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {edit ? <ProductDialog product={edit === "new" ? null : edit} actor={actor} onClose={() => setEdit(null)} /> : null}
      {csv ? <CsvDialog actor={actor} onClose={() => setCsv(false)} /> : null}
    </Section>
  );
}

function ProductDialog({ product, actor, onClose }: { product: MarketProduct | null; actor: SupplierActor; onClose: () => void }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const { toast } = useToast();
  const [v, setV] = useState<Omit<MarketProduct, "id" | "createdAt" | "updatedAt" | "supplierId">>(() => product ? (({ id: _i, createdAt: _c, updatedAt: _u, supplierId: _s, ...rest }) => rest)(product) : {
    category: "produce", key: "", name: { ar: "", en: "" }, synonyms: [], brand: "", grade: "", origin: "", colour: "", photo: null, baseUnit: "g", packs: [{ id: "p1", label: { ar: "كيلو", en: "kg" }, base: 1000, price: 0, tiers: [] }], stock: 0, minQty: 1, vatBp: 0, certified: false, active: true, promo: null,
  });
  const setPack = (i: number, p: Partial<MarketPack>) => setV((x) => ({ ...x, packs: x.packs.map((k, j) => (j === i ? { ...k, ...p } : k)) }));
  const [promo, setPromo] = useState(!!v.promo);
  return (
    <Dialog open onClose={onClose} size="lg" title={product ? loc(product.name) : L("منتج جديد", "New product")} footer={<Button onClick={async () => { try { await saveProduct(repo, actor, product, { ...v, key: v.key.trim().toLowerCase() || v.name.en.trim().toLowerCase().replace(/\s+/g, "-") || v.name.ar.trim(), promo: promo ? v.promo ?? { pct: 10, until: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), label: { ar: "عرض", en: "Offer" } } : null }); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("حفظ", "Save")}</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={L("الاسم (عربي)", "Name (Arabic)")} value={v.name.ar} onChange={(e) => setV((x) => ({ ...x, name: { ...x.name, ar: e.target.value } }))} />
          <Input label={L("الاسم (إنجليزي)", "Name (English)")} value={v.name.en} onChange={(e) => setV((x) => ({ ...x, name: { ...x.name, en: e.target.value } }))} />
          <Select label={L("القسم", "Category")} value={v.category} onChange={(e) => setV((x) => ({ ...x, category: e.target.value as MarketCategory }))} options={CATEGORIES.map((c) => ({ value: c, label: loc(CATEGORY[c].label) }))} />
          <Input label={L("الكود الموحد (tomato, chicken-whole…)", "Shared key (tomato, chicken-whole…)")} value={v.key} onChange={(e) => setV((x) => ({ ...x, key: e.target.value }))} />
          <Input label={L("الماركة", "Brand")} value={v.brand} onChange={(e) => setV((x) => ({ ...x, brand: e.target.value }))} />
          <Input label={L("الفرز / الدرجة", "Grade")} value={v.grade} onChange={(e) => setV((x) => ({ ...x, grade: e.target.value }))} />
          <Select label={L("الوحدة الأساسية", "Base unit")} value={v.baseUnit} onChange={(e) => setV((x) => ({ ...x, baseUnit: e.target.value as MarketProduct["baseUnit"] }))} options={[{ value: "g", label: L("جرام", "gram") }, { value: "ml", label: L("مللي", "ml") }, { value: "pc", label: L("قطعة", "piece") }]} />
          <Input label={L("ضريبة %", "VAT %")} type="number" value={v.vatBp / 100} onChange={(e) => setV((x) => ({ ...x, vatBp: Math.round((Number(e.target.value) || 0) * 100) }))} />
          <Input label={L("المخزون (عبوات)", "Stock (packs)")} type="number" value={v.stock} onChange={(e) => setV((x) => ({ ...x, stock: Number(e.target.value) || 0 }))} />
          <Input label={L("أقل كمية للطلب", "Minimum quantity")} type="number" value={v.minQty} onChange={(e) => setV((x) => ({ ...x, minQty: Math.max(1, Number(e.target.value) || 1) }))} />
        </div>
        <Input label={L("كلمات بحث إضافية (مفصولة بفاصلة)", "Extra search words (comma separated)")} value={v.synonyms.join("، ")} onChange={(e) => setV((x) => ({ ...x, synonyms: e.target.value.split(/[,،]/).map((s) => s.trim()).filter(Boolean) }))} />
        {v.packs.map((k, i) => (
          <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-4 sm:items-end">
            <Input label={L("العبوة", "Pack")} value={k.label.ar} onChange={(e) => setPack(i, { label: { ar: e.target.value, en: e.target.value } })} />
            <Input label={L("كمية العبوة (وحدة أساسية)", "Pack size (base units)")} type="number" value={k.base} onChange={(e) => setPack(i, { base: Number(e.target.value) || 0 })} />
            <MoneyInput label={L("السعر", "Price")} value={k.price} onChange={(u) => setPack(i, { price: u })} />
            <div className="grid grid-cols-2 gap-2">
              <Input label={L("من كمية", "From qty")} type="number" value={k.tiers[0]?.minQty ?? ""} onChange={(e) => { const n = Number(e.target.value) || 0; setPack(i, { tiers: n ? [{ minQty: n, price: k.tiers[0]?.price ?? k.price }] : [] }); }} />
              <MoneyInput label={L("سعر الجملة", "Tier price")} value={k.tiers[0]?.price ?? 0} onChange={(u) => setPack(i, { tiers: k.tiers[0] ? [{ ...k.tiers[0], price: u }] : [] })} />
            </div>
          </div>
        ))}
        <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setV((x) => ({ ...x, packs: [...x.packs, { id: `p${x.packs.length + 1}`, label: { ar: "", en: "" }, base: 0, price: 0, tiers: [] }] }))}>{L("عبوة كمان", "Add pack")}</Button>
        <Switch checked={promo} onChange={setPromo} label={<span className="inline-flex items-center gap-1.5"><Tags className="size-4" />{L("عرض ترويجي", "Promotion")}</span>} />
        {promo ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <Input label={L("خصم %", "Discount %")} type="number" value={v.promo?.pct ?? 10} onChange={(e) => setV((x) => ({ ...x, promo: { pct: Number(e.target.value) || 0, until: x.promo?.until ?? new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), label: x.promo?.label ?? { ar: "عرض", en: "Offer" } } }))} />
            <Input label={L("لحد", "Until")} type="date" value={v.promo?.until ?? ""} onChange={(e) => setV((x) => ({ ...x, promo: { pct: x.promo?.pct ?? 10, until: e.target.value, label: x.promo?.label ?? { ar: "عرض", en: "Offer" } } }))} />
            <Input label={L("اسم العرض", "Label")} value={v.promo?.label.ar ?? ""} onChange={(e) => setV((x) => ({ ...x, promo: { pct: x.promo?.pct ?? 10, until: x.promo?.until ?? "", label: { ar: e.target.value, en: e.target.value } } }))} />
          </div>
        ) : null}
        <Switch checked={v.active} onChange={(a) => setV((x) => ({ ...x, active: a }))} label={L("ظاهر في السوق", "Visible in the market")} />
      </div>
    </Dialog>
  );
}

function CsvDialog({ actor, onClose }: { actor: SupplierActor; onClose: () => void }) {
  const { L } = useT();
  const repo = useRepo();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const parsed = useMemo(() => (text.trim() ? parseCatalogCsv(text) : null), [text]);
  return (
    <Dialog open onClose={onClose} size="lg" title={L("استيراد CSV", "Import CSV")} description={L("الأعمدة:", "Columns:") + " " + CSV_HEADER} footer={<Button disabled={!parsed?.products.length} onClick={async () => { try { const r = await importProducts(repo, actor, parsed!.products); toast({ title: L(`اتضاف ${r.created} واتحدث ${r.updated}`, `${r.created} added, ${r.updated} updated`), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L(`استورد ${parsed?.products.length ?? 0}`, `Import ${parsed?.products.length ?? 0}`)}</Button>}>
      <div className="grid gap-3">
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2 text-[13px]"><FileUp className="size-4" />{L("اختار ملف", "Choose a file")}<input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} /></label>
        <Textarea rows={8} aria-label="CSV" value={text} onChange={(e) => setText(e.target.value)} placeholder={CSV_HEADER} className="font-mono text-[12px]" />
        {parsed?.errors.length ? <div className="grid gap-1 rounded-xl bg-danger-soft p-2 text-[12.5px]">{parsed.errors.slice(0, 10).map((er) => <p key={`${er.line}${er.message}`}>{L("سطر", "Line")} {er.line}: {er.message}</p>)}</div> : null}
      </div>
    </Dialog>
  );
}

function Lists({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L } = useT();
  const money = useMoney();
  const repo = useRepo();
  const { toast } = useToast();
  const lists = useLive("marketPriceLists", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const orders = useLive("marketOrders", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  // restaurants this supplier already deals with (orders) — it never browses the restaurants' tables
  const customers = [...new Map(orders.map((o) => [o.restaurantId, o.restaurantName])).entries()];
  const [edit, setEdit] = useState<{ row: MarketPriceList | null; restaurantId: string; name: string } | null>(null);
  const can = supplierCan(actor, "settings");
  return (
    <Section icon={<Tags />} title={L("أسعار تعاقد لكل مطعم", "Contract prices per restaurant")} subtitle={L("خصم على الكتالوج وحد ائتمان وأيام سداد", "Catalogue discount, credit limit and payment days")}>
      {!customers.length ? <EmptyState icon={<Tags />} title={L("لسه مفيش عملاء", "No customers yet")} compact /> : (
        <div className="grid gap-2">
          {customers.map(([rid, name]) => {
            const row = lists.find((l) => l.restaurantId === rid) ?? null;
            return (
              <Card key={rid} className="flex flex-wrap items-center gap-3 p-3 text-[13px]">
                <b className="min-w-0 flex-1">{name}</b>
                {row ? <><Badge tone={row.active ? "ok" : "neutral"} size="sm">{row.active ? L("شغال", "Active") : L("متوقف", "Off")}</Badge><span>{L("خصم", "Discount")} {row.discountBp / 100}%</span><span>{L("ائتمان", "Credit")} <span className="num">{money(row.creditLimit, true)}</span> / {row.creditDays} {L("يوم", "days")}</span></> : <span className="text-muted">{L("أسعار الكتالوج", "Catalogue prices")}</span>}
                {can ? <Button size="sm" variant="secondary" onClick={() => setEdit({ row, restaurantId: rid, name })}>{row ? L("تعديل", "Edit") : L("اعمل قايمة", "Create list")}</Button> : null}
              </Card>
            );
          })}
        </div>
      )}
      {edit ? <ListDialog {...edit} onClose={() => setEdit(null)} onSave={async (v) => { try { await savePriceList(repo, actor, edit.row, v); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); setEdit(null); } catch (e) { toast({ title: errText(e), tone: "error" }); } }} /> : null}
    </Section>
  );
}

function ListDialog({ row, restaurantId, name, onClose, onSave }: { row: MarketPriceList | null; restaurantId: string; name: string; onClose: () => void; onSave: (v: Omit<MarketPriceList, "id" | "createdAt" | "updatedAt" | "supplierId">) => void }) {
  const { L } = useT();
  const [discount, setDiscount] = useState((row?.discountBp ?? 0) / 100);
  const [limit, setLimit] = useState(row?.creditLimit ?? 0);
  const [days, setDays] = useState(row?.creditDays ?? 14);
  const [active, setActive] = useState(row?.active ?? true);
  return (
    <Dialog open onClose={onClose} size="sm" title={name} footer={<Button onClick={() => onSave({ restaurantId, name: row?.name ?? name, discountBp: Math.round(discount * 100), overrides: row?.overrides ?? [], creditLimit: limit, creditDays: days, active })}>{L("حفظ", "Save")}</Button>}>
      <div className="grid gap-3">
        <Input label={L("خصم على الكتالوج %", "Catalogue discount %")} type="number" value={discount} onChange={(e) => setDiscount(Number(e.target.value) || 0)} />
        <MoneyInput label={L("حد الائتمان", "Credit limit")} value={limit} onChange={setLimit} />
        <Input label={L("أيام السداد", "Payment days")} type="number" value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} />
        <Switch checked={active} onChange={setActive} label={L("شغال", "Active")} />
      </div>
    </Dialog>
  );
}

function Zones({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const { toast } = useToast();
  const [z, setZ] = useState<Record<string, number>>(supplier.zonePricing);
  const can = supplierCan(actor, "settings");
  return (
    <Section icon={<MapPin />} title={L("أسعار المناطق", "Zone pricing")} subtitle={L("خصم (+) أو زيادة (−) على الكتالوج حسب منطقة المطعم", "Discount (+) or surcharge (−) on the catalogue by the restaurant's area")} action={can ? <Button size="sm" onClick={async () => { try { await saveSupplierProfile(repo, actor, { zonePricing: Object.fromEntries(Object.entries(z).filter(([, v]) => v)) }); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("حفظ", "Save")}</Button> : null}>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {AREAS.filter((a) => supplier.zone.areas.includes(a.id) || supplier.zone.radiusKm > 0).map((a) => (
          <label key={a.id} className="flex items-center gap-2 rounded-xl border border-line p-2 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{loc(a.name)}{supplier.zone.areas.includes(a.id) ? "" : ` (${L("نطاق", "radius")})`}</span>
            <input disabled={!can} className="num h-8 w-20 rounded-lg border border-line bg-surface px-2 text-center" type="number" aria-label={loc(a.name)} value={(z[a.id] ?? 0) / 100} onChange={(e) => setZ((x) => ({ ...x, [a.id]: Math.round((Number(e.target.value) || 0) * 100) }))} />%
          </label>
        ))}
      </div>
    </Section>
  );
}
