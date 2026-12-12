/**
 * شاشة الكول سنتر: رقم التليفون الأول، بعدين الزبون بعناوينه وآخر طلباته (اطلب تاني)، العنوان بيحدد
 * المنطقة والرسوم والفرع (أو الفرع يدوي)، توصيل أو استلام، المنيو بأسعار قناة التوصيل، ملخص الطلب بالرسوم والإجمالي
 * والدفع المتوقع والملاحظات، و«ابعت للفرع» بيبعته لكاشير الفرع ومطبخه. من غير دفع ولا وردية ولا درج ولا فواتير.
 */
import { modText } from "@/lib/modCount";
import { useEffect, useMemo, useState } from "react";
import { Bike, Headset, Minus, Phone, Plus, RotateCcw, Send, ShoppingBag, Store, Trash2, UserRound } from "lucide-react";
import { useSession } from "@/auth/session";
import { channelsOf, onInBranch, soldOn, type SalesChannelDef, priced, channelPrice } from "@/data/channels";
import { useDb, useLive } from "@/data/hooks";
import type { Customer, DeliveryInfo, MenuItem, Modifier, Order, OrderItem } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";
import { workDayStart } from "@/lib/workDay";
import { Badge, Button, Card, EmptyState, IconButton, Segmented, Select, Textarea, useToast } from "@/ui";
import { CustomerDialog, type CustomerResult } from "@/modules/pos/components/CustomerDialog";
import { MenuPanel } from "@/modules/pos/components/MenuPanel";
import { ModifierSheet } from "@/modules/pos/components/ModifierSheet";
import { addLine, loadTicket, openTicket, sendToKitchen, setTicketMeta } from "@/modules/pos/ops";
import { useMenu, useSettings } from "@/modules/pos/usePos";
import { activePayMethods, onChannel } from "../finance/payMethods";
import { listsOf } from "../lib";
import { modsAtLevel } from "../menu/sideOptions";
import { missingGroups } from "@/modules/pos/requiredOptions";

const egp = (u: number) => formatMoney(u as Units, { lang: "ar" });
type Line = { key: number; item: MenuItem; modifiers: Modifier[]; qty: number; notes: string };
type Mode = "delivery" | "pickup";
let seq = 1;

const STATUS: Record<string, string> = { open: "مفتوح", sent: "في المطبخ", ready: "جاهز", served: "اتقدم", closed: "اتقفل", void: "اتلغى" };
const statusOf = (o: Order) => (o.status === "void" ? "اتلغى" : o.deliveryStatus === "delivered" ? "اتسلم" : o.deliveryStatus === "picked_up" ? "مع المندوب" : STATUS[o.status] ?? o.status);

