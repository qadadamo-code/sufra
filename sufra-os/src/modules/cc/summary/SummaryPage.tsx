/**
 * 1- الملخص (لوحة التحكم): the general picture of the restaurant: today's sales and orders, the sales of the last days
 * from the books, the best sellers, sales by channel, stock value and what runs low, open purchase / supply requests,
 * and a door to each menu's own ملخص. (Sufra ships no manufacturing screens, so production figures are not shown.)
 */
import { AreaGate, useMay } from "../useAccess";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, BarChart3, BookOpenCheck, ChevronLeft, Landmark, PieChart, Receipt, ShoppingCart, TrendingUp, Truck, Users, Utensils, Wallet, Warehouse } from "lucide-react";
import { useLive } from "@/data/hooks";
import { PageHeader } from "@/shell/PageHeader";
import { ViewBranchPicker } from "@/shell/ViewBranchPicker";
import { BarList } from "@/modules/marketing/ui";
import { channelFor } from "@/data/channels";
import { AnimatedNumber, BarChart, Card, CardHeader, Segmented, StatTile, type BarDatum } from "@/ui";
import { requestOpen } from "../lib";
import { useCc } from "../useCc";
import { FINANCE_ON } from "../finance/flag";
import { screenAllowed } from "@/modules/screens";
import { dayOf, Donut, DonutCard, money, periods, SPAN_OPTIONS, useStockFigures, type Span } from "./kit";

export default function SummaryPage() {
  return <AreaGate id="summary"><SummaryPageBody /></AreaGate>;
}

const SCREEN_OF: Record<string, string> = { "stores.summary": "cc-stores", "catalog.sale": "cc-recipes", "users.summary": "cc-users", "finance.dashboard": "cc-finance" };

