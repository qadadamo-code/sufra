/**
 * الخيارات الإضافية (Side Options في Bonbell): المكان الوحيد اللي بيتعدل فيه اسم الخيار بالعربي والإنجليزي وسعره وإتاحته،
 * وأي تعديل بيتطبق على الخيار ده في كل الأصناف. والخيار ممكن يكون صنف من المنيو (زي برجر جوه بوكس) عشان يتحسب في مبيعاته.
 */
import { inChunks } from "@/lib/batch";
import { useRef, useState } from "react";
import { Camera, Plus, Trash2 } from "lucide-react";
import { readImage } from "@/modules/inventory/bits";
import { useDb, useLive } from "@/data/hooks";
import type { MenuItem, Modifier } from "@/data/types";
import { uuid } from "@/lib/id";
import { Button, Card, EmptyState, IconButton, Input, Switch, useToast } from "@/ui";
import { Confirm } from "../finance/ui";
import { listsOf } from "../lib";
import { inStep, modFieldsOf, partsOf, sideOptionsOf, withSideOptionsFor, type OptPart, type SideOpt } from "./sideOptions";
import { OptionPartsDialog } from "./OptionParts";

/** الإضافات لكل فرع (Saqr 2026-11-28): `mods` are the branch's options only, so a change stays in that branch */
export function SideOptions({ readOnly, mods, items, branchId, main }: { readOnly: boolean; mods: Modifier[]; items: MenuItem[]; branchId: string | null; main: string | null }) {
  const db = useDb();
  const { toast } = useToast();
  const settings = useLive("mfgSettings").data[0];
  const lists = listsOf(settings);
  const list = sideOptionsOf(lists, branchId, main);
  const [d, setD] = useState<{ name: string; nameAr: string; price: string; price2: string; price3: string; parts: OptPart[] }>({ name: "", nameAr: "", price: "0", price2: "", price3: "", parts: [] });
  // مكونات الخيار (Saqr 2026-12-03): the option whose parts are open ("new" = the add row)
  const [partsFor, setPartsFor] = useState<SideOpt | "new" | null>(null);
  const [q, setQ] = useState("");
  const [drop, setDrop] = useState<SideOpt | null>(null);
  // a side option with a price is also a row of أصناف البيع (its components and cost): deleting it here removes it there too
  const remove = async (o: SideOpt) => {
    await save(list.filter((x) => x.id !== o.id));
    // another branch still has this option: its components stay
    const elsewhere = [lists.sideOptions ?? [], ...Object.entries(lists.sideOptionsByBranch ?? {}).filter(([b]) => b !== branchId).map(([, l]) => l)];
    if ((branchId && branchId !== main ? elsewhere : elsewhere.slice(1)).some((l) => l.some((x) => x.id === o.id))) return (setDrop(null), toast({ tone: "success", title: "اتحذف الخيار من منيو الفرع ده" }));
    try {
      for (const r of await db.list("recipes", { where: { ownerType: "modifier", ownerId: o.id } })) await db.remove("recipes", r.id);
    } catch { /* the option is gone; a leftover recipe matches nothing */ }
    setDrop(null);
    toast({ tone: "success", title: "اتحذف الخيار من المنيو ومن أصناف البيع" });
  };
  const save = async (next: SideOpt[], changed?: SideOpt) => {
    if (!settings) return toast({ tone: "error", title: "ثوابت النظام لسه ما اتعملتش" });
    try {
      await db.update("mfgSettings", settings.id, { lists: withSideOptionsFor(lists, branchId, main, next) });
      // the option changes on every item that uses it
      if (changed) {
        const f = modFieldsOf(changed);
        await inChunks(mods.filter((m) => m.sideOptionId === changed.id && !inStep(m, changed)), (m) => db.update("modifiers", m.id, f));
      }
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error)?.message ?? e) });
    }
  };
  const edit = (o: SideOpt, p: Partial<SideOpt>) => {
    const next = { ...o, ...p };
    return save(list.map((x) => (x.id === o.id ? next : x)), next);
  };
  const add = async () => {
    const name = d.name.trim();
    if (!name) return;
    if (list.some((o) => o.name.toLowerCase() === name.toLowerCase())) return toast({ tone: "error", title: "الاسم موجود" });
    await save([...list, { id: uuid(), name, nameAr: d.nameAr.trim() || undefined, price: Number(d.price) || 0, ...(Number(d.price2) > 0 ? { price2: Number(d.price2) } : {}), ...(Number(d.price3) > 0 ? { price3: Number(d.price3) } : {}), available: true, menuItemId: d.parts[0]?.itemId ?? null, ...(d.parts.length ? { parts: d.parts } : {}) }]);
    setD({ name: "", nameAr: "", price: "0", price2: "", price3: "", parts: [] });
  };
  const usedBy = (o: SideOpt) => mods.filter((m) => m.sideOptionId === o.id).length;
  const itemName = (id: string) => items.find((x) => x.id === id)?.name.ar ?? "—";
  const partsLabel = (parts: OptPart[]) => (parts.length ? parts.map((p) => (p.qty === 1 ? itemName(p.itemId) : `${itemName(p.itemId)} × ${p.qty}`)).join(" + ") : "— مش صنف —");
  const partsButton = (parts: OptPart[], onClick: () => void, label?: string) => (
    <button type="button" aria-label={label ?? "صنف من المنيو"} onClick={onClick}
      className="flex min-h-10 w-full items-center rounded-xl border border-line bg-surface px-3 text-start text-[13px] hover:border-line-strong">
      <span className={parts.length ? "line-clamp-2" : "text-muted"}>{partsLabel(parts)}</span>
    </button>
  );
  const n = q.trim().toLowerCase();
  const rows = list.filter((o) => !n || o.name.toLowerCase().includes(n) || (o.nameAr ?? "").includes(q.trim()));
  return (
    <Card className="grid gap-3 p-3">
      <p className="text-[13px] text-muted">اسم الخيار وأسعاره وإتاحته بيتعدلوا من هنا بس (سعر 1 و2 و3 زي الأصناف الرئيسية، والكاشير بياخد السعر حسب قناة البيع، وسعر 2 أو 3 الفاضي = سعر 1)، والتعديل بيتطبق على كل أصناف الفرع ده اللي فيها الخيار ده (كل فرع إضافاته لوحده). ولو الخيار صنف من المنيو (زي برجر جوه بوكس)، اختار الصنف عشان يظهر تحته في الفاتورة ويتحسب في مبيعاته.</p>
      {!readOnly ? (
        <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_80px_80px_80px_minmax(0,1fr)_auto]">
          <Input label="الاسم بالإنجليزي" dir="ltr" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
          <Input label="الاسم بالعربي" value={d.nameAr} onChange={(e) => setD({ ...d, nameAr: e.target.value })} />
          <Input label="سعر 1" inputMode="decimal" className="num" dir="ltr" value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} />
          <Input label="سعر 2" inputMode="decimal" className="num" dir="ltr" placeholder="زي 1" value={d.price2} onChange={(e) => setD({ ...d, price2: e.target.value })} />
          <Input label="سعر 3" inputMode="decimal" className="num" dir="ltr" placeholder="زي 1" value={d.price3} onChange={(e) => setD({ ...d, price3: e.target.value })} />
          <div className="grid gap-1.5"><span className="text-[13px] font-medium text-ink-2">صنف من المنيو</span>{partsButton(d.parts, () => setPartsFor("new"))}</div>
          <Button icon={<Plus />} disabled={!d.name.trim()} onClick={add}>إضافة خيار إضافي</Button>
        </div>
      ) : null}
      <Input wrapClassName="max-w-xs" placeholder="ابحث" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-[13.5px]">
          <thead><tr className="border-b border-line text-[12.5px] text-muted"><th className="p-2 text-start">#</th><th className="p-2 text-start">بالإنجليزي</th><th className="p-2 text-start">بالعربي</th><th className="p-2 text-start">سعر 1</th><th className="p-2 text-start">سعر 2</th><th className="p-2 text-start">سعر 3</th><th className="p-2 text-start">صنف من المنيو</th><th className="p-2 text-start">الصورة</th><th className="p-2 text-start">متاح</th><th className="p-2 text-start">مستخدم في</th><th /></tr></thead>
          <tbody>
            {rows.map((o, i) => (
              <tr key={o.id} className="border-b border-line/60">
                <td className="num p-2 text-muted">{i + 1}</td>
                {readOnly ? (
                  <>
                    <td className="p-2 font-semibold" dir="ltr">{o.name}</td>
                    <td className="p-2">{o.nameAr || "—"}</td>
                    <td className="num p-2">{o.price}</td>
                    <td className="num p-2">{o.price2 || "—"}</td>
                    <td className="num p-2">{o.price3 || "—"}</td>
                    <td className="p-2">{partsOf(o).length ? partsButton(partsOf(o), () => setPartsFor(o), "مكونات الخيار") : <span className="text-muted">—</span>}</td>
                    <td className="p-2"><OptImage o={o} items={items} /></td>
                    <td className="p-2">{o.available === false ? "لأ" : "أيوه"}</td>
                  </>
                ) : (
                  <>
                    <td className="p-2"><Input aria-label="الاسم بالإنجليزي" dir="ltr" defaultValue={o.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== o.name) void edit(o, { name: v }); }} /></td>
                    <td className="p-2"><Input aria-label="الاسم بالعربي" defaultValue={o.nameAr ?? ""} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (o.nameAr ?? "")) void edit(o, { nameAr: v || undefined }); }} /></td>
                    <td className="p-2"><Input aria-label="السعر" wrapClassName="w-24" inputMode="decimal" className="num" dir="ltr" defaultValue={String(o.price)} onBlur={(e) => { const v = Number(e.target.value) || 0; if (v !== o.price) void edit(o, { price: v }); }} /></td>
                    {(["price2", "price3"] as const).map((k) => (
                      <td key={k} className="p-2"><Input aria-label={k === "price2" ? "سعر 2" : "سعر 3"} wrapClassName="w-24" inputMode="decimal" className="num" dir="ltr" placeholder="زي 1" defaultValue={o[k] ? String(o[k]) : ""} onBlur={(e) => { const v = Number(e.target.value) || 0; if (v !== (o[k] ?? 0)) void edit(o, { [k]: v > 0 ? v : undefined }); }} /></td>
                    ))}
                    <td className="p-2 min-w-[180px]">{partsButton(partsOf(o), () => setPartsFor(o))}</td>
                    <td className="p-2"><OptImage o={o} items={items} onChange={(image) => void edit(o, { image })} /></td>
                    <td className="p-2"><Switch checked={o.available !== false} onChange={(v) => void edit(o, { available: v })} label="متاح" /></td>
                  </>
                )}
                <td className="num p-2 text-muted">{usedBy(o) ? `${usedBy(o)} صنف` : "—"}</td>
                <td className="p-2 text-end">{!readOnly ? (
                  <IconButton size="sm" label={usedBy(o) ? "مستخدم في أصناف: شيله من مجموعاتها الأول" : "حذف"} disabled={usedBy(o) > 0} onClick={() => setDrop(o)}><Trash2 /></IconButton>
                ) : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? <EmptyState compact title="مافيش خيارات إضافية" body="بتتملى لوحدها لما تستورد المنيو من Bonbell، أو ضيفها من هنا." /> : null}
      </div>
      <OptionPartsDialog open={!!partsFor} readOnly={readOnly} items={items}
        title={partsFor === "new" ? d.nameAr || d.name || "خيار جديد" : partsFor ? partsFor.nameAr || partsFor.name : ""}
        parts={partsFor === "new" ? d.parts : partsFor ? partsOf(partsFor) : []}
        onClose={() => setPartsFor(null)}
        onSave={(parts) => {
          if (partsFor === "new") setD({ ...d, parts });
          else if (partsFor) void edit(partsFor, { parts: parts.length ? parts : null, menuItemId: parts[0]?.itemId ?? null });
          setPartsFor(null);
        }} />
      <Confirm open={!!drop} onClose={() => setDrop(null)} onConfirm={() => drop && remove(drop)} danger title="حذف الخيار الإضافي؟" confirmLabel="حذف"
        description={drop ? `"${drop.nameAr || drop.name}" هيتحذف من المنيو${drop.price > 0 && !drop.menuItemId ? " ومن أصناف البيع في التصنيع، ومعاه مكوناته وتكلفته" : ""}.` : undefined} />
    </Card>
  );
}