export default function CallCenterPage() {
  const db = useDb();
  const { toast } = useToast();
  const { staff, branchId, branches, switchBranch } = useSession();
  const settings = useSettings();
  const menu = useMenu();
  const fin = useLive("finSettings").data[0];
  const mfg = useLive("mfgSettings").data[0] ?? null;
  const zones = useLive("deliveryZones").data;
  const tills = branches.filter((b) => !b.isCentral);

  const [mode, setMode] = useState<Mode>("delivery");
  const [cust, setCust] = useState<CustomerResult | null>(null);
  const [askCust, setAskCust] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [sheet, setSheet] = useState<MenuItem | null>(null);
  const [editKey, setEditKey] = useState<number | null>(null);
  const editLine = editKey === null ? null : lines.find((l) => l.key === editKey) ?? null;
  const [notes, setNotes] = useState("");
  const [payId, setPayId] = useState("");
  const [chId, setChId] = useState("");
  const [busy, setBusy] = useState(false);

  // قناة التوصيل (أو التيك أواي للاستلام) في الفرع ده
  const chans = useMemo(() => channelsOf(settings).filter((c) => onInBranch(c, branchId) && (mode === "delivery" ? c.kind === "delivery" : c.kind === "takeaway")), [settings, branchId, mode]);
  const channel: SalesChannelDef | null = chans.find((c) => c.id === chId) ?? chans.find((c) => c.visible) ?? chans[0] ?? null;
  const lv = channel?.level ?? 1;
  const items = useMemo(() => menu.items.filter((i) => soldOn(i, channel) && !(branchId && (i.offBranches ?? []).includes(branchId))).map((i) => (!priced(channel) ? i : { ...i, price: channelPrice(i, channel), discount: 0 as Units })), [menu.items, channel, branchId, lv]);
  const mods = useMemo(() => modsAtLevel(listsOf(mfg), branchId, menu.mods, lv), [mfg, branchId, menu.mods, lv]);
  const pays = useMemo(() => activePayMethods(fin?.data, "sales").filter((m) => onChannel(m, channel?.id)), [fin, channel?.id]);
  const pay = pays.find((m) => m.id === payId) ?? pays[0] ?? null;

  const lineTotal = (l: Line) => (l.item.price - (l.item.discount ?? 0) + l.modifiers.reduce((s, m) => s + (m.price || 0), 0)) * l.qty;
  const sub = lines.reduce((s, l) => s + lineTotal(l), 0);
  const fee = mode === "delivery" ? cust?.deliveryFee ?? 0 : 0;
  const zone = cust?.delivery?.zoneId ? zones.find((z) => z.id === cust.delivery?.zoneId) ?? null : null;

  const counts = useMemo(() => new Map(lines.map((l) => [l.item.id, 0])), [lines]);
  const add = (item: MenuItem, modifiers: Modifier[], qty = 1, n = "") => setLines((ls) => [...ls, { key: seq++, item, modifiers, qty, notes: n }]);
  const pick = (item: MenuItem, { forceSheet }: { forceSheet: boolean }) => {
    if (!item.available) return toast({ tone: "warn", title: "الصنف ده خلصان النهارده" });
    const defaults = mods.filter((m) => item.modifierGroupIds.includes(m.groupId) && m.isDefault && m.available);
    if (forceSheet || missingGroups(item, defaults, menu.groups, mods.filter((m) => m.available)).length) return setSheet(item);
    add(item, defaults);
  };

  /** the customer picked: the address's area sets the branch */
  const onCustomer = (r: CustomerResult) => {
    setCust(r);
    setAskCust(false);
    const z = r.delivery?.zoneId ? zones.find((x) => x.id === r.delivery?.zoneId) : null;
    if (mode === "delivery" && z?.branchId && z.branchId !== branchId && tills.some((b) => b.id === z.branchId)) {
      switchBranch(z.branchId);
      toast({ tone: "success", title: `الفرع: ${tills.find((b) => b.id === z.branchId)?.name.ar ?? ""}`, description: "اتحدد من منطقة العنوان" });
    }
  };

  const reset = () => {
    setLines([]);
    setCust(null);
    setNotes("");
    setPayId("");
    setAskCust(true);
  };

  const reorder = async (o: Order) => {
    const rows = await db.list("orderItems", { where: { orderId: o.id } });
    let missed = 0;
    for (const r of rows.filter((x) => x.status !== "void")) {
      const it = items.find((i) => i.id === r.itemId);
      if (!it) { missed++; continue; }
      const ms = r.modifiers.map((m) => mods.find((x) => x.id === m.modifierId)).filter(Boolean) as Modifier[];
      add(it, ms, r.qty, r.notes);
    }
    toast({ tone: missed ? "warn" : "success", title: "الطلب اتضاف", description: missed ? `${missed} صنف مش متاح دلوقتي` : undefined });
  };

  /** lines still missing required options (Saqr 2026-12-10): yellow, and the order can't be sent until they're filled */
  const incomplete = useMemo(() => new Set(lines.filter((l) => missingGroups(l.item, l.modifiers, menu.groups, mods.filter((m) => m.available)).length).map((l) => l.key)), [lines, menu.groups, mods]);
  const editOf = (l: Line) => ({ id: String(l.key), modifiers: l.modifiers.map((m) => ({ groupId: m.groupId, modifierId: m.id })), qty: l.qty, notes: l.notes, seat: null, course: 1 }) as unknown as OrderItem;
  const send = async () => {
    if (!lines.length) return toast({ tone: "warn", title: "ضيف أصناف الأول" });
    const bad = lines.find((l) => incomplete.has(l.key));
    if (bad) { toast({ tone: "warn", title: "فيه صنف خياراته الإجبارية ناقصة", description: "اختار الخيارات الأول" }); setEditKey(bad.key); return setSheet(bad.item); }
    if (!cust?.customer) return setAskCust(true);
    if (mode === "delivery" && !cust.delivery?.address) return setAskCust(true);
    setBusy(true);
    try {
      const { check, order } = await openTicket(db, {
        mode: mode === "delivery" ? "delivery" : "takeaway", pickup: mode === "pickup", tableIds: [], guests: 1, customerId: cust.customer.id,
        deliveryFee: fee, delivery: mode === "delivery" ? cust.delivery : null, pickupAt: mode === "pickup" ? cust.pickupAt : null, source: "phone", channelId: channel?.id ?? null, driverId: null,
      });
      for (const l of lines) await addLine(db, { orderId: order.id, checkId: check.id, items: [], tableId: null }, { item: l.item, modifiers: l.modifiers, qty: l.qty, notes: l.notes, seat: null, course: 1, separate: true }, menu.cats, menu.items);
      const t = await loadTicket(db, check.id);
      if (t) {
        const note = [`كول سنتر (${staff?.name ?? ""})`, pay ? `الدفع المتوقع: ${pay.name}` : "", notes.trim()].filter(Boolean).join(" · ");
        await setTicketMeta(db, t, { note });
        await sendToKitchen(db, t, undefined, { background: true });
      }
      toast({ tone: "success", title: `طلب ${order.number} اتبعت للفرع`, description: tills.find((b) => b.id === check.branchId)?.name.ar });
      reset();
    } catch (e) {
      toast({ tone: "error", title: "تعذر إرسال الطلب", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  if (!staff) return null;
  return (
    <div className="grid gap-3 p-3 xl:h-[calc(100dvh-7rem)] xl:grid-cols-[290px_1fr_330px] xl:overflow-hidden">
      {/* الزبون */}
      <div className="grid content-start gap-3 xl:overflow-y-auto">
        <Card className="grid gap-3 p-3">
          <div className="flex items-center gap-2 text-[17px] font-bold"><Headset className="size-5 text-primary" /> الكول سنتر</div>
          <Segmented label="نوع الطلب" block value={mode} onChange={(v) => (setMode(v), setChId(""))} options={[{ value: "delivery", label: "توصيل", icon: <Bike /> }, { value: "pickup", label: "استلام من الفرع", icon: <Store /> }]} />
          {tills.length > 1 ? <Select label="الفرع" value={branchId ?? ""} onChange={(e) => e.target.value && switchBranch(e.target.value)} options={tills.map((b) => ({ value: b.id, label: b.name.ar || b.name.en }))} /> : null}
          {chans.length > 1 ? <Select label="قناة البيع" value={channel?.id ?? ""} onChange={(e) => setChId(e.target.value)} options={chans.map((c) => ({ value: c.id, label: c.name }))} /> : null}
        </Card>
        <CustomerCard cust={cust} mode={mode} zoneEta={zone ? `${zone.etaMin}–${zone.etaMax} دقيقة` : null} onChange={() => setAskCust(true)} onReorder={(o) => void reorder(o)} />
        <MyToday />
      </div>

      {/* المنيو */}
      <div className="h-[70vh] overflow-hidden rounded-2xl border border-line bg-surface xl:h-auto xl:min-h-0">
        <MenuPanel cats={menu.cats} items={items} counts={counts} onPick={pick} />
      </div>

      {/* ملخص الطلب */}
      <Card className="flex flex-col gap-3 p-3 xl:overflow-hidden">
        <div className="flex items-center justify-between"><span className="flex items-center gap-2 text-[16px] font-bold"><ShoppingBag className="size-5" /> الطلب</span>{lines.length ? <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={reset}>طلب جديد</Button> : null}</div>
        <div className="grid flex-1 content-start gap-2 overflow-y-auto">
          {lines.length ? lines.map((l) => (
            <div key={l.key} className={`grid gap-1 rounded-xl border p-2 text-[14px] ${incomplete.has(l.key) ? "border-warn bg-warn-soft" : "border-line"}`}>
              <button type="button" className="flex items-start justify-between gap-2 text-start" onClick={() => { if (l.item.modifierGroupIds.length) { setEditKey(l.key); setSheet(l.item); } }}><b>{l.item.name.ar || l.item.name.en}</b><span className="num">{egp(lineTotal(l))}</span></button>
              {incomplete.has(l.key) ? <Badge tone="warn">اختار الخيارات الإجبارية</Badge> : null}
              {l.modifiers.length ? <div className="text-[12.5px] text-muted">{modText(l.modifiers, l.qty, (m) => m.name.ar || m.name.en).join(" · ")}</div> : null}
              {l.notes ? <div className="text-[12.5px] text-warn">{l.notes}</div> : null}
              <div className="flex items-center gap-1">
                <IconButton label="أقل" size="sm" onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}><Minus /></IconButton>
                <span className="num w-6 text-center font-bold">{l.qty}</span>
                <IconButton label="أكتر" size="sm" onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: x.qty + 1 } : x)))}><Plus /></IconButton>
                <span className="flex-1" />
                <IconButton label="شيل الصنف" size="sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 /></IconButton>
              </div>
            </div>
          )) : <EmptyState compact icon={<ShoppingBag />} title="لسه مفيش أصناف" body="اختار من المنيو، أو «اطلب تاني» من آخر طلبات الزبون." />}
        </div>
        <dl className="grid gap-1 border-t border-line pt-2 text-[14px]">
          <div className="flex justify-between"><dt className="text-muted">الأصناف</dt><dd className="num">{egp(sub)}</dd></div>
          {mode === "delivery" ? <div className="flex justify-between"><dt className="text-muted">رسوم التوصيل</dt><dd className="num">{egp(fee)}</dd></div> : null}
          <div className="flex justify-between text-[17px] font-bold"><dt>الإجمالي</dt><dd className="num">{egp(sub + fee)}</dd></div>
          <p className="text-[11.5px] text-muted">الإجمالي النهائي (بالضريبة والخدمة لو عليها) بيتحسب في كاشير الفرع.</p>
          {zone && mode === "delivery" ? <div className="flex justify-between"><dt className="text-muted">الوقت المتوقع</dt><dd className="num">{zone.etaMin}–{zone.etaMax} دقيقة</dd></div> : null}
          {mode === "pickup" && cust?.pickupAt ? <div className="flex justify-between"><dt className="text-muted">الاستلام</dt><dd className="num">{new Intl.DateTimeFormat("ar-EG", { hour: "numeric", minute: "2-digit" }).format(new Date(cust.pickupAt))}</dd></div> : null}
        </dl>
        {pays.length ? <Select label="الدفع المتوقع" value={pay?.id ?? ""} onChange={(e) => setPayId(e.target.value)} options={pays.map((m) => ({ value: m.id, label: m.name }))} /> : null}
        <Textarea label="ملاحظات الطلب" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="مثلاً: الدور التالت، كلّمه قبل ما توصل" />
        <Button size="lg" block icon={<Send />} loading={busy} disabled={!lines.length} onClick={() => void send()}>ابعت للفرع</Button>
      </Card>

      <CustomerDialog open={askCust} onClose={() => setAskCust(false)} kind={mode} channelName={channel?.name ?? null}
        initial={{ customerId: cust?.customer?.id ?? null, delivery: cust?.delivery ?? null, deliveryFee: cust?.deliveryFee ?? 0, pickupAt: cust?.pickupAt ?? null }} onDone={onCustomer} />
      <ModifierSheet item={sheet} groups={menu.groups} mods={mods} guests={1} seat={null} course={1} edit={editLine ? editOf(editLine) : null} onClose={() => { setSheet(null); setEditKey(null); }}
        onAdd={(c) => {
          if (sheet && editLine) setLines((ls) => ls.map((x) => (x.key === editLine.key ? { ...x, modifiers: c.modifiers, qty: c.qty, notes: c.notes } : x)));
          else if (sheet) add(sheet, c.modifiers, c.qty, c.notes);
          setSheet(null); setEditKey(null);
        }} />
    </div>
  );
}