function SummaryPageBody() {
  const cc = useCc();
  const requests = useLive("stockRequests").data.filter((r) => cc.inView(r.branchId ?? cc.locations.find((l) => l.id === (r.branchLocationId ?? r.toLocationId))?.branchId));
  const [span, setSpan] = useState<Span>("day");
  const today = dayOf(new Date());
  const checks = useLive("checks", { gte: { openedAt: `${today.slice(0, 8)}01` } }).data.filter((c) => cc.inView(c.branchId));
  const monthOrders = useLive("orders", { gte: { createdAt: `${today.slice(0, 8)}01` } }).data.filter((o) => cc.inView(o.branchId));
  const orders = monthOrders.filter((o) => dayOf(new Date(o.createdAt)) === today);
  const orderItems = useLive("orderItems", { gte: { createdAt: `${today.slice(0, 8)}01` } }).data;
  const menuCats = useLive("menuCategories").data;
  const menuItems = useLive("menuItems").data;
  const settings = useLive("settings").data[0];
  const entries = useLive("finEntries", { where: { status: "posted" } }).data;
  const accounts = useLive("finAccounts").data;
  const s = useMemo(() => {
    const paid = checks.filter((c) => c.status === "paid" && c.closedAt);
    const paidToday = paid.filter((c) => dayOf(new Date(c.closedAt!)) === today);
    const salesToday = paidToday.reduce((a, c) => a + c.total, 0);
    const open = checks.filter((c) => c.status === "open" || c.status === "bill_requested");
    const live = orders.filter((o) => o.status !== "void");
    // sales by channel, this month
    const byChannel = new Map<string, number>();
    const orderOf = new Map(monthOrders.map((o) => [o.checkId, o]));
    for (const c of paid) {
      const o = orderOf.get(c.id) ?? null;
      const ch = (o ? channelFor(settings, o)?.name : null) ?? "صالة";
      byChannel.set(ch, (byChannel.get(ch) ?? 0) + c.total);
    }
    return { salesToday, paidToday, open, live, byChannel: [...byChannel.entries()].map(([k, v]) => ({ key: k, label: k, value: v })) };
  }, [checks, orders, monthOrders, settings, today]);
  // the posted sales of the books (revenue accounts 41…), by period
  const data: BarDatum[] = useMemo(() => {
    const byDay = new Map<string, number>();
    // journal lines carry the account's id; revenue accounts are the ones whose code starts with 41
    const revenue = new Set(accounts.filter((a) => a.code.startsWith("41")).flatMap((a) => [a.id, a.code]));
    for (const e of entries) {
      if (e.branchId && !cc.inView(e.branchId)) continue;
      const v = e.lines.filter((l) => revenue.has(l.account)).reduce((a, l) => a + l.credit - l.debit, 0);
      if (v) byDay.set(e.date, (byDay.get(e.date) ?? 0) + v);
    }
    return periods(span).map((p) => {
      let v = 0;
      for (const [d, x] of byDay) if (d >= p.from && d <= p.to) v += x;
      return { key: p.key, label: p.label, value: v, tip: money(v) };
    });
  }, [entries, accounts, span, cc]);
  const top = useMemo(() => {
    const m = new Map<string, { label: string; value: number }>();
    for (const it of orderItems) {
      if (it.status === "void") continue;
      const k = it.itemId || it.name.ar;
      const row = m.get(k) ?? { label: it.name.ar, value: 0 };
      row.value += it.qty;
      m.set(k, row);
    }
    return [...m.entries()].map(([key, r]) => ({ key, ...r })).sort((a, b) => b.value - a.value).slice(0, 8);
  }, [orderItems]);
  const byCat = useMemo(() => {
    const catOf = new Map(menuItems.map((i) => [i.id, i.categoryId]));
    const name = new Map(menuCats.map((c) => [c.id, c.name.ar]));
    const m = new Map<string, number>();
    for (const it of orderItems) {
      if (it.status === "void" || !it.itemId) continue;
      const c = catOf.get(it.itemId);
      if (c) m.set(c, (m.get(c) ?? 0) + it.qty * it.unitPrice);
    }
    return [...m.entries()].map(([k, v]) => ({ key: k, label: name.get(k) ?? "—", value: v }));
  }, [orderItems, menuItems, menuCats]);
  const f = useStockFigures(cc);
  const may = useMay();
  const members = useLive("memberships").data.filter((m) => m.active);
  const doors = [
    { to: "/stores/summary", area: "stores.summary", icon: <Warehouse />, title: "ملخص المخازن والفروع", sub: "قيمة المخزون، الحركات، الطلبات، النواقص" },
    { to: "/recipes", area: "catalog.sale", icon: <BookOpenCheck />, title: "الوصفات والتكلفة", sub: "مكونات كل صنف وتكلفته ونسبة التكلفة" },
    { to: "/users/summary", area: "users.summary", icon: <Users />, title: "ملخص المستخدمين", sub: "الموظفين حسب الدور والفرع وآخر دخول" },
    ...(FINANCE_ON ? [{ to: "/finance", area: "finance.dashboard", icon: <Landmark />, title: "مؤشرات الحسابات", sub: "المبيعات، المصروفات، الأرباح، الخزينة" }] : []),
  ].filter((d) => may(d.area, "view") && screenAllowed(SCREEN_OF[d.area]));
  const openReq = (k: "purchase" | "supply") => requests.filter((r) => r.kind === k && requestOpen(r)).length;
  const avg = s.paidToday.length ? Math.round(s.salesToday / s.paidToday.length) : 0;
  return (
    <div className="grid gap-5">
      <PageHeader icon={<BarChart3 />} title="الملخص" actions={<ViewBranchPicker />} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} icon={<Wallet />} label="مبيعات اليوم" value={<AnimatedNumber className="num" text={String(money(s.salesToday))} />} sub={`${s.paidToday.length} فاتورة مدفوعة`} />
        <StatTile index={1} tone="brass" icon={<Receipt />} label="طلبات اليوم" value={<AnimatedNumber className="num" text={String(s.live.length)} />} sub={`متوسط الفاتورة ${money(avg)}`} />
        <StatTile index={2} tone="info" icon={<Utensils />} label="فواتير مفتوحة" value={<AnimatedNumber className="num" text={String(s.open.length)} />} sub={money(s.open.reduce((a, c) => a + c.total, 0))} />
        <StatTile index={3} tone="info" icon={<ShoppingCart />} label="طلبات شراء قيد التنفيذ" value={<AnimatedNumber className="num" text={String(openReq("purchase"))} />} sub={<span><Truck className="inline size-3.5" /> طلبات توريد قيد التنفيذ: {openReq("supply")}</span>} />
        <StatTile index={4} tone="brass" icon={<Warehouse />} label="قيمة المخزون" value={<AnimatedNumber className="num" text={String(money(f.total))} />} sub={`خامات ${money(f.rawValue)} · مصنعات ${money(f.madeValue)}`} />
        <StatTile index={5} tone={f.low.length ? "danger" : "ok"} icon={<AlertTriangle />} label="أصناف تحت الحد الأدنى" value={<AnimatedNumber className="num" text={String(f.low.length)} />} sub={`خامات رصيدها صفر: ${f.empty}`} />
        <StatTile index={6} tone="info" icon={<BookOpenCheck />} label="أصناف المنيو" value={<AnimatedNumber className="num" text={String(menuItems.filter((i) => i.active).length)} />} sub={`مواد خام: ${cc.raws.filter((r) => r.active).length}`} />
        <StatTile index={7} icon={<Users />} label="الموظفين النشطين" value={<AnimatedNumber className="num" text={String(members.length)} />} sub={`المخازن: ${cc.viewWarehouses.length} · الفروع: ${cc.branches.filter((b) => cc.inView(b.id)).length}`} />
      </div>
      <Card>
        <CardHeader icon={<TrendingUp />} title="المبيعات" subtitle="صافي المبيعات المرحّلة في الحسابات، والقيمة عند الوقوف على العمود"
          action={<Segmented<Span> label="الفترة" size="sm" value={span} onChange={setSpan} options={SPAN_OPTIONS} />} />
        <div className="px-5 pb-5"><BarChart data={data} ariaLabel="المبيعات" highlight={data[data.length - 1]?.key} /></div>
      </Card>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<TrendingUp />} title="الأكثر مبيعاً" subtitle="عدد القطع من أول الشهر" />
          <div className="px-5 pb-5">
            {top.length ? <BarList rows={top} format={(v) => <span className="num">{v} قطعة</span>} /> : <p className="text-[14px] text-muted">لا توجد مبيعات بعد.</p>}
          </div>
        </Card>
        <DonutCard icon={<PieChart />} title="المبيعات حسب القناة" subtitle="الشهر الحالي" rows={s.byChannel} format={money} empty="لا توجد فواتير مدفوعة هذا الشهر." />
        <DonutCard icon={<PieChart />} title="المبيعات حسب الفئة" subtitle="الشهر الحالي" rows={byCat} format={money} empty="لا توجد مبيعات هذا الشهر." />
        <Card>
          <CardHeader icon={<Warehouse />} title="قيمة المخزون حسب المخزن" />
          <div className="px-5 pb-5"><Donut rows={f.byLoc} format={money} empty="لا يوجد رصيد في المخازن بعد." /></div>
        </Card>
      </div>
      {doors.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {doors.map((d) => (
            <Link key={d.to} to={d.to} className="group flex items-center gap-3 rounded-[20px] border border-line bg-surface px-4 py-3.5 hover:border-primary/50 hover:bg-surface-2">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary [&_svg]:size-5">{d.icon}</span>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{d.title}</span><span className="block truncate text-[12.5px] text-muted">{d.sub}</span></span>
              <ChevronLeft className="size-4 text-muted transition-transform group-hover:-translate-x-0.5" />
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
