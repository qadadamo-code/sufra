/** The supplier workspace shell: its own header, role-aware navigation and the dashboard (performance, capacity, promotions). */
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { BadgeCheck, CalendarDays, ClipboardList, FileQuestion, Gauge, Languages, LogOut, Moon, Package, ShieldAlert, Star, Sun, Tags, Truck, Wallet } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { useTheme } from "@/theme/theme";
import { Badge, Button, Dialog, KpiStrip, Spinner, useToast } from "@/ui";
import { cn } from "@/lib/cn";
import { Section } from "@/modules/marketing/ui";
import { performance, OPEN_FOR_SUPPLIER } from "@/modules/market/lib/orders";
import { rfqMatches } from "@/modules/market/lib/rfq";
import { addDays, cairoParts } from "@/modules/market/lib/eta";
import { saveSupplierProfile, supplierCan, type SupplierActor } from "@/modules/market/ops";
import { TierBadge, errText, useMoney } from "@/modules/market/ui/shared";
import type { MarketSupplier } from "@/data/marketTypes";
import { supplierSignOut, useSupplierRealtime, useSupplierSession } from "./session";
import { installLogisticsBridge } from "@/modules/market/logisticsBridge";

const Inbox = lazy(() => import("./pages/Inbox"));
const Board = lazy(() => import("./pages/Board"));
const Catalog = lazy(() => import("./pages/Catalog"));
const Account = lazy(() => import("./pages/Account"));

