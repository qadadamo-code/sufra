/**
 * المنيو (زي Bonbell، Mohammed 2026-11-23): الفئات على الجنب، أصناف الفئة في جدول (الصورة، الاسم، السعر، الخصم، الوصف،
 * ظاهر، مميز، القنوات)، وتفاصيل الصنف بمجموعات الخيارات بتاعته (الاسم، مطلوب أو اختياري، خيار واحد أو أكتر، أقل وأكتر عدد،
 * وكل خيار بسعره). الكاشير بيعرض المجموعات دي ويزود سعر كل خيار على الصنف.
 */
import { inChunks } from "@/lib/batch";
import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Eye, EyeOff, Flame, Pencil, Plus, Search, Settings2, Star, Trash2, TrendingUp } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { MenuCategory, MenuItem, Modifier, ModifierGroup } from "@/data/types";
import { cn } from "@/lib/cn";
import { moneyHidden, UNITS_PER_MAJOR } from "@/lib/money";
import { costText, useItemCost } from "./itemCost";
import { PageHeader } from "@/shell/PageHeader";
import { useViewBranch } from "@/auth/viewBranch";
import { branchMenu, syncMenu, mainBranchOf, MenuBranchCtx, useMenuBranch } from "./menuBranch";
import { Badge, Button, Card, Dialog, EmptyState, IconButton, Input, Segmented, Select, Switch, SwitchTrack, useToast } from "@/ui";
import { ImageField } from "../ui";
import { AreaGate, useArea } from "../useAccess";
import { Confirm } from "../finance/ui";
import { GroupDialog } from "./GroupDialog";
import { ItemDialog } from "./ItemDialog";
import { channelsOf, soldOn } from "@/data/channels";
import { SideOptions } from "./SideOptions";
import { OptionGroups } from "./OptionGroups";
import { groupsOf } from "./bonbell";
import { linkPlan, sideOptionsOf, withSideOptionsFor } from "./sideOptions";
import { rangeClash, rangeOf, suggestRange } from "./codes";
import { useAutoCodes } from "./useAutoCodes";
import { PriceTable } from "./PriceTable";
import { listsOf } from "../lib";
import { Help } from "../Help";
import { memberCan } from "../perms";
import { useFame, FAME_LABEL } from "@/modules/menu/useFame";
import type { Fame } from "@/modules/menu/sold";

const egp = (u: number) => `${(u / UNITS_PER_MAJOR).toLocaleString("en", { maximumFractionDigits: 2 })}`;
export const pctOf = (i: Pick<MenuItem, "price" | "discount">) => (i.price && i.discount ? Math.round((i.discount / i.price) * 1000) / 10 : 0);
const err = (e: unknown) => String((e as Error)?.message ?? e);

export default function MenuPage() {
  return <AreaGate id="menu"><Body /></AreaGate>;
}

type View = "menu" | "prices" | "recommended" | "discount" | "off" | "side";

