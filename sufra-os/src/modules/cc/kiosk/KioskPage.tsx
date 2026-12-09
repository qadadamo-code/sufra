/**
 * الكشك /kiosk (Saqr 2026-12-03): a touch screen in the restaurant where the customer orders by himself.
 * صالة أو تيك أواي → المنيو بالصور والاختيارات → المراجعة (ورقم الموبايل اختياري) → رقم الطلب.
 * The order is a normal cashier order on the kiosk's sales channel: with «الدفع عند الكاشير» it waits open at the
 * cashier, which collects and (with «بعد الدفع») sends it to the kitchen; with «على طول» the kitchen gets it at once.
 * The device stays on this screen (kiosk mode) until the exit code is typed (long press on the logo).
 */
import { DeviceGate } from "../devices/DeviceGate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, Utensils, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { channelFor, channelsOf, levelPrice, soldOn } from "@/data/channels";
import type { MenuItem, Modifier, OrderItem, OrderMode } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";
import { cn } from "@/lib/cn";
import { Button, Dialog, EmptyState, Input, PinPad } from "@/ui";
import { addLine, loadTicket, openTicket, sendToKitchen } from "@/modules/pos/ops";
import { useMenu } from "@/modules/pos/usePos";
import { ModifierSheet, type ModifierChoice } from "@/modules/pos/components/ModifierSheet";
import { listsOf } from "../lib";
import { modsAtLevel } from "../menu/sideOptions";
import { printOf } from "../print/setup";
import { queuePrint, viaStation } from "../print/station";
import { kioskMode, kioskOf, payChoices, setKioskMode } from "./setup";

const money = (u: number) => formatMoney(u as Units, { lang: "ar" });
type Line = { key: string; item: MenuItem; mods: Modifier[]; qty: number; notes: string; unit: number };
type Step = "welcome" | "menu" | "review" | "done";

/** جهاز الكشك بيتسجل زي الكاشير (Saqr 2026-12-04 19:31): إجباري، ويستنى موافقة الإدارة */
export default function KioskPage() {
  return <DeviceGate where="kiosk"><KioskScreen /></DeviceGate>;
}