export default function SupplierApp() {
  const { L, lang, loc, toggleLang } = useT();
  const theme = useTheme();
  const s = useSupplierSession();
  const rfqs = useLive("marketRfqs", { where: { status: "open" } }, { unscoped: true, enabled: s.status === "in" }).data;
  const orders = useLive("marketOrders", { where: { supplierId: s.supplier?.id ?? "-" } }, { unscoped: true, enabled: s.status === "in" }).data;
  const myBids = useLive("marketBids", { where: { supplierId: s.supplier?.id ?? "-" } }, { unscoped: true, enabled: s.status === "in" }).data;
  useSupplierRealtime(s.status === "in" ? s.supplier?.id : null);
  const repo = useRepo();
  // «لوجستيات سُفرة»: dispatching with a Sufra carrier creates the Logistics shipment for the order
  useEffect(() => installLogisticsBridge(repo), [repo]);
  if (s.status === "loading") return <div className="grid min-h-dvh place-items-center"><Spinner /></div>;
  if (s.status === "out" || !s.supplier || !s.actor) return <Navigate to="/supplier/login" replace />;
  const sup = s.supplier, actor = s.actor;
  // same rule as the inbox's «جديد» tab: open, matching, no bid yet in this round
  const newRfqs = rfqs.filter((r) => rfqMatches(r, sup) && Date.parse(r.deadline) > Date.now() && !myBids.some((b) => b.rfqId === r.id && b.round === r.round)).length;
  const toAct = orders.filter((o) => o.status === "placed").length;
  const nav = [
    { to: "/supplier", end: true, label: L("الرئيسية", "Dashboard"), icon: <Gauge />, show: true },
    { to: "/supplier/rfq", label: L("طلبات الأسعار", "RFQ inbox"), icon: <FileQuestion />, count: newRfqs, show: supplierCan(actor, "bid") },
    { to: "/supplier/orders", label: L("الطلبات", "Orders"), icon: <ClipboardList />, count: toAct, show: supplierCan(actor, "orders") || supplierCan(actor, "deliver") },
    { to: "/supplier/catalog", label: L("الكتالوج والأسعار", "Catalogue & prices"), icon: <Package />, show: supplierCan(actor, "catalog") },
    { to: "/supplier/account", label: L("الفلوس والفريق", "Money & team"), icon: <Wallet />, show: true },
  ].filter((n) => n.show);
  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="min-h-dvh bg-bg">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <span className="grid size-10 place-items-center rounded-xl text-white" style={{ background: sup.color }}><Truck className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 truncate font-extrabold">{loc(sup.name)}{sup.status === "verified" ? <BadgeCheck className="size-4 text-ok" aria-label={L("موثّق", "Verified")} /> : <Badge size="sm" tone="warn">{sup.status === "pending" ? L("تحت المراجعة", "Under review") : sup.status}</Badge>} <TierBadge supplierId={sup.id} /></p>
            <p className="truncate text-[12px] text-muted">{s.user?.name} · {roleLabel(actor.role, L)}</p>
          </div>
          <Button variant="ghost" size="sm" icon={<Languages />} onClick={toggleLang} aria-label={L("English", "عربي")}>{lang === "ar" ? "EN" : "ع"}</Button>
          <Button variant="ghost" size="sm" icon={theme.dark ? <Sun /> : <Moon />} aria-label={L("الوضع", "Theme")} onClick={theme.toggle} />
          <Button variant="ghost" size="sm" icon={<LogOut />} onClick={supplierSignOut}>{L("خروج", "Sign out")}</Button>
        </div>
        <nav aria-label={L("أقسام المورد", "Supplier sections")} className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 no-scrollbar">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn("inline-flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-semibold [&_svg]:size-4", isActive ? "border-primary text-ink" : "border-transparent text-muted hover:text-ink")}>
              {n.icon}{n.label}{n.count ? <Badge size="sm" tone="danger">{n.count}</Badge> : null}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto grid max-w-7xl gap-5 px-4 py-5">
        {sup.status === "pending" ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px]">{L("حسابك تحت المراجعة — جهّز الكتالوج، وهتظهر للمطاعم أول ما فريق سُفرة يوثّق السجل والبطاقة الضريبية.", "Your account is under review — build your catalogue; restaurants see you once Sufra verifies your documents.")}</p> : null}
        <Suspense fallback={<div className="grid place-items-center py-16"><Spinner /></div>}>
          <Routes>
            <Route index element={<Dashboard supplier={sup} actor={actor} />} />
            <Route path="rfq" element={<Inbox supplier={sup} actor={actor} />} />
            <Route path="orders" element={<Board supplier={sup} actor={actor} />} />
            <Route path="catalog" element={<Catalog supplier={sup} actor={actor} />} />
            <Route path="account" element={<Account supplier={sup} actor={actor} />} />
            <Route path="*" element={<Navigate to="/supplier" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export const roleLabel = (r: SupplierActor["role"], L: (a: string, e: string) => string) => (r === "owner" ? L("صاحب الحساب", "Owner") : r === "sales" ? L("مبيعات", "Sales") : r === "warehouse" ? L("مخزن", "Warehouse") : L("سواق", "Driver"));

function Dashboard({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, lang, loc } = useT();
  const money = useMoney();
  const repo = useRepo();
  const { toast } = useToast();
  const orders = useLive("marketOrders", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const products = useLive("marketProducts", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const bids = useLive("marketBids", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const perf = useMemo(() => performance(orders), [orders]);
  const month = new Date().toISOString().slice(0, 7);
  const sales = orders.filter((o) => o.createdAt.startsWith(month) && !["cancelled", "rejected"].includes(o.status)).reduce((a, o) => a + o.totals.total, 0);
  const winRate = bids.filter((b) => b.status !== "submitted" && b.status !== "withdrawn").length ? Math.round((bids.filter((b) => b.status === "won" || b.status === "partial").length / bids.filter((b) => b.status !== "submitted" && b.status !== "withdrawn").length) * 100) : 0;
  const today = cairoParts(new Date()).day;
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const [cap, setCap] = useState<string | null>(null);
  const lowStock = products.filter((p) => p.active && p.stock <= 5);
  return (
    <div className="grid gap-5">
      <KpiStrip items={[
        { key: "open", label: L("طلبات مفتوحة", "Open orders"), value: orders.filter((o) => OPEN_FOR_SUPPLIER.includes(o.status)).length },
        { key: "sales", label: L("مبيعات الشهر", "Sales this month"), value: money(sales, true) },
        { key: "rating", label: L("التقييم", "Rating"), value: `${supplier.rating.avg.toFixed(1)}★ (${supplier.rating.count})` },
        { key: "ontime", label: L("في الميعاد", "On time"), value: `${perf.onTimePct}%` },
        { key: "fill", label: L("نسبة التنفيذ", "Fill rate"), value: `${perf.fillRatePct}%` },
        { key: "accept", label: L("قبول الطلبات", "Acceptance"), value: `${perf.acceptPct}%` },
        { key: "win", label: L("نسبة الفوز بالمناقصات", "RFQ win rate"), value: `${winRate}%` },
      ]} />
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Section icon={<CalendarDays />} title={L("تقويم الطاقة", "Capacity calendar")} subtitle={L("أقصى عدد طلبات وقيمة تقبلها كل يوم، أو اقفل يوم", "Max orders / value you accept each day, or close a day")}>
          <div className="grid grid-cols-7 gap-1.5">
            {days.map((d) => {
              const c = supplier.capacity[d];
              const n = orders.filter((o) => o.window.from.slice(0, 10) === d && !["cancelled", "rejected"].includes(o.status)).length;
              const full = c && !c.closed && c.orders > 0 && n >= c.orders;
              return (
                <button key={d} type="button" disabled={!supplierCan(actor, "settings")} onClick={() => setCap(d)} className={cn("grid gap-0.5 rounded-xl border p-1.5 text-center text-[11.5px]", c?.closed ? "border-danger/40 bg-danger-soft" : full ? "border-warn/40 bg-warn-soft" : "border-line bg-surface hover:bg-surface-2", !supplier.deliveryDays.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) && "opacity-50")}>
                  <span className="text-muted">{new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { weekday: "short", day: "numeric" })}</span>
                  <span className="num font-bold">{n}{c && !c.closed && c.orders ? `/${c.orders}` : ""}</span>
                  {c?.closed ? <span className="text-danger">{L("مقفول", "Closed")}</span> : null}
                </button>
              );
            })}
          </div>
        </Section>
        <Section icon={<Star />} title={L("التقييمات", "Ratings")}>
          <div className="grid gap-1.5 text-[13px]">
            {(["price", "speed", "quality", "packaging", "communication"] as const).map((k) => (
              <p key={k} className="flex items-center gap-2"><span className="w-20 text-muted">{{ price: L("السعر", "Price"), speed: L("السرعة", "Speed"), quality: L("الجودة", "Quality"), packaging: L("التغليف", "Packaging"), communication: L("التواصل", "Comms") }[k]}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-line"><span className="block h-full bg-brass" style={{ width: `${(supplier.rating[k] / 5) * 100}%` }} /></span><span className="num w-8">{supplier.rating[k].toFixed(1)}</span></p>
            ))}
          </div>
        </Section>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Section icon={<Tags />} title={L("العروض الترويجية", "Promotions")} subtitle={L("خصم على منتج لفترة — بيظهر للمطاعم في السوق", "A discount on a product for a period — shown in the market")}>
          {products.filter((p) => p.promo).length ? products.filter((p) => p.promo).map((p) => <p key={p.id} className="text-[13px]"><b>{loc(p.name)}</b> · {p.promo!.pct}% · {L("لحد", "until")} {p.promo!.until} <Badge size="sm" tone={p.promo!.until >= today ? "ok" : "neutral"}>{p.promo!.until >= today ? L("شغال", "Live") : L("خلص", "Ended")}</Badge></p>) : <p className="text-[13px] text-muted">{L("مفيش عروض — أضف عرض من الكتالوج", "No promotions — add one from the catalogue")}</p>}
        </Section>
        <Section icon={<ShieldAlert />} title={L("مخزون قليل", "Low stock")}>
          {lowStock.length ? lowStock.map((p) => <p key={p.id} className="text-[13px]">{loc(p.name)} · <span className="num font-bold text-danger">{p.stock}</span></p>) : <p className="text-[13px] text-muted">{L("كله تمام", "All good")}</p>}
        </Section>
      </div>
      {cap ? <CapacityDialog day={cap} supplier={supplier} onClose={() => setCap(null)} onSave={async (v) => { try { const next = { ...supplier.capacity }; if (v) next[cap] = v; else delete next[cap]; await saveSupplierProfile(repo, actor, { capacity: next }); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); setCap(null); } catch (e) { toast({ title: errText(e), tone: "error" }); } }} /> : null}
    </div>
  );
}

function CapacityDialog({ day, supplier, onClose, onSave }: { day: string; supplier: MarketSupplier; onClose: () => void; onSave: (v: MarketSupplier["capacity"][string] | null) => void }) {
  const { L } = useT();
  const c = supplier.capacity[day];
  const [orders, setOrders] = useState(c?.orders ?? 0);
  const [value, setValue] = useState((c?.value ?? 0) / 100_000);
  const [closed, setClosed] = useState(!!c?.closed);
  return (
    <Dialog open onClose={onClose} size="sm" title={L(`طاقة يوم ${day}`, `Capacity on ${day}`)} footer={<div className="flex gap-2"><Button variant="ghost" onClick={() => onSave(null)}>{L("بدون حد", "No cap")}</Button><Button onClick={() => onSave({ orders, value: Math.round(value * 100_000), closed })}>{L("حفظ", "Save")}</Button></div>}>
      <div className="grid gap-3 text-[13px]">
        <label className="grid gap-1">{L("أقصى عدد طلبات", "Max orders")}<input className="h-10 rounded-xl border border-line bg-surface px-3" type="number" value={orders} onChange={(e) => setOrders(Number(e.target.value) || 0)} /></label>
        <label className="grid gap-1">{L("أقصى قيمة (ج.م)", "Max value (EGP)")}<input className="h-10 rounded-xl border border-line bg-surface px-3" type="number" value={value} onChange={(e) => setValue(Number(e.target.value) || 0)} /></label>
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{L("اليوم مقفول (إجازة / جرد)", "Closed (holiday / stock-take)")}</label>
      </div>
    </Dialog>
  );
}