function Body() {
  const area = useArea();
  const { can, role } = useSession();
  const manage = can("menu.edit") && area.edit;
  const db = useDb();
  const channels = channelsOf(useLive("settings").data[0]);
  const { toast } = useToast();
  const catsAll = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data;
  const itemsLive = useLive("menuItems", { orderBy: [{ field: "sort" }] }).data;
  // أصناف اتحذفت بعد ما اتباع منها (Saqr 2026-12-05) ما بتظهرش تاني
  const deletedItems = listsOf(useLive("mfgSettings").data[0]).deletedItems;
  const itemsAll = useMemo(() => { const gone = new Set(deletedItems ?? []); return gone.size ? itemsLive.filter((i) => !gone.has(i.id)) : itemsLive; }, [itemsLive, deletedItems]);
  const groupsAll = useLive("modifierGroups", { orderBy: [{ field: "sort" }] }).data;
  const modsAll = useLive("modifiers", { orderBy: [{ field: "sort" }] }).data;
  // منيو منفصل لكل فرع (Saqr 2026-11-24): the screen shows and edits one branch's menu, picked at the top
  const { branchId: working } = useSession();
  const vb = useViewBranch();
  const branchRows = useLive("branches").data;
  const tills = branchRows.filter((b) => !b.isCentral);
  const main = mainBranchOf(branchRows);
  const [picked, setPicked] = useState<string | null>(null);
  const mb = [picked, vb.value, working, main].find((id) => !!id && tills.some((b) => b.id === id)) ?? main;
  const { cats, items, groups, mods } = useMemo(() => branchMenu({ cats: catsAll, items: itemsAll, groups: groupsAll, mods: modsAll }, mb, main), [catsAll, itemsAll, groupsAll, modsAll, mb, main]);
  const branchItems = items;
  const others = tills.filter((b) => b.id !== mb && branchMenu({ cats: catsAll, items: itemsAll, groups: groupsAll, mods: modsAll }, b.id, main).items.length);
  const [copyFrom, setCopyFrom] = useState("");
  const [copying, setCopying] = useState(false);
  const doCopy = async () => {
    if (!copyFrom || !mb) return;
    setCopying(true);
    try {
      const r = await syncMenu(db, branchMenu({ cats: catsAll, items: itemsAll, groups: groupsAll, mods: modsAll }, copyFrom, main), { cats, items, groups, mods }, mb);
      toast({ tone: "success", title: "اتحدث المنيو", description: `${r.added} صنف جديد، و${r.updated} صنف اتحدثت بياناته` });
      setCopyFrom("");
    } catch (e) {
      toast({ tone: "error", title: "تعذر تحديث المنيو", description: err(e) });
    } finally {
      setCopying(false);
    }
  };
  const [view, setView] = useState<View>("menu");
  const [sideTab, setSideTab] = useState<"options" | "groups">("options");
  const [catId, setCatId] = useState<string>("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<MenuCategory | "new" | null>(null);
  const [item, setItem] = useState<MenuItem | "new" | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const settings = useLive("mfgSettings").data[0];
  const { fame } = useFame();
  // تكلفة الصنف شامل الخيارات الإجبارية، بصلاحية رؤية التكاليف (Saqr 2026-12-06)
  const showCost = !moneyHidden();
  const costOf = useItemCost(groups, mods);
  const isAdmin = role === "owner" || role === "admin";
  const warnPct = listsOf(settings).menuCostWarnPct ?? 40;
  const [costSet, setCostSet] = useState(false);
  // every option on the menu is tied to the side options list (the one place its name and price change), once per visit
  const linked = useRef(false);
  useEffect(() => {
    if (!manage || linked.current || !settings || !mods.length || !items.length) return;
    linked.current = true;
    const lists = listsOf(settings);
    const plan = linkPlan(sideOptionsOf(lists, mb, main), mods, items);
    void (async () => {
      try {
        if (plan.libraryChanged) await db.update("mfgSettings", settings.id, { lists: withSideOptionsFor(lists, mb, main, plan.library) });
        await inChunks(plan.links, (l) => db.update("modifiers", l.id, { sideOptionId: l.sideOptionId, menuItemId: l.menuItemId }));
      } catch (e) {
        toast({ tone: "error", title: "تعذر ربط الخيارات بالخيارات الإضافية", description: err(e) });
      }
    })();
  }, [manage, settings, mods, items, db, toast]);
  // أكواد تلقائية: each category a block of 1000, each item the next number in it. Empty codes fill by themselves;
  // a code that is already there but outside its block changes only after the manager confirms.
  const codes = useAutoCodes(manage, cats, items);
  const [fixing, setFixing] = useState(false);
  const applyFix = async () => {
    setFixing(true);
    try {
      await inChunks(codes.fix, (f) => db.update("menuItems", f.id, { sku: f.sku }));
      toast({ tone: "success", title: `اتغيرت أكواد ${codes.fix.length} صنف` });
    } catch (e) {
      toast({ tone: "error", title: "تعذر حفظ الأكواد", description: err(e) });
    } finally {
      setFixing(false);
    }
  };
  const [showFix, setShowFix] = useState(false);
  const current = cats.find((c) => c.id === catId) ?? cats[0] ?? null;
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    const hit = (i: MenuItem) => !n || i.name.ar.toLowerCase().includes(n) || i.name.en.toLowerCase().includes(n) || (i.sku ?? "") === n;
    if (view === "recommended") return branchItems.filter((i) => i.recommended && hit(i));
    if (view === "discount") return branchItems.filter((i) => (i.discount ?? 0) > 0 && hit(i));
    if (view === "off") return branchItems.filter((i) => (!i.active || !i.available) && hit(i));
    if (n) return branchItems.filter(hit);
    return current ? branchItems.filter((i) => i.categoryId === current.id) : [];
  }, [branchItems, view, current, q]);
  const flip = async (i: MenuItem, p: Partial<MenuItem>) => {
    try {
      await db.update("menuItems", i.id, p);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: err(e) });
    }
  };
  // ترتيب الأصناف جوه الفئة (Saqr 2026-12-06): ↑↓ بتبدّل الصنف مع اللي جنبه وبترقّم الفئة من جديد، والكاشير والكول سنتر والكشك بيمشوا على نفس الترتيب
  const canOrder = manage && view === "menu" && !q.trim() && !!current && rows.length > 1;
  const moveItem = async (i: MenuItem, dir: -1 | 1) => {
    const list = [...rows];
    const at = list.findIndex((x) => x.id === i.id);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= list.length) return;
    [list[at], list[to]] = [list[to], list[at]];
    try {
      await Promise.all(list.map((x, n) => ((n + 1) * 10 !== x.sort ? db.update("menuItems", x.id, { sort: (n + 1) * 10 }) : null)));
    } catch (e) {
      toast({ tone: "error", title: "تعذر حفظ الترتيب", description: err(e) });
    }
  };
  const flipCat = async (c: MenuCategory) => {
    try {
      await db.update("menuCategories", c.id, { active: !c.active });
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: err(e) });
    }
  };
  const open = detail ? items.find((i) => i.id === detail) ?? null : null;
  return (
    <MenuBranchCtx.Provider value={mb}>
    <div className="grid gap-5">
      <PageHeader icon={<BookOpen />} title="المنيو" subtitle="الأصناف والإضافات والملاحظات وأسعارها زي ما الكاشير بيشوفها"
        actions={tills.length > 1 ? <div className="w-48"><Select aria-label="منيو الفرع" value={mb ?? ""} onChange={(e) => setPicked(e.target.value)} options={tills.map((b) => ({ value: b.id, label: `منيو ${b.name.ar}` }))} /></div> : null} />
      {manage && others.length ? (
        <Card className="flex flex-wrap items-center gap-2 p-3">
          <span className="flex basis-full items-center gap-1.5 text-[14px] font-semibold sm:basis-auto sm:flex-1">تحديث المنيو من فرع تاني<Help>الأصناف الجديدة بتتضاف بكل إضافاتها وبياناتها، والأصناف الموجودة هنا (نفس الكود أو الاسم) بتتحدث بياناتها بس، من غير تكرار. الأصناف اللي في الفرع ده بس بتفضل زي ما هي.</Help></span>
          <div className="min-w-0 flex-1 sm:w-48 sm:flex-none"><Select aria-label="حدّث من" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} options={[{ value: "", label: "حدّث المنيو من فرع…" }, ...others.map((b) => ({ value: b.id, label: b.name.ar }))]} /></div>
          <Button size="sm" variant="brass" disabled={!copyFrom} loading={copying} onClick={() => void doCopy()}>تحديث المنيو</Button>
        </Card>
      ) : null}
      {!manage ? <p className="rounded-xl border border-line px-3 py-2 text-[13.5px] text-muted">للمشاهدة بس: الدور بتاعك مالوش صلاحية تعديل المنيو.</p> : null}
      {manage && codes.fix.length ? (
        <Card className="grid gap-2 border-brass/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 basis-full text-[13.5px] sm:basis-auto sm:flex-1"><b className="num">{codes.fix.length}</b> صنف كودهم مش في نطاق أكواد فئتهم. راجع الأكواد الجديدة قبل ما تتغير.</span>
            <Button size="sm" variant="ghost" onClick={() => setShowFix((v) => !v)}>{showFix ? "إخفاء" : "عرض التغييرات"}</Button>
            <Button size="sm" variant="brass" loading={fixing} onClick={applyFix}>غيّر الأكواد</Button>
          </div>
          {showFix ? (
            <div className="max-h-60 overflow-y-auto text-[13px]">
              <table className="w-full"><thead><tr className="text-muted"><th className="p-1 text-start">الصنف</th><th className="p-1 text-start">الكود الحالي</th><th className="p-1 text-start">الكود الجديد</th></tr></thead>
                <tbody>{codes.fix.map((f) => <tr key={f.id} className="border-t border-line/60"><td className="p-1">{items.find((i) => i.id === f.id)?.name.ar}</td><td className="num p-1 text-muted">{f.from}</td><td className="num p-1 font-semibold">{f.sku}</td></tr>)}</tbody>
              </table>
            </div>
          ) : null}
        </Card>
      ) : null}
      <Segmented label="عرض" value={view} onChange={setView} options={[
        { value: "menu", label: "المنيو" },
        { value: "prices", label: "عرض في قائمة" },
        { value: "recommended", label: "المميزة" },
        { value: "discount", label: "عليها خصم" },
        { value: "off", label: "مش متاحة" },
        { value: "side", label: "خيارات إضافية" },
      ]} />
      {view === "prices" ? <PriceTable items={items} cats={cats} readOnly={!manage} costOf={showCost ? (i) => costOf(i).total : undefined} warnPct={warnPct} /> : view === "side" ? (
        <div className="grid gap-3">
          <Segmented size="sm" label="الخيارات الإضافية" value={sideTab} onChange={setSideTab} options={[{ value: "options", label: "الخيارات" }, { value: "groups", label: "مجموعة خيارات" }]} />
          {sideTab === "groups" ? <OptionGroups readOnly={!manage} groups={groups} mods={mods} items={items} cats={cats} /> : <SideOptions readOnly={!manage} mods={mods} items={items} branchId={mb} main={main} />}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          {view === "menu" ? (
            /* الجوال (Saqr 2026-12-07): الفئات شريط أفقي فوق الأصناف بدل قائمة طويلة */
            <div className="grid gap-2 md:hidden">
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
                {cats.map((c) => (
                  <button key={c.id} type="button" onClick={() => (setCatId(c.id), setQ(""))}
                    className={cn("h-10 shrink-0 rounded-full border px-3.5 text-[13.5px] font-semibold", current?.id === c.id ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface", !c.active && "text-faint line-through")}>
                    {c.name.ar} <span className="num text-[11.5px] opacity-70">{branchItems.filter((i) => i.categoryId === c.id).length}</span>
                  </button>
                ))}
              </div>
              {manage && current ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => setCat(current)}>تعديل الفئة</Button>
                  <Button size="sm" variant="outline" icon={current.active ? <EyeOff /> : <Eye />} onClick={() => flipCat(current)}>{current.active ? "إخفاء الفئة" : "إظهار الفئة"}</Button>
                  {area.add ? <Button size="sm" variant="brass" icon={<Plus />} onClick={() => setCat("new")}>فئة</Button> : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {view === "menu" ? (
            <Card className="hidden content-start gap-2 p-3 md:grid">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[14px] font-semibold">الفئات <span className="num text-muted">({cats.length})</span></span>
                {manage && area.add ? <Button size="sm" variant="brass" icon={<Plus />} onClick={() => setCat("new")}>فئة</Button> : null}
              </div>
              <div className="grid max-h-[70vh] gap-1.5 overflow-y-auto">
                {cats.map((c) => (
                  <div key={c.id} className={cn("flex items-center gap-2 rounded-xl border p-2 transition-colors", current?.id === c.id ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2")}>
                    <button type="button" onClick={() => (setCatId(c.id), setQ(""))} className="flex min-w-0 flex-1 items-center gap-2 text-start">
                      {c.imageUrl ? <img src={c.imageUrl} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : <span className="size-10 shrink-0 rounded-lg bg-surface-3" />}
                      <span className={cn("min-w-0 flex-1 text-[13.5px] font-semibold leading-tight", !c.active && "text-faint line-through")}>
                        {c.name.ar}
                        {c.name.en && c.name.en !== c.name.ar ? <span className="block text-[11.5px] font-medium text-muted" dir="ltr">{c.name.en}</span> : null}
                        <span className="num block text-[11.5px] font-medium text-muted">{branchItems.filter((i) => i.categoryId === c.id).length} صنف{rangeOf(c) ? ` · أكواد ${rangeOf(c)!.from}–${rangeOf(c)!.to}` : ""}</span>
                      </span>
                    </button>
                    {manage ? (
                      <>
                        <IconButton size="sm" label={c.active ? "إخفاء الفئة" : "إظهار الفئة"} onClick={() => flipCat(c)}>{c.active ? <Eye /> : <EyeOff />}</IconButton>
                        <IconButton size="sm" label="تعديل الفئة" onClick={() => setCat(c)}><Pencil /></IconButton>
                      </>
                    ) : null}
                  </div>
                ))}
                {!cats.length ? <EmptyState compact icon={<BookOpen />} title="مافيش فئات" body="ضيف فئة، أو استورد المنيو من Bonbell." /> : null}
              </div>
            </Card>
          ) : null}
          <Card className={cn("grid content-start gap-3 overflow-hidden p-3", view !== "menu" && "lg:col-span-2")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 text-[15px] font-semibold">{view === "menu" ? (q.trim() ? "نتيجة البحث" : current ? `أصناف ${current.name.ar}` : "الأصناف") : view === "recommended" ? "الأصناف المميزة" : view === "discount" ? "الأصناف اللي عليها خصم" : "الأصناف المخفية أو الخلصانة"}</span>
              <Input icon={<Search />} wrapClassName="w-full sm:w-56" placeholder="ابحث باسم الصنف" value={q} onChange={(e) => setQ(e.target.value)} />
              {showCost && isAdmin && view === "menu" ? <Button size="sm" variant="outline" icon={<Settings2 />} onClick={() => setCostSet(true)}>إعدادات التكلفة</Button> : null}
              {manage && area.add && view === "menu" ? <Button size="sm" icon={<Plus />} disabled={!cats.length} onClick={() => setItem("new")}>إضافة صنف</Button> : null}
            </div>
            {/* الجوال (Saqr 2026-12-07): كارت لكل صنف، كل خاناته واضحة والتعديل بلمسة */}
            <div className="grid gap-2 md:hidden">
              {rows.map((i, ri) => {
                const c = showCost ? costOf(i).total : null;
                const pct = c != null && i.price > 0 ? Math.round((c / i.price) * 100) : null;
                return (
                  <div key={i.id} className="rounded-2xl border border-line bg-surface p-2.5" onClick={() => setDetail(i.id)}>
                    <div className="flex gap-2.5">
                      {i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" className="size-16 shrink-0 rounded-xl object-cover" /> : <span className="size-16 shrink-0 rounded-xl bg-surface-3" />}
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-semibold leading-tight">{i.name.ar}<DiscountBadge item={i} /><FameBadge fame={fame.get(i.id)} /></div>
                        <div className="num mt-0.5 text-[12px] text-muted">{i.sku ? `كود ${i.sku}` : "بدون كود"}</div>
                        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
                          <span className="num font-semibold">{egp(i.price)}</span>
                          {i.discount ? <span className="num text-success">بعد الخصم {egp(i.price - i.discount)} ({pctOf(i)}%)</span> : null}
                          {showCost ? (c == null ? <span className="text-faint">تكلفة —</span> : <span className={cn("num", pct != null && pct > warnPct ? "text-danger" : "text-muted")}>تكلفة {costText(c)}{pct != null ? ` · ${pct}%` : ""}</span>) : null}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">{channels.filter((ch) => soldOn(i, ch)).map((ch) => <Badge key={ch.id} size="sm">{ch.name}</Badge>)}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/60 pt-2" onClick={(e) => e.stopPropagation()}>
                      <span className="flex items-center gap-1.5 text-[12.5px] text-muted">ظاهر <Toggle on={i.active} disabled={!manage} label="ظاهر" onChange={(v) => flip(i, { active: v })} /></span>
                      <span className="flex items-center gap-1.5 text-[12.5px] text-muted">مميز <Toggle on={!!i.recommended} disabled={!manage} label="مميز" onChange={(v) => flip(i, { recommended: v })} /></span>
                      {canOrder ? (
                        <span className="ms-auto flex gap-1">
                          <IconButton size="sm" label="لفوق" disabled={ri === 0} onClick={() => void moveItem(i, -1)}>↑</IconButton>
                          <IconButton size="sm" label="لتحت" disabled={ri === rows.length - 1} onClick={() => void moveItem(i, 1)}>↓</IconButton>
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {!rows.length ? <EmptyState compact icon={<BookOpen />} title="مافيش أصناف هنا" /> : null}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[760px] text-[13.5px]">
                <thead>
                  <tr className="border-b border-line text-start text-[12.5px] text-muted">
                    {canOrder ? <th className="p-2 text-start font-semibold">الترتيب</th> : null}
                    <th className="p-2 text-start font-semibold">الكود</th>
                    <th className="p-2 text-start font-semibold">الصورة</th>
                    <th className="p-2 text-start font-semibold">الاسم</th>
                    <th className="p-2 text-start font-semibold">السعر</th>
                    <th className="p-2 text-start font-semibold">الخصم</th>
                    <th className="p-2 text-start font-semibold">الوصف</th>
                    <th className="p-2 text-start font-semibold">ظاهر</th>
                    <th className="p-2 text-start font-semibold">مميز</th>
                    <th className="p-2 text-start font-semibold">القنوات</th>
                    {showCost ? <CostHead admin={isAdmin} warn={warnPct} /> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i, ri) => {
                    return (
                      <tr key={i.id} className="cursor-pointer border-b border-line/60 hover:bg-surface-2" onClick={() => setDetail(i.id)}>
                        {canOrder ? (
                          <td className="p-2" onClick={(e) => e.stopPropagation()}>
                            <div className="flex gap-1">
                              <IconButton size="sm" label="لفوق" disabled={ri === 0} onClick={() => void moveItem(i, -1)}>↑</IconButton>
                              <IconButton size="sm" label="لتحت" disabled={ri === rows.length - 1} onClick={() => void moveItem(i, 1)}>↓</IconButton>
                            </div>
                          </td>
                        ) : null}
                        <td className="num p-2 font-semibold text-muted">{i.sku || "—"}</td>
                        <td className="p-2">{i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" className="size-12 rounded-lg object-cover" /> : <span className="block size-12 rounded-lg bg-surface-3" />}</td>
                        <td className="p-2 font-semibold">{i.name.ar}<DiscountBadge item={i} /><FameBadge fame={fame.get(i.id)} />{i.name.en && i.name.en !== i.name.ar ? <span className="block text-[12px] font-medium text-muted" dir="ltr">{i.name.en}</span> : null}</td>
                        <td className="num p-2 font-semibold">{egp(i.price)}{i.discount ? <span className="block text-[12px] text-success">{egp(i.price - i.discount)}</span> : null}</td>
                        <td className="num p-2">{pctOf(i) ? `${pctOf(i)}%` : "0"}</td>
                        <td className="max-w-[220px] p-2 text-muted"><span className="line-clamp-2">{i.description.ar || i.description.en || "—"}</span></td>
                        <td className="p-2" onClick={(e) => e.stopPropagation()}><Toggle on={i.active} disabled={!manage} label="ظاهر" onChange={(v) => flip(i, { active: v })} /></td>
                        <td className="p-2" onClick={(e) => e.stopPropagation()}><Toggle on={!!i.recommended} disabled={!manage} label="مميز" onChange={(v) => flip(i, { recommended: v })} /></td>
                        <td className="p-2"><div className="flex flex-wrap gap-1">{channels.filter((c) => soldOn(i, c)).map((c) => <Badge key={c.id} size="sm">{c.name}</Badge>)}</div></td>
                        {showCost ? <td className="num p-2">{(() => { const c = costOf(i).total; if (c == null) return <span className="text-faint">—</span>; const pct = i.price > 0 ? Math.round((c / i.price) * 100) : null; return <span className="font-semibold">{costText(c)}{pct != null ? <span className={cn("block text-[11.5px]", pct > warnPct ? "text-danger" : "text-muted")}>{pct}% من السعر</span> : null}</span>; })()}</td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length ? <EmptyState compact icon={<BookOpen />} title="مافيش أصناف هنا" /> : null}
            </div>
          </Card>
        </div>
      )}
      {costSet ? <CostSettings warn={warnPct} onClose={() => setCostSet(false)} /> : null}
      {cat ? <CategoryDialog key={cat === "new" ? "new" : cat.id} cat={cat === "new" ? null : cat} cats={cats} sort={cats.length + 1} count={cat === "new" ? 0 : items.filter((i) => i.categoryId === cat.id).length} onClose={() => setCat(null)} /> : null}
      {item ? <ItemDialog key={item === "new" ? "new" : item.id} item={item === "new" ? null : item} cats={cats} items={items} defaultCat={current?.id ?? ""} sort={items.length + 1} onClose={() => setItem(null)} onSaved={(id) => setDetail(id)} /> : null}
      {open ? <ItemDetail item={open} cats={cats} groups={groups} mods={mods} manage={manage} canDelete={area.delete} onEdit={() => setItem(open)} onClose={() => setDetail(null)} /> : null}
    </div>
    </MenuBranchCtx.Provider>
  );
}

/** علامة % بلون بارز على الصنف اللي عليه خصم (Mohammed 2026-11-24) */
export function DiscountBadge({ item }: { item: Pick<MenuItem, "price" | "discount"> }) {
  const p = pctOf(item);
  return p ? <span className="num ms-1.5 inline-flex items-center rounded-full bg-danger px-1.5 py-0.5 align-middle text-[11px] font-bold leading-none text-white" dir="ltr">{p}%</span> : null;
}

export function FameBadge({ fame }: { fame?: Fame }) {
  if (!fame) return null;
  return <Badge size="sm" tone={fame === "top" ? "brass" : "info"} className="ms-1.5 align-middle" icon={fame === "top" ? <Flame /> : <TrendingUp />}>{FAME_LABEL[fame]}</Badge>;
}

function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="inline-flex rounded-full disabled:opacity-60">
      <SwitchTrack on={on} small />
    </button>
  );
}

/** تفاصيل الصنف: بياناته ومجموعات الخيارات بأسعارها للعرض بس (التعريف من «مجموعة خيارات»، Saqr 2026-12-04 23:05)، ومنه يتخفى خيار عن الصنف ده */
/** التكلفة جنب السعر في كرت الصنف (Saqr 2026-12-06 09:47) */
function CostInfo({ item, groups, mods }: { item: MenuItem; groups: ModifierGroup[]; mods: Modifier[] }) {
  const c = useItemCost(groups, mods)(item).total;
  return <Info label="التكلفة">{c == null ? "—" : `${costText(c)} ج${item.price > 0 ? ` · ${Math.round((c / item.price) * 100)}%` : ""}`}</Info>;
}

/** إعدادات تكلفة المنيو للأدمن (Saqr 2026-12-06) */
function CostSettings({ warn, onClose }: { warn: number; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const row = useLive("mfgSettings").data[0];
  const [v, setV] = useState(String(warn));
  const n = Number(v);
  const ok = Number.isFinite(n) && n > 0 && n <= 100;
  const save = async () => {
    if (!row || !ok) return;
    await db.update("mfgSettings", row.id, { lists: { ...listsOf(row), menuCostWarnPct: n } });
    toast({ tone: "success", title: "اتحفظت إعدادات التكلفة" });
    onClose();
  };
  return (
    <Dialog open onClose={onClose} size="sm" title="إعدادات التكلفة" description="بتظهر للأدمن بس."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button disabled={!ok} onClick={() => void save()}>حفظ</Button></div>}>
      <Input label="نسبة التكلفة من السعر اللي فوقها تتلون بالأحمر (%)" inputMode="decimal" dir="ltr" className="num" value={v} onChange={(e) => setV(e.target.value)} hint="مثلاً 35: أي صنف تكلفته أكتر من 35% من سعره بيظهر بالأحمر" />
    </Dialog>
  );
}

/** شرح مبسط لحساب التكلفة، للأدمن بالضغط أو الوقوف على عمود التكلفة */
const COST_HELP = "التكلفة = مكونات الصنف (من أصناف البيع) + لكل مجموعة خيارات إجبارية متوسط تكلفة خياراتها. مثال: خيارات تكلفتها 10 و14 و18 ← يتضاف 14. الخيار المخفي عن الصنف ما بيدخلش، والإضافات الاختيارية بتتحسب لما الزبون يختارها. النسبة = التكلفة ÷ السعر.";
function CostHead({ admin, warn }: { admin: boolean; warn: number }) {
  const help = `${COST_HELP} النسبة بتتلون بالأحمر لما تعدي ${warn}% (من إعدادات التكلفة).`;
  const [open, setOpen] = useState(false);
  if (!admin) return <th className="p-2 text-start font-semibold">التكلفة</th>;
  return (
    <th className="relative p-2 text-start font-semibold">
      <button type="button" title={help} onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 underline decoration-dotted underline-offset-4">التكلفة <span aria-hidden className="grid size-4 place-items-center rounded-full border border-line-strong text-[10px]">؟</span></button>
      {open ? <div className="absolute end-0 top-full z-20 mt-1 w-72 rounded-xl border border-line bg-surface p-3 text-[12.5px] font-normal leading-relaxed text-ink shadow-sf-lg" onClick={() => setOpen(false)}>{help}</div> : null}
    </th>
  );
}

function ItemDetail({ item, cats, groups, mods, manage, canDelete, onEdit, onClose }: { item: MenuItem; cats: MenuCategory[]; groups: ModifierGroup[]; mods: Modifier[]; manage: boolean; canDelete: boolean; onEdit: () => void; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const channels = channelsOf(useLive("settings").data[0]);
  const gs = groupsOf(item, groups);
  const mfgRow = useLive("mfgSettings").data[0];
  const mfgLists = listsOf(mfgRow);
  const offGroups = mfgLists.offGroups ?? [];
  // الخيارات اللي مش لازمة للصنف ده متخفية عنه بس (Saqr 2026-12-04 23:05)
  const offMods = new Set(mfgLists.itemOffMods?.[item.id] ?? []);
  const canDeleteSold = memberCan(useSession().staff, mfgLists, "menu.deleteSold");
  const flipMod = async (m: Modifier) => {
    if (!mfgRow) return;
    const next = new Set(offMods);
    if (next.has(m.id)) next.delete(m.id);
    else next.add(m.id);
    const all = { ...(mfgLists.itemOffMods ?? {}) };
    if (next.size) all[item.id] = [...next];
    else delete all[item.id];
    await db.update("mfgSettings", mfgRow.id, { lists: { ...mfgLists, itemOffMods: all } });
  };
  const [group, setGroup] = useState<ModifierGroup | "new" | null>(null);
  const [drop, setDrop] = useState<ModifierGroup | null>(null);
  const [dropItem, setDropItem] = useState(false);
  const [busy, setBusy] = useState(false);
  const removeGroup = async (g: ModifierGroup) => {
    setBusy(true);
    try {
      await db.update("menuItems", item.id, { modifierGroupIds: item.modifierGroupIds.filter((x) => x !== g.id) });
      // the group goes with it only when no other item uses it
      if (!(await db.list("menuItems")).some((i) => i.id !== item.id && i.modifierGroupIds.includes(g.id))) await db.remove("modifierGroups", g.id);
      toast({ tone: "success", title: "اتحذفت المجموعة" });
      setDrop(null);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: err(e) });
    } finally {
      setBusy(false);
    }
  };
  // ترتيب ظهور المجموعات في الصنف ده (Saqr 2026-12-05 21:33): نفس الترتيب في الكاشير والكول سنتر والكشك
  const move = async (g: ModifierGroup, d: -1 | 1) => {
    const ids = [...item.modifierGroupIds];
    const i = ids.indexOf(g.id);
    const j = gs[gs.findIndex((x) => x.id === g.id) + d];
    const k = j ? ids.indexOf(j.id) : -1;
    if (i < 0 || k < 0) return;
    [ids[i], ids[k]] = [ids[k], ids[i]];
    await db.update("menuItems", item.id, { modifierGroupIds: ids });
  };
  const removeItem = async () => {
    setBusy(true);
    try {
      if ((await db.list("orderItems", { where: { itemId: item.id }, limit: 1 })).length) {
        // sold before: its orders point at it, so the row stays. With «حذف صنف اتباع منه» it leaves every screen (Saqr 2026-12-05)
        await db.update("menuItems", item.id, { active: false });
        if (canDeleteSold && mfgRow) {
          await db.update("mfgSettings", mfgRow.id, { lists: { ...mfgLists, deletedItems: [...new Set([...(mfgLists.deletedItems ?? []), item.id])] } });
          toast({ tone: "success", title: "اتحذف الصنف من المنيو، والفواتير القديمة بتفضل باسمه" });
        } else toast({ tone: "success", title: "الصنف اتباع قبل كده، فاتخفى بدل ما يتحذف", description: "الحذف الكامل محتاج صلاحية «حذف صنف اتباع منه»" });
      } else {
        await db.remove("menuItems", item.id);
        // أصناف البيع في التصنيع هي نفس أصناف المنيو: the item leaves there too, with its components (Saqr 2026-11-25)
        for (const r of await db.list("recipes", { where: { ownerType: "menu_item", ownerId: item.id } })) await db.remove("recipes", r.id);
        toast({ tone: "success", title: "اتحذف الصنف من المنيو ومن أصناف البيع" });
      }
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: err(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={item.name.ar} description={item.name.en !== item.name.ar ? item.name.en : undefined}
      footer={<div className="flex w-full flex-wrap justify-between gap-2">
        <div>{manage && canDelete ? <Button variant="danger-soft" icon={<Trash2 />} onClick={() => setDropItem(true)}>حذف الصنف</Button> : null}</div>
        <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>إغلاق</Button>{manage ? <Button icon={<Pencil />} onClick={onEdit}>تعديل الصنف</Button> : null}</div>
      </div>}>
      <div className="grid gap-5">
        <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
          {item.imageUrl ? <img src={item.imageUrl} alt="" className="aspect-square w-full rounded-2xl object-cover" /> : <div className="aspect-square w-full rounded-2xl bg-surface-3" />}
          <div className="grid content-start gap-2 text-[14px]">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              <Info label="السعر">{egp(item.price)} ج</Info>
              {!moneyHidden() ? <CostInfo item={item} groups={groups} mods={mods} /> : null}
              <Info label="الخصم">{pctOf(item) ? `${pctOf(item)}% (${egp(item.price - (item.discount ?? 0))} ج)` : "—"}</Info>
              <Info label="وقت التحضير">{item.prepMinutes} دقيقة{item.calories ? ` · ${item.calories} سعر` : ""}</Info>
              <Info label="الفئة">{cats.find((c) => c.id === item.categoryId)?.name.ar ?? "—"}</Info>
            </div>
            {item.description.ar ? <p className="text-ink-2">{item.description.ar}</p> : null}
            {item.description.en ? <p className="text-muted" dir="ltr">{item.description.en}</p> : null}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12.5px] text-muted">القنوات:</span>
              {channels.filter((c) => soldOn(item, c)).map((c) => <Badge key={c.id} size="sm">{c.name}</Badge>)}
              {!item.active ? <Badge tone="danger" size="sm">مخفي</Badge> : null}
              {item.recommended ? <Badge tone="brass" size="sm"><Star className="size-3" /> مميز</Badge> : null}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[15px] font-semibold">مجموعات الخيارات <span className="num text-muted">({gs.length})</span></span>
          <span className="text-[12.5px] text-muted">التعريف والربط من خيارات إضافية ← مجموعة خيارات{manage ? "، ومن هنا تخفي الخيار اللي مش لازم للصنف ده" : ""}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {gs.map((g, gi) => {
            const opts = mods.filter((m) => m.groupId === g.id);
            return (
              <Card key={g.id} className="grid content-start gap-2 p-3">
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] text-muted">اسم المجموعة</p>
                    <p className="font-semibold">{g.name.ar}{g.name.en && g.name.en !== g.name.ar ? <span className="mx-1.5 text-[12px] text-muted" dir="ltr">{g.name.en}</span> : null}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge size="sm" tone={g.required ?? g.min > 0 ? "brass" : undefined}>{g.required ?? g.min > 0 ? "مطلوب" : "اختياري"}</Badge>
                      <Badge size="sm">{g.multi ?? g.max > 1 ? `أكتر من خيار (لحد ${g.max})` : "خيار واحد"}</Badge>
                      {offGroups.includes(g.id) ? <Badge size="sm" tone="danger">مخفية</Badge> : null}
                    </div>
                  </div>
                  {manage && gs.length > 1 ? (
                    <div className="flex">
                      <IconButton size="sm" label="لفوق" disabled={gi === 0} onClick={() => void move(g, -1)}>↑</IconButton>
                      <IconButton size="sm" label="لتحت" disabled={gi === gs.length - 1} onClick={() => void move(g, 1)}>↓</IconButton>
                    </div>
                  ) : null}
                </div>
                <table className="w-full text-[13px]">
                  <tbody>
                    {opts.map((m) => {
                      const hidden = offMods.has(m.id);
                      return (
                        <tr key={m.id} className={cn("border-t border-line/60", (!m.available || hidden) && "text-faint", !m.available && "line-through")}>
                          <td className="py-1.5">{m.name.ar}{m.name.en && m.name.en !== m.name.ar ? <span className="block text-[11.5px] text-muted" dir="ltr">{m.name.en}</span> : null}{hidden ? <span className="block text-[11.5px] text-danger">مخفي عن الصنف ده</span> : null}</td>
                          <td className="num py-1.5 text-end font-semibold">{m.price ? `+${egp(m.price)}` : "0"}</td>
                          {manage ? <td className="w-9 py-1.5 text-end"><IconButton size="sm" label={hidden ? "اظهر للصنف ده" : "اخفي عن الصنف ده"} onClick={() => void flipMod(m)}>{hidden ? <EyeOff /> : <Eye />}</IconButton></td> : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            );
          })}
        </div>
        {!gs.length ? <EmptyState compact icon={<BookOpen />} title="الصنف مالوش خيارات" body={manage ? "اربط مجموعة بالصنف من خيارات إضافية ← مجموعة خيارات." : undefined} /> : null}
      </div>
      {group ? <GroupDialog key={group === "new" ? "new" : group.id} item={item} group={group === "new" ? null : group} mods={mods} onClose={() => setGroup(null)} /> : null}
      <Confirm open={!!drop} onClose={() => setDrop(null)} onConfirm={() => drop && removeGroup(drop)} loading={busy} danger title="حذف المجموعة؟" confirmLabel="حذف"
        description={drop ? `هتتشال "${drop.name.ar}" وخياراتها من الصنف ده. الطلبات القديمة بتفضل زي ما هي.` : undefined} />
      <Confirm open={dropItem} onClose={() => setDropItem(false)} onConfirm={removeItem} loading={busy} danger title="حذف الصنف؟" confirmLabel="حذف"
        description="الصنف هيتحذف من المنيو ومن أصناف البيع في التصنيع، ومعاه مكوناته وتكلفته. لو الصنف اتباع قبل كده هيتخفى بس، علشان الطلبات القديمة." />
    </Dialog>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line px-3 py-2">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="num font-semibold">{children}</p>
    </div>
  );
}

function CategoryDialog({ cat, cats, sort, count, onClose }: { cat: MenuCategory | null; cats: MenuCategory[]; sort: number; count: number; onClose: () => void }) {
  const db = useDb();
  const menuBranch = useMenuBranch();
  const { toast } = useToast();
  const area = useArea();
  // بداية الكود وعدد الأصناف (Saqr 2026-11-28): a new category is offered the numbers right after the last category, editable
  const r0 = (cat && rangeOf(cat)) ?? (() => { const s = suggestRange(cats); return { from: s.from, to: s.from + s.count - 1 }; })();
  const [d, setD] = useState({ ar: cat?.name.ar ?? "", en: cat?.name.en ?? "", imageUrl: cat?.imageUrl ?? null, active: cat?.active ?? true, from: String(r0.from), count: String(r0.to - r0.from + 1) });
  const from = Math.round(Number(d.from) || 0);
  const size = Math.round(Number(d.count) || 0);
  const clash = from > 0 && size > 0 ? rangeClash(cats, cat?.id ?? null, from, size) : null;
  const badRange = from < 1 || size < 1 || !!clash;
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const row = { name: { ar: d.ar.trim(), en: d.en.trim() || d.ar.trim() }, imageUrl: d.imageUrl, active: d.active, code: from, codeCount: size };
      if (cat) await db.update("menuCategories", cat.id, row);
      else await db.insert("menuCategories", { ...row, sort, color: "#F8BB18", icon: "utensils", stationId: null, branchId: menuBranch });
      toast({ tone: "success", title: "اتحفظت الفئة" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: err(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!cat) return;
    setBusy(true);
    try {
      await db.remove("menuCategories", cat.id);
      toast({ tone: "success", title: "اتحذفت الفئة" });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: err(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="md" title={cat ? "تعديل الفئة" : "إضافة فئة"}
      footer={<div className="flex w-full justify-between gap-2">
        <div>{cat && area.delete ? <Button variant="danger-soft" icon={<Trash2 />} disabled={count > 0} title={count ? "انقل أصنافها أو احذفها الأول" : undefined} onClick={() => setDrop(true)}>حذف</Button> : null}</div>
        <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button loading={busy} disabled={!d.ar.trim() || badRange} onClick={save}>حفظ</Button></div>
      </div>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="الاسم بالعربي" value={d.ar} onChange={(e) => setD({ ...d, ar: e.target.value })} />
          <Input label="الاسم بالإنجليزي" dir="ltr" value={d.en} onChange={(e) => setD({ ...d, en: e.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="بداية الكود" hint="رقم تلقائي بعد آخر فئة، وتقدر تغيره" inputMode="numeric" dir="ltr" className="num" value={d.from} onChange={(e) => setD({ ...d, from: e.target.value.replace(/\D/g, "") })} />
          <Input label="عدد الأصناف" hint="كام كود محجوز للفئة دي" inputMode="numeric" dir="ltr" className="num" value={d.count} onChange={(e) => setD({ ...d, count: e.target.value.replace(/\D/g, "") })} />
        </div>
        <p className={cn("rounded-lg px-3 py-2 text-[13px]", badRange ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted")}>
          {clash ? `الأكواد دي داخلة في أكواد فئة «${clash.name.ar}». اختار بداية أو عدد تاني.` : badRange ? "اكتب بداية الكود وعدد الأصناف." : <>أكواد الفئة من <b className="num">{from}</b> لـ <b className="num">{from + size - 1}</b>. الصنف الجديد بياخد أول كود فاضي فيها.</>}
        </p>
        <ImageField value={d.imageUrl} onChange={(imageUrl) => setD({ ...d, imageUrl })} />
        <Switch checked={d.active} onChange={(active) => setD({ ...d, active })} label="ظاهرة" description="الفئة المخفية ما بتظهرش للكاشير" />
        {cat && count ? <p className="text-[12.5px] text-muted">فيها {count} صنف، فما ينفعش تتحذف قبل ما أصنافها تتنقل أو تتحذف.</p> : null}
      </div>
      <Confirm open={drop} onClose={() => setDrop(false)} onConfirm={remove} loading={busy} danger title="حذف الفئة؟" confirmLabel="حذف" />
    </Dialog>
  );
}