function CustomerCard({ cust, mode, zoneEta, onChange, onReorder }: { cust: CustomerResult | null; mode: Mode; zoneEta: string | null; onChange: () => void; onReorder: (o: Order) => void }) {
  const c: Customer | null = cust?.customer ?? null;
  const last = useLive("orders", { where: { customerId: c?.id ?? "-" }, orderBy: [{ field: "openedAt", dir: "desc" }], limit: 5 }, { enabled: !!c }).data;
  const checks = useLive("checks", { where: { id: last.length ? last.map((o) => o.checkId ?? "-") : ["-"] } }, { enabled: last.length > 0 }).data;
  const total = new Map(checks.map((x) => [x.id, x.total]));
  if (!c)
    return (
      <Card className="grid gap-2 p-4 text-center">
        <Phone className="mx-auto size-8 text-primary" />
        <p className="text-[14px] text-muted">ابدأ برقم تليفون الزبون</p>
        <Button block icon={<Phone />} onClick={onChange}>رقم التليفون</Button>
      </Card>
    );
  const a: DeliveryInfo | null = cust?.delivery ?? null;
  return (
    <Card className="grid gap-2 p-3 text-[14px]">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-bold"><UserRound className="size-4" /> {c.name || "زبون"}</span>
        <Button size="sm" variant="ghost" onClick={onChange}>تغيير</Button>
      </div>
      <div className="num text-muted" dir="ltr">{c.phone}</div>
      {mode === "delivery" && a ? (
        <div className="rounded-xl bg-surface-2 p-2">
          <div>{a.address}</div>
          <div className="text-[12.5px] text-muted">{[a.area, a.notes].filter(Boolean).join(" · ")}</div>
          <div className="mt-1 flex flex-wrap gap-1 text-[12.5px]"><Badge>رسوم {egp(cust?.deliveryFee ?? 0)}</Badge>{zoneEta ? <Badge>{zoneEta}</Badge> : null}</div>
        </div>
      ) : null}
      {last.length ? (
        <div className="grid gap-1.5">
          <div className="text-[13px] font-semibold text-muted">آخر الطلبات</div>
          {last.map((o) => (
            <div key={o.id} className="flex items-center gap-2 rounded-xl border border-line px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="num text-[13px]">#{o.number} · {new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "short" }).format(new Date(o.openedAt))}</div>
                <div className="num text-[12.5px] text-muted">{o.checkId && total.has(o.checkId) ? egp(total.get(o.checkId) ?? 0) : ""}</div>
              </div>
              <Button size="sm" variant="outline" icon={<RotateCcw />} onClick={() => onReorder(o)}>اطلب تاني</Button>
            </div>
          ))}
        </div>
      ) : <p className="text-[12.5px] text-muted">مفيش طلبات قبل كده.</p>}
    </Card>
  );
}