/** صورة الخيار الإضافي (Saqr 2026-12-02): الخيار المربوط بصنف رئيسي بياخد صورة الصنف، والباقي تتحطله صورة هنا وبتظهر للكاشير */
function OptImage({ o, items, onChange }: { o: SideOpt; items: MenuItem[]; onChange?: (v: string | null) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const linked = o.menuItemId ? items.find((x) => x.id === o.menuItemId) : null;
  const src = linked ? linked.imageUrl : o.image;
  const box = <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2 text-muted">{src ? <img src={src} alt="" className="size-full object-cover" /> : <Camera className="size-4" />}</span>;
  if (linked || !onChange) return <span className="inline-flex items-center gap-1.5" title={linked ? "صورة الصنف الرئيسي" : undefined}>{box}{linked ? <span className="text-[11.5px] text-muted">من الصنف</span> : null}</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <button type="button" aria-label="اختيار صورة" onClick={() => file.current?.click()}>{box}</button>
      {o.image ? <button type="button" className="text-[11.5px] text-danger" onClick={() => onChange(null)}>شيل</button> : null}
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        if (f.size > 2 * 1024 * 1024) return toast({ tone: "error", title: "الصورة أكبر من 2 MB" });
        // صغيرة علشان ما تتقلش الإعدادات اللي بتتحمل مع كل شاشة
        onChange(await readImage(f, 200, 0.7));
      }} />
    </span>
  );
}
