/** إضافة وتعديل صنف في المنيو: الاسم بالعربي والإنجليزي، السعر والخصم، وقت التحضير، الوصف، الصورة، الفئة، القنوات، ظاهر ومميز. */
import { useState } from "react";
import { useDb, useLive } from "@/data/hooks";
import { useMenuBranch } from "./menuBranch";
import { channelsOf, soldOn, soldPatch } from "@/data/channels";
import type { MenuCategory, MenuItem, SalesChannel } from "@/data/types";
import { UNITS_PER_MAJOR } from "@/lib/money";
import { Trash2 } from "lucide-react";
import { Button, Dialog, Input, Segmented, Select, Switch, Textarea, useToast } from "@/ui";
import { ImageField } from "../ui";

/** the channels a till sells on, like Bonbell's scenarios */
export const CHANNELS: { id: SalesChannel; label: string }[] = [
  { id: "delivery", label: "توصيل" },
  { id: "dine_in", label: "صالة" },
  { id: "takeaway", label: "تيك أواي" },
];

const num = (s: string) => {
  const n = Number(String(s).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function ItemDialog({ item, cats, items = [], defaultCat, sort, onClose, onSaved }: { item: MenuItem | null; cats: MenuCategory[]; items?: MenuItem[]; defaultCat: string; sort: number; onClose: () => void; onSaved?: (id: string) => void }) {
  const db = useDb();
  const { toast } = useToast();
  const channels = channelsOf(useLive("settings").data[0]);
  const menuBranch = useMenuBranch();
  const [d, setD] = useState(() => ({
    ar: item?.name.ar ?? "",
    en: item?.name.en ?? "",
    price: item ? String(item.price / UNITS_PER_MAJOR) : "",
    pct: item && item.price && item.discount ? String(Math.round((item.discount / item.price) * 1000) / 10) : "0",
    // الخصم بالقيمة أو بالنسبة: على السعر 1 بس
    discKind: "pct" as "pct" | "amount",
    discAmt: item?.discount ? String(item.discount / UNITS_PER_MAJOR) : "",
    prep: String(item?.prepMinutes ?? 15),
    kcal: item?.calories ? String(item.calories) : "",
    descAr: item?.description.ar ?? "",
    descEn: item?.description.en ?? "",
    imageUrl: item?.imageUrl ?? null,
    categoryId: item?.categoryId ?? defaultCat ?? cats[0]?.id ?? "",
    hiddenOn: item?.hiddenOn ?? ([] as SalesChannel[]),
    offChannels: item?.offChannels ?? ([] as string[]),
    offBranches: item?.offBranches ?? ([] as string[]),
    active: item?.active ?? true,
    recommended: item?.recommended ?? false,
    // سعر مفتوح: الكاشير بيكتب السعر وقت البيع (ملف المطعم > الكاشير > أصناف بسعر مفتوح)
    openPrice: item?.openPrice ?? false,
    // أصناف داخل الصنف (عرض أو بوكس بيشمل أصناف من المنيو): بتظهر تحته في الفاتورة وبتتحسب في مبيعاتها
    comboOf: item?.comboOf ?? ([] as { itemId: string; qty: number }[]),
  }));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  const price = Math.round(num(d.price) * UNITS_PER_MAJOR);
  const pct = d.discKind === "pct" ? Math.min(100, num(d.pct)) : num(d.price) ? Math.min(100, (num(d.discAmt) / num(d.price)) * 100) : 0;
  const final = d.discKind === "pct" ? Math.round((num(d.price) * (1 - pct / 100)) * 100) / 100 : Math.max(0, Math.round((num(d.price) - num(d.discAmt)) * 100) / 100);
  const save = async () => {
    setBusy(true);
    try {
      const fields: Partial<MenuItem> = {
        name: { ar: d.ar.trim(), en: d.en.trim() || d.ar.trim() },
        description: { ar: d.descAr.trim(), en: d.descEn.trim() },
        price,
        discount: Math.max(0, price - Math.round(final * UNITS_PER_MAJOR)),
        prepMinutes: Math.max(0, Math.round(num(d.prep))),
        calories: d.kcal.trim() ? Math.round(num(d.kcal)) : null,
        imageUrl: d.imageUrl,
        categoryId: d.categoryId,
        hiddenOn: d.hiddenOn,
        offChannels: d.offChannels,
        offBranches: d.offBranches,
        active: d.active,
        recommended: d.recommended,
        openPrice: d.openPrice,
        comboOf: d.comboOf.filter((c) => c.itemId),
      };
      const row = item
        ? await db.update("menuItems", item.id, fields)
        : await db.insert("menuItems", {
            cost: null, sku: null, stationId: null, modifierGroupIds: [], tags: [], available: true, vatExempt: false, sort,
            channelPrices: {}, branchPrices: {}, schedule: [], allergens: [], calories: fields.calories ?? null,
            ...(fields as Required<Pick<MenuItem, "name" | "description" | "price" | "prepMinutes" | "categoryId" | "active">>),
            imageUrl: d.imageUrl, branchId: menuBranch, hiddenOn: d.hiddenOn, offChannels: d.offChannels, offBranches: d.offBranches, discount: fields.discount, recommended: d.recommended, openPrice: d.openPrice, comboOf: fields.comboOf ?? [],
          });
      toast({ tone: "success", title: "اتحفظ الصنف" });
      onClose();
      if (!item) onSaved?.(row.id);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={item ? "تعديل الصنف" : "إضافة صنف"}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button loading={busy} disabled={!d.ar.trim() || !d.categoryId || (price <= 0 && !d.openPrice)} onClick={save}>حفظ</Button></div>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="الاسم بالعربي" value={d.ar} onChange={(e) => set({ ar: e.target.value })} />
          <Input label="الاسم بالإنجليزي" dir="ltr" value={d.en} onChange={(e) => set({ en: e.target.value })} />
        </div>
        <div className="grid gap-3 rounded-2xl border border-line p-3 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-end">
          <Input label="السعر 1 (جنيه)" inputMode="decimal" className="num" dir="ltr" value={d.price} onChange={(e) => set({ price: e.target.value })} />
          <Segmented size="sm" label="الخصم" value={d.discKind} onChange={(v) => set(v === "amount" ? { discKind: v, discAmt: String(Math.max(0, Math.round((num(d.price) - final) * 100) / 100) || "") } : { discKind: v, pct: String(Math.round(pct * 10) / 10) })} options={[{ value: "pct", label: "نسبة %" }, { value: "amount", label: "قيمة" }]} />
          {d.discKind === "pct"
            ? <Input label="نسبة الخصم %" inputMode="decimal" className="num" dir="ltr" value={d.pct} onChange={(e) => set({ pct: e.target.value })} />
            : <Input label="قيمة الخصم (جنيه)" inputMode="decimal" className="num" dir="ltr" value={d.discAmt} onChange={(e) => set({ discAmt: e.target.value })} />}
          <div className="grid gap-1 pb-1 text-[13.5px]"><span className="text-muted">السعر بعد الخصم</span><b className="num text-[16px]">{final}</b></div>
          <p className="text-[12.5px] text-muted sm:col-span-4">الخصم على السعر 1 بس، ومش بيتطبق على السعر 2 و3.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="وقت التحضير (دقيقة)" inputMode="numeric" className="num" dir="ltr" value={d.prep} onChange={(e) => set({ prep: e.target.value })} />
          <Input label="السعرات" inputMode="numeric" className="num" dir="ltr" value={d.kcal} onChange={(e) => set({ kcal: e.target.value })} />
          <Select label="الفئة" value={d.categoryId} onChange={(e) => set({ categoryId: e.target.value })} options={cats.map((c) => ({ value: c.id, label: c.name.ar }))} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Textarea label="الوصف بالعربي" rows={3} value={d.descAr} onChange={(e) => set({ descAr: e.target.value })} />
          <Textarea label="الوصف بالإنجليزي" rows={3} dir="ltr" value={d.descEn} onChange={(e) => set({ descEn: e.target.value })} />
        </div>
        <ImageField value={d.imageUrl} onChange={(imageUrl) => set({ imageUrl })} />
        <div>
          <p className="mb-2 text-[13px] font-semibold text-ink-2">قنوات البيع المفعل فيها</p>
          <div className="flex flex-wrap gap-2">
            {channels.map((c) => {
              const on = soldOn(d, c);
              return (
                <button key={c.id} type="button" aria-pressed={on} onClick={() => set(soldPatch(d, c, !on))}
                  className={on ? "h-10 rounded-xl border border-primary bg-primary-soft px-4 text-[14px] font-semibold" : "h-10 rounded-xl border border-line px-4 text-[14px] text-muted"}>
                  {on ? "✓ " : ""}{c.name}
                </button>
              );
            })}
          </div>
        </div>
        {/* «أصناف داخل الصنف» اتلغت: البوكس بيتعمل بمجموعة خيارات، والخيار الإضافي مربوط بالصنف الرئيسي */}
        {d.comboOf.length ? (
          <div className="grid gap-2 rounded-xl border border-warn/50 bg-warn-soft px-3 py-2 text-[13px]">
            <span>الصنف ده متعرّف بالطريقة القديمة («أصناف داخل الصنف»: {d.comboOf.map((c) => items.find((x) => x.id === c.itemId)?.name.ar ?? "—").join("، ")}). الطريقة دي اتلغت: اعمل مجموعة خيارات فيها خيارات إضافية مربوطة بالأصناف دي، وبعدين شيلها من هنا.</span>
            <div><Button size="sm" variant="soft" icon={<Trash2 />} onClick={() => set({ comboOf: [] })}>شيل الأصناف القديمة</Button></div>
          </div>
        ) : null}
        {/* كل زرار في كارت لوحده علشان ما يدخلوش في بعض */}
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-line px-3"><Switch checked={d.active} onChange={(active) => set({ active })} label="ظاهر" description="الصنف المخفي ما بيظهرش للكاشير" /></div>
          <div className="rounded-xl border border-line px-3"><Switch checked={d.recommended} onChange={(recommended) => set({ recommended })} label="مميز" description="بيظهر في المميزة عند الكاشير" /></div>
          <div className="rounded-xl border border-line px-3"><Switch checked={d.openPrice} onChange={(openPrice) => set({ openPrice })} label="سعر مفتوح" description="الكاشير يكتب السعر وملاحظة وقت البيع (لازم تفعيلها في ملف المطعم)" /></div>
        </div>
      </div>
    </Dialog>
  );
}
