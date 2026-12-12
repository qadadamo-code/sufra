import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Clock, Gavel, HandCoins, MapPinned, PackageCheck, Thermometer, Truck } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Button, Card, CardHeader, EmptyState, KpiStrip, type KpiItem } from "@/ui";
import type { LgxDoc } from "@/data/logisticsTypes";
import { ACTIVE, ON_ROAD, isChilled } from "../lib/lifecycle";
import { codReconciliation } from "../lib/billing";
import { num } from "../lib/settings";
import { zonesServed, type Zone } from "../lib/zones";
import { cdata, ddata, edata, sdata, tdata, termsFor } from "../ops";
import { ShipMap, StatusBadge, useFmt } from "../ui";
import type { LgxView } from "../useLgx";

interface Alert { id: string; tone: "danger" | "warn" | "info"; icon: JSX.Element; title: string; body: string; to: string }

export default function OverviewPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { money, hm, loc } = useFmt();
  const nav = useNavigate();
  const [sel, setSel] = useState<string | null>(null);
  const now = Date.now();

  const m = useMemo(() => {
    const active = v.shipments.filter((s) => ACTIVE.includes(s.status as never));
    const road = v.shipments.filter((s) => ON_ROAD.includes(s.status as never));
    const lateNow = active.filter((s) => {
      const d = sdata(s);
      const eta = d.eta ? Date.parse(d.eta) : now;
      return Date.parse(d.window.to) < Math.max(eta, now);
    });
    const today = new Date().toISOString().slice(0, 10);
    const deliveredToday = v.shipments.filter((s) => sdata(s).deliveredAt?.slice(0, 10) === today);
    const finished = v.shipments.filter((s) => sdata(s).deliveredAt && Date.parse(sdata(s).deliveredAt!) > now - 30 * 86_400_000);
    const onTime = finished.filter((s) => Date.parse(sdata(s).deliveredAt!) <= Date.parse(sdata(s).window.to) + 15 * 60_000).length;
    const openDisputes = v.disputes.filter((d) => ["open", "awaiting_response", "under_review", "decided"].includes(d.status));
    const cod = codReconciliation(v.shipments.map((s) => ({ id: s.id, code: s.code, carrierId: s.carrierId, data: sdata(s) })), v.entries.map((e) => ({ data: edata(e) })), num(v.settings, "wallet.codRemitDays"), now);
    const codOut = cod.filter((c) => !c.remitted);
    const warm = road.filter((s) => {
      const d = sdata(s);
      if (!isChilled(d) || !d.temps.length) return false;
      const t = termsFor(s.carrierId, v.terms);
      return d.temps.at(-1)!.c > (t ? tdata(t).temperature.chilledMaxC : 5);
    });
    return { active, road, lateNow, deliveredToday, onTimePct: finished.length ? Math.round((onTime / finished.length) * 100) : null, openDisputes, codOut, warm, finished };
  }, [v, now]);

  const kpis: KpiItem[] = [
    { key: "active", label: L("شحنات شغالة", "Active shipments"), value: m.active.length, icon: <Truck />, hint: L(`${m.road.length} على الطريق`, `${m.road.length} on the road`) },
    { key: "late", label: L("متأخرة دلوقتي", "Late now"), value: m.lateNow.length, tone: m.lateNow.length ? "danger" : "ok", icon: <Clock /> },
    { key: "done", label: L("اتسلمت النهارده", "Delivered today"), value: m.deliveredToday.length, icon: <PackageCheck /> },
    { key: "ontime", label: L("في الميعاد (٣٠ يوم)", "On time (30 days)"), value: m.onTimePct === null ? "—" : `${m.onTimePct}%`, tone: m.onTimePct !== null && m.onTimePct < num(v.settings, "carriers.suspendOnTimePct") ? "warn" : "ok", hint: L(`${m.finished.length} شحنة`, `${m.finished.length} shipments`) },
    { key: "cod", label: L("تحصيل عند الاستلام مع الشركات", "COD held by carriers"), value: money(m.codOut.reduce((a, c) => a + c.amount, 0)), tone: m.codOut.some((c) => c.overdue) ? "warn" : "neutral", icon: <HandCoins /> },
  ];

  const alerts: Alert[] = [
    ...m.warm.map((s): Alert => ({ id: `w:${s.id}`, tone: "danger", icon: <Thermometer />, title: L(`${s.code}: الحرارة عالية`, `${s.code}: too warm`), body: `${sdata(s).temps.at(-1)!.c}° · ${sdata(s).supplier.name} → ${sdata(s).dropoff.name}`, to: `/logistics/shipments/${s.id}` })),
    ...m.lateNow.map((s): Alert => ({ id: `l:${s.id}`, tone: "warn", icon: <Clock />, title: L(`${s.code}: هتتأخر عن الميعاد`, `${s.code}: will miss the window`), body: L(`الميعاد لحد ${hm(sdata(s).window.to)} · الوصول المتوقع ${hm(sdata(s).eta)}`, `Window until ${hm(sdata(s).window.to)} · ETA ${hm(sdata(s).eta)}`), to: `/logistics/shipments/${s.id}` })),
    ...m.codOut.filter((c) => c.overdue).map((c): Alert => ({ id: `c:${c.shipmentId}`, tone: "warn", icon: <HandCoins />, title: L(`${c.code}: فلوس التحصيل متأخرة`, `${c.code}: COD overdue`), body: L(`${money(c.amount)} من ${c.daysOut} يوم`, `${money(c.amount)} for ${c.daysOut} days`), to: "/logistics/money" })),
    ...m.openDisputes.map((d): Alert => ({ id: `d:${d.id}`, tone: "info", icon: <Gavel />, title: L(`شكوى ${d.code} على ${ddata(d).shipmentCode}`, `Dispute ${d.code} on ${ddata(d).shipmentCode}`), body: L(`الرد مطلوب قبل ${hm(ddata(d).responseDueAt)} · ${money(ddata(d).claim)}`, `Reply due ${hm(ddata(d).responseDueAt)} · ${money(ddata(d).claim)}`), to: "/logistics/terms" })),
  ];

  // a carrier sees its coverage under its trucks (and the map fits both); others see the trucks only
  const zones: Zone[] = useMemo(() => {
    if (v.perspective !== "carrier") return [];
    const seen = new Map<string, Zone>();
    for (const id of v.myCarrierIds) { const c = v.carrierById.get(id); if (c) for (const z of zonesServed(cdata(c))) seen.set(z.id, z); }
    return [...seen.values()];
  }, [v.perspective, v.myCarrierIds, v.carrierById]);

  const upcoming = [...m.active].sort((a, b) => sdata(a).window.from.localeCompare(sdata(b).window.from)).slice(0, 8);

  return (
    <div className="space-y-4">
      <KpiStrip items={kpis} cols={5} />
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card className="min-w-0">
          <CardHeader icon={<MapPinned />} title={L("على الطريق دلوقتي", "On the road now")} subtitle={L("الشاحنة على مسارها، والخط المتقطع للباقي لحد المطعم", "Each truck on its trail; dashed is what is left to the restaurant")} />
          <div className="px-5 pb-5">
            {m.road.length || zones.length ? <ShipMap rows={m.road} zones={zones} selectedId={sel} onSelect={setSel} className="h-80" /> : <EmptyState compact icon={<Truck />} title={L("مفيش عربيات على الطريق", "Nothing on the road")} />}
          </div>
        </Card>
        <Card className="min-w-0">
          <CardHeader icon={<AlertTriangle />} title={L("محتاج انتباه", "Needs attention")} subtitle={L("حرارة، تأخير، تحصيل، شكاوى", "Temperature, delays, COD, disputes")} />
          <ul className="max-h-80 space-y-2 overflow-y-auto px-5 pb-5">
            {alerts.length ? alerts.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => nav(a.to)} className="flex w-full items-start gap-3 rounded-xl border border-line p-3 text-start hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary">
                  <span className={a.tone === "danger" ? "text-danger [&_svg]:size-5" : a.tone === "warn" ? "text-warn [&_svg]:size-5" : "text-info [&_svg]:size-5"}>{a.icon}</span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{a.title}</span>
                    <span className="block truncate text-[13px] text-muted">{a.body}</span>
                  </span>
                </button>
              </li>
            )) : <EmptyState compact icon={<PackageCheck />} title={L("كله تمام", "All good")} body={L("مفيش تأخير ولا حرارة عالية ولا شكاوى مفتوحة.", "No delays, warm loads or open disputes.")} />}
          </ul>
        </Card>
      </div>
      <Card>
        <CardHeader icon={<Clock />} title={L("الجاي", "Coming up")} action={<Button size="sm" variant="ghost" onClick={() => nav("/logistics/shipments")}>{L("كل الشحنات", "All shipments")}</Button>} />
        <ul className="divide-y divide-line px-5 pb-3">
          {upcoming.map((s: LgxDoc) => {
            const d = sdata(s);
            return (
              <li key={s.id}>
                <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-3 text-start" onClick={() => nav(`/logistics/shipments/${s.id}`)}>
                  <span className="num w-20 font-semibold text-ink">{s.code}</span>
                  <span className="min-w-0 flex-1 truncate">{d.supplier.name} → {d.dropoff.name}</span>
                  <span className="num text-[13px] text-muted">{hm(d.window.from)}–{hm(d.window.to)}</span>
                  <span className="text-[13px] text-muted">{s.carrierId ? loc(v.carrierById.get(s.carrierId) ? (v.carrierById.get(s.carrierId)!.data as { name: { ar: string; en: string } }).name : null) : L("بدون شركة", "No carrier")}</span>
                  <StatusBadge status={s.status} size="sm" />
                </button>
              </li>
            );
          })}
          {!upcoming.length ? <li className="py-6 text-center text-muted">{L("مفيش شحنات جاية.", "Nothing coming up.")}</li> : null}
        </ul>
      </Card>
    </div>
  );
}