/** طلباتي النهارده: طلبات الموظف ده من الكول سنتر وحالة كل طلب */
function MyToday() {
  const { staff, branches } = useSession();
  // يوم الشغل: من آخر إقفال يوم
  const since = workDayStart();
  const orders = useLive("orders", { where: { openedBy: staff?.id ?? "-", source: "phone" }, gte: { openedAt: since }, orderBy: [{ field: "openedAt", dir: "desc" }] }, { enabled: !!staff }).data;
  const customers = useLive("customers", { where: { id: orders.length ? orders.map((o) => o.customerId ?? "-") : ["-"] } }, { enabled: orders.length > 0 }).data;
  const name = new Map(customers.map((c) => [c.id, c.name || c.phone]));
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <Card className="grid gap-2 p-3">
      <div className="text-[14px] font-bold">طلباتي النهارده <span className="num text-muted">({orders.length})</span></div>
      {orders.length ? orders.map((o) => (
        <div key={o.id} className="flex items-center gap-2 text-[13.5px]">
          <span className="num font-bold">#{o.number}</span>
          <span className="min-w-0 flex-1 truncate">{(o.customerId && name.get(o.customerId)) || ""} <span className="text-muted">· {branches.find((b) => b.id === o.branchId)?.name.ar ?? ""}</span></span>
          <Badge tone={o.status === "void" ? "danger" : o.deliveryStatus === "delivered" || o.status === "closed" ? "ok" : o.status === "ready" || o.deliveryStatus === "picked_up" ? "info" : "warn"}>{statusOf(o)}</Badge>
        </div>
      )) : <p className="text-[12.5px] text-muted">لسه مفيش طلبات النهارده.</p>}
    </Card>
  );
}
