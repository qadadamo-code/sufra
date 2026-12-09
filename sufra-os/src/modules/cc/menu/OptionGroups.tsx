/**
 * المنيو > خيارات إضافية > مجموعة خيارات (Saqr 2026-12-04 21:01): كل مجموعات الخيارات في مكان واحد. من هنا تعرّف المجموعة،
 * تربطها بالأصناف أو تشيلها منها بسهولة، وتظهرها أو تخفيها عن كل الأصناف المربوطة بيها مرة واحدة.
 * المخفية بتفضل ظاهرة في كرت الصنف (بعلامة «مخفية») وبتختفي من الكاشير والكول سنتر والكشك.
 * (Saqr 2026-12-04 22:49) حذف مجموعة مش لازمة، ودمج المجموعات المتشابهة (نفس الاسم والنوع والخيارات بأسعارها) في مجموعة واحدة
 * مربوطة بكل أصنافهم. الفواتير القديمة مش بتتأثر: كل سطر شايل اسم الخيار وسعره.
 */
import { useMemo, useState } from "react";
import { Combine, Link2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { MenuCategory, MenuItem, Modifier, ModifierGroup } from "@/data/types";
import { inChunks } from "@/lib/batch";
import { cn } from "@/lib/cn";
import { Badge, Button, Card, Dialog, EmptyState, IconButton, Input, Switch, useToast } from "@/ui";
import { Confirm } from "../finance/ui";
import { listsOf } from "../lib";
import { GroupDialog } from "./GroupDialog";

export function OptionGroups({ readOnly, groups, mods, items, cats }: { readOnly: boolean; groups: ModifierGroup[]; mods: Modifier[]; items: MenuItem[]; cats: MenuCategory[] }) {
  const db = useDb();
  const { toast } = useToast();
  const settings = useLive("mfgSettings").data[0];
  const lists = listsOf(settings);
  const off = useMemo(() => new Set(lists.offGroups ?? []), [lists.offGroups]);
  const [edit, setEdit] = useState<ModifierGroup | "new" | null>(null);
  const [link, setLink] = useState<ModifierGroup | null>(null);
  const [q, setQ] = useState("");
  const [del, setDel] = useState<ModifierGroup | null>(null);
  const [merging, setMerging] = useState(false);
  const [busy, setBusy] = useState(false);
  const similar = useMemo(() => similarGroups(groups, mods, items), [groups, mods, items]);
  const linked = (g: ModifierGroup) => items.filter((i) => i.modifierGroupIds.includes(g.id));
  const shown = groups.filter((g) => !q.trim() || g.name.ar.includes(q.trim()) || g.name.en.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = async (g: ModifierGroup, on: boolean) => {
    if (!settings) return;
    const next = new Set(off);
    if (on) next.delete(g.id);
    else next.add(g.id);
    await db.update("mfgSettings", settings.id, { lists: { ...lists, offGroups: [...next] } });
    toast({ tone: "success", title: on ? `«${g.name.ar}» ظاهرة في الأصناف المربوطة` : `«${g.name.ar}» اتخفت من الأصناف المربوطة` });
  };
  const dropOff = async (ids: string[]) => {
    if (!settings || !ids.some((id) => off.has(id))) return;
    await db.update("mfgSettings", settings.id, { lists: { ...lists, offGroups: [...off].filter((x) => !ids.includes(x)) } });
  };
  const removeGroup = async (g: ModifierGroup) => {
    setBusy(true);
    try {
      const its = linked(g);
      await inChunks(its, (i) => db.update("menuItems", i.id, { modifierGroupIds: i.modifierGroupIds.filter((x) => x !== g.id) }));
      await inChunks(mods.filter((m) => m.groupId === g.id), (m) => db.remove("modifiers", m.id));
      await db.remove("modifierGroups", g.id);
      await dropOff([g.id]);
      toast({ tone: "success", title: `«${g.name.ar}» اتحذفت${its.length ? ` واتشالت من ${its.length} صنف` : ""}` });
      setDel(null);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  /** every set of look-alike groups becomes its first one (the one on most items); the copies go */
  const mergeAll = async () => {
    setBusy(true);
    let gone = 0;
    try {
      for (const set of similar) {
        const [keep, ...copies] = set.groups;
        const ids = new Set(copies.map((g) => g.id));
        const its = items.filter((i) => i.modifierGroupIds.some((x) => ids.has(x)));
        await inChunks(its, (i) => {
          const next: string[] = [];
          for (const x of i.modifierGroupIds) {
            const y = ids.has(x) ? keep.id : x;
            if (!next.includes(y)) next.push(y);
          }
          return db.update("menuItems", i.id, { modifierGroupIds: next });
        });
        for (const g of copies) {
          await inChunks(mods.filter((m) => m.groupId === g.id), (m) => db.remove("modifiers", m.id));
          await db.remove("modifierGroups", g.id);
          gone++;
        }
      }
      await dropOff(similar.flatMap((s) => s.groups.slice(1).map((g) => g.id)));
      toast({ tone: "success", title: `اتدمجت ${similar.length} مجموعة (اتشال ${gone} نسخة مكررة)` });
      setMerging(false);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الدمج", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-56 flex-1"><Input placeholder="دوّر على مجموعة" value={q} onChange={(e) => setQ(e.target.value)} icon={<Search />} aria-label="بحث" /></div>
        {!readOnly && similar.length ? <Button variant="secondary" icon={<Combine />} onClick={() => setMerging(true)}>دمج المتشابهة ({similar.length})</Button> : null}
        {!readOnly ? <Button variant="brass" icon={<Plus />} onClick={() => setEdit("new")}>مجموعة جديدة</Button> : null}
      </div>
      {!shown.length ? <EmptyState icon={<Link2 />} title="مفيش مجموعات خيارات" body="اعمل مجموعة (زي «الإضافات» أو «الصوص») واربطها بالأصناف." className="rounded-[24px] border border-dashed border-line py-12" /> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((g) => {
            const opts = mods.filter((m) => m.groupId === g.id);
            const its = linked(g);
            const on = !off.has(g.id);
            return (
              <Card key={g.id} className={cn("grid content-start gap-2 p-3", !on && "opacity-70")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{g.name.ar}{g.name.en && g.name.en !== g.name.ar ? <span className="mx-1.5 text-[12px] text-muted" dir="ltr">{g.name.en}</span> : null}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge size="sm" tone={g.required ?? g.min > 0 ? "brass" : undefined}>{g.required ?? g.min > 0 ? "مطلوب" : "اختياري"}</Badge>
                      <Badge size="sm">{g.multi ?? g.max > 1 ? `أكتر من خيار (لحد ${g.max})` : "خيار واحد"}</Badge>
                      {!on ? <Badge size="sm" tone="danger">مخفية</Badge> : null}
                    </div>
                  </div>
                  {!readOnly ? <IconButton size="sm" label="تعديل المجموعة" onClick={() => setEdit(g)}><Pencil /></IconButton> : null}
                  {!readOnly ? <IconButton size="sm" label="حذف المجموعة" onClick={() => setDel(g)}><Trash2 /></IconButton> : null}
                </div>
                <p className="text-[13px] text-muted">{opts.length ? opts.map((m) => m.name.ar).join(" · ") : "مفيش خيارات"}</p>
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                  <Button size="sm" variant="secondary" icon={<Link2 />} disabled={readOnly} onClick={() => setLink(g)}>الأصناف ({its.length})</Button>
                  <span className="flex-1" />
                  <Switch checked={on} disabled={readOnly} onChange={(v) => void toggle(g, v)} label="ظاهرة" />
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {edit ? <GroupDialog key={edit === "new" ? "new" : edit.id} item={null} group={edit === "new" ? null : edit} mods={mods} onClose={() => setEdit(null)} onCreated={(g) => setLink(g)} /> : null}
      {link ? <LinkDialog group={link} items={items} cats={cats} onClose={() => setLink(null)} /> : null}
      <Confirm open={!!del} onClose={() => setDel(null)} danger loading={busy} confirmLabel="احذف" title={`حذف «${del?.name.ar ?? ""}»؟`}
        description={del ? `${linked(del).length ? `هتتشال من ${linked(del).length} صنف` : "مش مربوطة بأي صنف"}، وخياراتها هتتحذف. الفواتير القديمة مش هتتأثر.` : ""}
        onConfirm={() => void (del && removeGroup(del))} />
      <Confirm open={merging} onClose={() => setMerging(false)} loading={busy} confirmLabel="ادمج" title="دمج المجموعات المتشابهة"
        description="كل مجموعة ليها نسخ بنفس الاسم والنوع والخيارات والأسعار هتبقى مجموعة واحدة مربوطة بكل أصنافهم، والنسخ المكررة هتتحذف."
        onConfirm={() => void mergeAll()}>
        <div className="grid max-h-72 gap-1.5 overflow-auto">
          {similar.map((s) => (
            <div key={s.groups[0].id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-[13.5px]">
              <span className="font-semibold">{s.groups[0].name.ar}</span>
              <span className="text-muted">{s.groups.length} نسخ · {s.items} صنف</span>
            </div>
          ))}
        </div>
      </Confirm>
    </div>
  );
}

/** ربط المجموعة بالأصناف: علّم على الأصناف اللي المجموعة تظهر فيها */
function LinkDialog({ group, items, cats, onClose }: { group: ModifierGroup; items: MenuItem[]; cats: MenuCategory[]; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [sel, setSel] = useState(() => new Set(items.filter((i) => i.modifierGroupIds.includes(group.id)).map((i) => i.id)));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const byCat = cats.map((c) => ({ c, its: items.filter((i) => i.categoryId === c.id && (!q.trim() || i.name.ar.includes(q.trim()) || i.name.en.toLowerCase().includes(q.trim().toLowerCase()))) })).filter((x) => x.its.length);
  const flip = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setCat = (its: MenuItem[], on: boolean) => setSel((s) => { const n = new Set(s); for (const i of its) if (on) n.add(i.id); else n.delete(i.id); return n; });
  const save = async () => {
    setBusy(true);
    try {
      const changes = items.filter((i) => i.modifierGroupIds.includes(group.id) !== sel.has(i.id));
      await inChunks(changes, (i) => db.update("menuItems", i.id, { modifierGroupIds: sel.has(i.id) ? [...i.modifierGroupIds, group.id] : i.modifierGroupIds.filter((x) => x !== group.id) }));
      toast({ tone: "success", title: changes.length ? `اتعدل ربط ${changes.length} صنف` : "مفيش تغيير" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={`ربط «${group.name.ar}» بالأصناف`} description={`${sel.size} صنف متعلم عليه`}
      footer={<Button block size="lg" loading={busy} onClick={() => void save()}>احفظ</Button>}>
      <div className="grid gap-3">
        <Input placeholder="دوّر على صنف" value={q} onChange={(e) => setQ(e.target.value)} icon={<Search />} aria-label="بحث عن صنف" />
        {byCat.map(({ c, its }) => {
          const all = its.every((i) => sel.has(i.id));
          return (
            <div key={c.id} className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-bold">{c.name.ar}</span>
                <button type="button" className="text-[12.5px] font-semibold text-primary" onClick={() => setCat(its, !all)}>{all ? "شيل الكل" : "علّم الكل"}</button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {its.map((i) => {
                  const on = sel.has(i.id);
                  return (
                    <button key={i.id} type="button" role="checkbox" aria-checked={on} onClick={() => flip(i.id)}
                      className={cn("rounded-full border px-3 py-1.5 text-[13.5px] font-semibold", on ? "border-brass bg-brass/15 text-brass-text" : "border-line text-muted hover:text-ink")}>
                      {on ? "✓ " : ""}{i.name.ar}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

/** groups that are the same group copied: same branch, name, kind and options (name, price, link). The first of each set is
 * the one on most items (then the oldest), so it is the one kept. */
export function similarGroups(groups: ModifierGroup[], mods: Modifier[], items: Pick<MenuItem, "modifierGroupIds">[]) {
  const sig = (g: ModifierGroup) => JSON.stringify([
    g.branchId ?? null, g.name.ar.trim(), g.min, g.max, g.required ?? g.min > 0, g.multi ?? g.max > 1,
    mods.filter((m) => m.groupId === g.id).map((m) => [m.name.ar.trim(), m.price, m.sideOptionId ?? null, m.menuItemId ?? null, m.minQty ?? 0, m.maxQty ?? 0]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ]);
  const uses = (g: ModifierGroup) => items.filter((i) => i.modifierGroupIds.includes(g.id)).length;
  const by = new Map<string, ModifierGroup[]>();
  for (const g of groups) {
    const k = sig(g);
    by.set(k, [...(by.get(k) ?? []), g]);
  }
  return [...by.values()].filter((gs) => gs.length > 1).map((gs) => {
    const sorted = [...gs].sort((a, b) => uses(b) - uses(a) || a.createdAt.localeCompare(b.createdAt));
    return { groups: sorted, items: items.filter((i) => i.modifierGroupIds.some((x) => gs.some((g) => g.id === x))).length };
  });
}