function KioskScreen() {
  const { branchId, restaurant, staff } = useSession();
  const db = useDb();
  const nav = useNavigate();
  const mfg = useLive("mfgSettings").data[0];
  const settings = useLive("settings").data[0];
  const lists = listsOf(mfg);
  const k = kioskOf(lists, branchId);
  const menu = useMenu();
  const [step, setStep] = useState<Step>("welcome");
  const [mode, setMode] = useState<OrderMode>("takeaway");
  const [cart, setCart] = useState<Line[]>([]);
  const [cat, setCat] = useState<string | null>(null);
  const [sheet, setSheet] = useState<MenuItem | null>(null);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ number: number | string; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exit, setExit] = useState(false);

  const channel = useMemo(() => {
    const id = mode === "dine_in" ? k.dineChannelId : k.takeawayChannelId;
    return channelsOf(settings).find((c) => c.id === id) ?? channelFor(settings, { mode, channelId: null });
  }, [settings, mode, k.dineChannelId, k.takeawayChannelId]);
  const cats = useMemo(() => menu.cats.filter((c) => !k.catIds.length || k.catIds.includes(c.id)), [menu.cats, k.catIds]);
  const items = useMemo(() => {
    const lv = channel?.level ?? 1;
    const shown = new Set(cats.map((c) => c.id));
    return menu.items
      .filter((i) => shown.has(i.categoryId) && soldOn(i, channel) && !(branchId && (i.offBranches ?? []).includes(branchId)))
      .map((i) => (lv === 1 ? i : { ...i, price: levelPrice(i, lv), discount: 0 as Units }));
  }, [menu.items, cats, channel, branchId]);
  const mods = useMemo(() => modsAtLevel(lists, branchId, menu.mods, channel?.level ?? 1), [lists, branchId, menu.mods, channel?.level]);
  const curCat = cat && cats.some((c) => c.id === cat) ? cat : cats[0]?.id ?? null;
  const shownItems = items.filter((i) => i.categoryId === curCat);
  const total = cart.reduce((a, l) => a + l.unit * l.qty, 0);
  const count = cart.reduce((a, l) => a + l.qty, 0);

  // kiosk mode: this device stays here; the browser's back button does nothing
  useEffect(() => {
    if (!kioskMode()) return;
    const stay = () => history.pushState(null, "", location.href);
    stay();
    window.addEventListener("popstate", stay);
    return () => window.removeEventListener("popstate", stay);
  }, []);
  // back to the welcome screen after a while without a touch
  const reset = () => {
    setStep("welcome");
    setCart([]);
    setPhone("");
    setDone(null);
    setError(null);
    setSheet(null);
    setCat(null);
  };
  const last = useRef(Date.now());
  useEffect(() => {
    const touch = () => (last.current = Date.now());
    window.addEventListener("pointerdown", touch, true);
    const t = setInterval(() => {
      const idle = Date.now() - last.current;
      if (step === "done" ? idle > 20_000 : step !== "welcome" && idle > k.idleSec * 1000) reset();
    }, 2000);
    return () => (window.removeEventListener("pointerdown", touch, true), clearInterval(t));
  }, [step, k.idleSec]);

  const add = (item: MenuItem, c: ModifierChoice) => {
    const unit = item.price + c.modifiers.reduce((a, m) => a + m.price, 0);
    const key = `${item.id}|${c.modifiers.map((m) => m.id).sort().join(",")}|${c.notes.trim()}`;
    setCart((x) => (x.some((l) => l.key === key) ? x.map((l) => (l.key === key ? { ...l, qty: l.qty + c.qty } : l)) : [...x, { key, item, mods: c.modifiers, qty: c.qty, notes: c.notes.trim(), unit }]));
  };
  const pick = (item: MenuItem) => {
    if (!item.available) return;
    if (item.modifierGroupIds.length) setSheet(item);
    else add(item, { modifiers: [], qty: 1, notes: "", seat: null, course: 1 });
  };
  const setQty = (key: string, d: number) => setCart((x) => x.flatMap((l) => (l.key !== key ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }])));

  const confirm = async () => {
    if (!cart.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const tel = phone.replace(/\D/g, "");
      const { check, order } = await openTicket(db, { mode, pickup: false, tableIds: [], guests: 1, customerId: null, deliveryFee: 0, delivery: null, pickupAt: null, channelId: channel?.id ?? null });
      await db.update("orders", order.id, { note: `طلب من الكشك${tel ? ` · موبايل ${tel}` : ""}` });
      let rows: OrderItem[] = [];
      for (const l of cart) {
        const row = await addLine(db, { orderId: order.id, checkId: check.id, items: rows, tableId: null }, { item: menu.items.find((i) => i.id === l.item.id) ?? l.item, modifiers: l.mods, qty: l.qty, notes: l.notes, seat: null, course: 1 }, menu.cats, menu.items);
        rows = [...rows.filter((r) => r.id !== row.id), row];
      }
      const t = await loadTicket(db, check.id);
      if (k.kitchen === "now" && t) await sendToKitchen(db, t, undefined, { background: true });
      const fresh = await db.get("checks", check.id);
      const n = order.number ?? "—";
      setDone({ number: n, total: fresh?.total ?? total });
      setStep("done");
      // the customer's slip with the order number, on the cashier's receipt printer
      const ps = printOf(lists, branchId);
      const printer = k.printSlip ? viaStation(ps, ps.receiptPrinterId) : null;
      if (printer)
        void queuePrint(db, {
          printer,
          kind: "kitchen",
          payload: {
            number: n, channel: `كشك · ${mode === "dine_in" ? "صالة" : "تيك أواي"}`, at: new Date().toISOString(), printer: printer.name,
            note: k.kitchen === "after_pay" || payChoices(k)[0] === "cashier" ? `ادفع عند الكاشير: ${money(fresh?.total ?? total)}` : null,
            appCode: null, pager: null, table: null, customer: tel || null, cashier: null,
            lines: cart.map((l) => ({ qty: l.qty, name: l.item.name.ar || l.item.name.en, modifiers: l.mods.map((m) => m.name.ar || m.name.en), notes: l.notes, toGo: false })),
          },
        }, staff?.id ?? null, ps).catch(() => undefined);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  /* ── leaving kiosk mode ── */
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logoDown = () => (hold.current = setTimeout(() => setExit(true), 2500));
  const logoUp = () => hold.current && clearTimeout(hold.current);
  const tryExit = async (pin: string) => {
    if (!k.exitPin || pin !== k.exitPin) return false;
    setKioskMode(false);
    setTimeout(() => nav("/"), 300);
    return true;
  };

  const logo = (
    <button type="button" aria-label={restaurant?.name.ar ?? "المطعم"} onPointerDown={logoDown} onPointerUp={logoUp} onPointerLeave={logoUp} onContextMenu={(e) => e.preventDefault()}
      className="select-none text-[22px] font-black tracking-tight">
      {restaurant?.name.ar || restaurant?.name.en || "وستروس"}
    </button>
  );

  if (!k.on)
    return (
      <div className="grid min-h-dvh place-items-center bg-bg p-6">
        <EmptyState icon={<ShoppingBag />} title="الكشك مش شغال" body="فعّله من اعدادات التشغيل ← الكشك." action={kioskMode() ? undefined : <Button onClick={() => nav("/")}>رجوع</Button>} />
        {logo}
        <ExitDialog open={exit} length={k.exitPin.length || 6} onClose={() => setExit(false)} onPin={tryExit} />
      </div>
    );

  return (
    <div className="flex min-h-dvh select-none flex-col bg-bg text-ink" dir="rtl">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
        {logo}
        {step === "menu" || step === "review" ? <span className="rounded-full bg-surface-2 px-3 py-1 text-[14px] font-bold">{mode === "dine_in" ? "صالة" : "تيك أواي"}</span> : null}
        {step !== "welcome" && step !== "done" ? <Button variant="ghost" icon={<X />} onClick={reset}>إلغاء الطلب</Button> : <span />}
      </header>

      {step === "welcome" ? (
        <main className="grid flex-1 place-items-center p-6">
          <div className="grid w-full max-w-2xl gap-8 text-center">
            <h1 className="text-[40px] font-black leading-tight">{k.welcome || "اطلب بنفسك من هنا"}</h1>
            <div className={cn("grid gap-4", k.dineIn && k.takeaway && "sm:grid-cols-2")}>
              {k.dineIn ? (
                <button type="button" onClick={() => (setMode("dine_in"), setStep("menu"))} className="grid place-items-center gap-3 rounded-3xl border-2 border-line bg-surface p-10 text-[28px] font-black shadow-sf hover:border-brass" data-kiosk-mode="dine_in">
                  <Utensils className="size-14 text-brass" />هاكل هنا
                </button>
              ) : null}
              {k.takeaway ? (
                <button type="button" onClick={() => (setMode("takeaway"), setStep("menu"))} className="grid place-items-center gap-3 rounded-3xl border-2 border-line bg-surface p-10 text-[28px] font-black shadow-sf hover:border-brass" data-kiosk-mode="takeaway">
                  <ShoppingBag className="size-14 text-brass" />تيك أواي
                </button>
              ) : null}
            </div>
          </div>
        </main>
      ) : step === "menu" ? (
        <main className="flex min-h-0 flex-1 flex-col">
          <nav className="flex flex-wrap gap-2 border-b border-line bg-surface px-4 py-3" aria-label="الفئات">
            {cats.map((c) => (
              <button key={c.id} type="button" onClick={() => setCat(c.id)} className={cn("h-12 rounded-full border px-5 text-[17px] font-bold", curCat === c.id ? "border-transparent bg-ink text-bg" : "border-line bg-surface")}>
                {c.name.ar || c.name.en}
              </button>
            ))}
          </nav>
          <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4 pb-32 [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))]">
            {shownItems.map((i) => (
              <button key={i.id} type="button" disabled={!i.available} onClick={() => pick(i)} data-kiosk-item={i.id}
                className={cn("grid content-start overflow-hidden rounded-3xl border border-line bg-surface text-start shadow-sf-sm transition-transform active:scale-[0.98]", !i.available && "opacity-50")}>
                {i.imageUrl ? <img src={i.imageUrl} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" /> : <span className="grid aspect-[4/3] place-items-center bg-surface-2 text-[40px]">🍔</span>}
                <span className="grid gap-1 p-3">
                  <span className="text-[17px] font-bold leading-snug">{i.name.ar || i.name.en}</span>
                  <span className="num text-[16px] font-black text-brass-text">{i.available ? money(i.price) : "مش متاح دلوقتي"}</span>
                </span>
              </button>
            ))}
            {!shownItems.length ? <EmptyState compact icon={<ShoppingBag />} title="مفيش أصناف هنا" /> : null}
          </div>
          {count ? (
            <div className="fixed inset-x-0 bottom-0 border-t border-line bg-surface p-4 shadow-sf-lg">
              <Button size="lg" className="h-16 w-full text-[20px]" icon={<ShoppingBag />} onClick={() => setStep("review")}>
                طلبك ({count}) · <span className="num">{money(total)}</span> · كمّل
              </Button>
            </div>
          ) : null}
        </main>
      ) : step === "review" ? (
        <main className="mx-auto grid w-full max-w-2xl flex-1 content-start gap-4 p-5">
          <button type="button" className="flex items-center gap-2 justify-self-start text-[16px] font-bold text-muted" onClick={() => setStep("menu")}><ArrowRight className="size-5" />زوّد أصناف</button>
          <h2 className="text-[28px] font-black">راجع طلبك</h2>
          <div className="grid gap-2">
            {cart.map((l) => (
              <div key={l.key} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[17px] font-bold">{l.item.name.ar || l.item.name.en}</p>
                  {l.mods.length ? <p className="text-[14px] text-muted">{l.mods.map((m) => m.name.ar || m.name.en).join("، ")}</p> : null}
                  {l.notes ? <p className="text-[14px] text-muted">{l.notes}</p> : null}
                  <p className="num text-[15px] font-bold text-brass-text">{money(l.unit * l.qty)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" aria-label="أقل" icon={l.qty === 1 ? <Trash2 className="size-5" /> : <Minus className="size-5" />} onClick={() => setQty(l.key, -1)} />
                  <span className="num w-8 text-center text-[20px] font-black">{l.qty}</span>
                  <Button variant="secondary" aria-label="أكتر" icon={<Plus className="size-5" />} onClick={() => setQty(l.key, 1)} />
                </div>
              </div>
            ))}
          </div>
          {k.phone === "optional" ? <Input label="رقم موبايلك (اختياري، علشان نبلغك)" inputMode="tel" dir="ltr" value={phone} maxLength={15} onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ""))} /> : null}
          <div className="flex items-center justify-between rounded-2xl bg-surface-2 p-4 text-[20px] font-black"><span>الإجمالي</span><span className="num">{money(total)}</span></div>
          <p className="text-center text-[15px] font-semibold text-muted">{payChoices(k).includes("card") ? "هتختار طريقة الدفع في الخطوة الجاية" : "هتدفع عند الكاشير برقم طلبك"}</p>
          {error ? <p className="rounded-xl bg-danger-soft p-3 text-[14px] font-semibold text-danger">الطلب ما اتسجلش، جرّب تاني أو اطلب من الكاشير. ({error})</p> : null}
          <Button size="lg" className="h-16 text-[20px]" loading={busy} disabled={!cart.length} onClick={() => void confirm()}>أكّد الطلب</Button>
        </main>
      ) : (
        <main className="grid flex-1 place-items-center p-6">
          <div className="grid max-w-xl gap-5 text-center">
            <p className="text-[22px] font-bold">شكراً! رقم طلبك</p>
            <p className="num text-[110px] font-black leading-none text-brass" data-kiosk-number>{done?.number}</p>
            <p className="text-[22px] font-bold">{k.kitchen === "now" ? "طلبك دخل المطبخ." : "طلبك هيدخل المطبخ أول ما تدفع."}</p>
            <p className="text-[20px] font-semibold text-ink-2">ادفع عند الكاشير <span className="num font-black">{money(done?.total ?? 0)}</span> وقوله رقم طلبك</p>
            <Button size="lg" className="h-14 text-[18px]" onClick={reset}>طلب جديد</Button>
          </div>
        </main>
      )}

      <ModifierSheet item={sheet} groups={menu.groups} mods={mods} guests={1} seat={null} course={1} onClose={() => setSheet(null)}
        onAdd={(c) => { const it = sheet; setSheet(null); if (it) add(it, c); }} />
      <ExitDialog open={exit} length={k.exitPin.length || 6} onClose={() => setExit(false)} onPin={tryExit} />
    </div>
  );
}

function ExitDialog({ open, length, onClose, onPin }: { open: boolean; length: number; onClose: () => void; onPin: (pin: string) => Promise<boolean> }) {
  return (
    <Dialog open={open} onClose={onClose} size="sm" title="الخروج من الكشك" description="اكتب الرقم السري للخروج">
      <div className="grid place-items-center pt-2"><PinPad length={length} onComplete={onPin} size="md" /></div>
    </Dialog>
  );
}
