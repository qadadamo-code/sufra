/**
 * مكونات الخيار الإضافي (Saqr 2026-12-03): لما الخيار يكون صنف من المنيو، بتتحدد هنا الأصناف اللي جواه وكمية كل صنف
 * (برجرين، أو برجر وبطاطس). منها بتتحسب تكلفة الخيار ومكونات المخزن اللي بتتخصم، والتغليف بيتبع نوع الطلب الرئيسي
 * (صالة أو تيك أواي).
 */
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useLive } from "@/data/hooks";
import type { MenuItem } from "@/data/types";
import { formatMoney, moneyHidden } from "@/lib/money";
import { Button, Dialog, IconButton, Input, Select } from "@/ui";
import { useCc } from "../useCc";
import type { OptPart } from "./sideOptions";

const money = (u: number) => formatMoney(Math.round(u), { lang: "ar" });

export function OptionPartsDialog({ open, title, parts, items, readOnly, onClose, onSave }: {
  open: boolean;
  title: string;
  parts: OptPart[];
  items: MenuItem[];
  readOnly?: boolean;
  onClose: () => void;
  onSave: (parts: OptPart[]) => void;
}) {
  const [rows, setRows] = useState<{ itemId: string; qty: string }[]>([]);
  useEffect(() => {
    if (open) setRows(parts.length ? parts.map((p) => ({ itemId: p.itemId, qty: String(p.qty) })) : [{ itemId: "", qty: "1" }]);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const clean = rows.map((r) => ({ itemId: r.itemId, qty: Number(r.qty) || 0 })).filter((r) => r.itemId && r.qty > 0);
  const options = [{ value: "", label: "— اختار صنف —" }, ...items.map((i) => ({ value: i.id, label: i.name.ar || i.name.en }))];
  return (
    <Dialog open={open} onClose={onClose} title={`مكونات الخيار: ${title}`} size="lg"
      description="حدد أصناف المنيو اللي جوه الخيار ده وكمية كل صنف. منها بتتحسب تكلفته ومكونات المخزن اللي بتتخصم، والتغليف حسب الصنف الرئيسي صالة أو تيك أواي."
      footer={readOnly ? <Button variant="secondary" onClick={onClose}>إغلاق</Button> : (
        <div className="flex flex-wrap justify-end gap-2">
          {parts.length ? <Button variant="ghost" className="text-danger" onClick={() => onSave([])}>مش صنف من المنيو</Button> : null}
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button disabled={!clean.length} onClick={() => onSave(clean)}>حفظ</Button>
        </div>
      )}>
      <div className="grid gap-2">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_90px_auto] items-end gap-2">
            <Select label={i === 0 ? "الصنف" : undefined} aria-label="الصنف" value={r.itemId} disabled={readOnly} options={options}
              onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, itemId: e.target.value } : x)))} />
            <Input label={i === 0 ? "الكمية" : undefined} aria-label="الكمية" inputMode="decimal" dir="ltr" className="num" value={r.qty} disabled={readOnly}
              onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} />
            {!readOnly ? <IconButton label="شيل" size="sm" onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 /></IconButton> : <span />}
          </div>
        ))}
        {!readOnly ? <Button variant="ghost" icon={<Plus />} className="justify-self-start" onClick={() => setRows([...rows, { itemId: "", qty: "1" }])}>صنف تاني</Button> : null}
        {/* بنفس صلاحية رؤية الأسعار والتكاليف في الأدوار (Saqr 2026-12-03) */}
        {open && clean.length && !moneyHidden() ? <PartsCost parts={clean} items={items} /> : null}
      </div>
    </Dialog>
  );
}

/** total cost of the parts from each item's components, with the packaging of a dine-in or a takeaway order */
function PartsCost({ parts, items }: { parts: OptPart[]; items: MenuItem[] }) {
  const cc = useCc();
  const recipes = useLive("recipes").data;
  const recipeOf = (id: string) => recipes.find((r) => r.ownerType === "menu_item" && r.ownerId === id && !r.scopeItemId);
  const cost = (id: string, kind: "dine" | "pickup") => {
    const r = recipeOf(id);
    if (!r) return null;
    const per = 1 / Math.max(1, r.yieldQty || 1);
    return r.lines.reduce((a, l) => (l.use && l.use !== kind ? a : a + l.qty * cc.prod.unitCost(l.itemId)), 0) * per;
  };
  const rows = parts.map((p) => ({ ...p, name: items.find((i) => i.id === p.itemId)?.name.ar ?? "—", dine: cost(p.itemId, "dine"), pickup: cost(p.itemId, "pickup") }));
  const total = (k: "dine" | "pickup") => rows.reduce((a, r) => a + (r[k] ?? 0) * r.qty, 0);
  const missing = rows.filter((r) => r.dine == null);
  return (
    <div className="mt-2 grid gap-1 rounded-xl border border-line bg-surface-2 p-3 text-[13px]">
      {rows.map((r, i) => (
        <div key={i} className="flex justify-between gap-2"><span>{r.name} × <span className="num">{r.qty}</span></span><span className="num text-muted">{r.dine == null ? "مالوش مكونات" : money(r.dine * r.qty)}</span></div>
      ))}
      <div className="mt-1 flex justify-between gap-2 border-t border-line pt-2 font-bold"><span>تكلفة الخيار في الصالة</span><span className="num">{money(total("dine"))}</span></div>
      <div className="flex justify-between gap-2 font-bold"><span>تكلفة الخيار تيك أواي</span><span className="num">{money(total("pickup"))}</span></div>
      {missing.length ? <p className="text-[12px] text-warn">الأصناف اللي مالهاش مكونات في أصناف البيع مش داخلة في التكلفة.</p> : null}
    </div>
  );
}
