/** Tracking for the restaurant and the supplier: live map, ETA, timeline, delivery code, temperature. */
import { useParams, Link } from "react-router-dom";
import { Clock, KeyRound, PackageSearch, Phone, Snowflake } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Badge, Card, EmptyState } from "@/ui";
import { isChilled } from "../lib/lifecycle";
import { sdata, tdata, termsFor } from "../ops";
import { ShipMap, StatusBadge, TempChart, Timeline, useFmt } from "../ui";
import type { LgxView } from "../useLgx";

export default function TrackPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { hm, time, loc } = useFmt();
  const { id } = useParams();
  const s = v.shipments.find((x) => x.id === id || x.code === id) ?? null;
  if (!s) return <div className="mx-auto max-w-2xl p-4"><EmptyState icon={<PackageSearch />} title={L("الشحنة مش موجودة", "Shipment not found")} body={L("أو مش من حقك تشوفها.", "Or you may not see it.")} /></div>;
  const d = sdata(s);
  const t = termsFor(s.carrierId, v.terms);
  const late = !d.deliveredAt && d.eta && Date.parse(d.eta) > Date.parse(d.window.to);
  const minsLeft = d.eta ? Math.max(0, Math.round((Date.parse(d.eta) - Date.now()) / 60_000)) : null;
  const showOtp = v.perspective === "restaurant" || v.perspective === "platform";
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-3 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/logistics/shipments" className="text-[13px] text-muted hover:underline">{L("الشحنات", "Shipments")}</Link>
        <h1 className="num text-[20px] font-bold text-ink">{s.code}</h1>
        <StatusBadge status={s.status} />
        {isChilled(d) ? <Badge tone="info" icon={<Snowflake />}>{L("مبرد", "Chilled")}</Badge> : null}
      </div>
      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div><div className="text-[12.5px] text-muted">{L("من", "From")}</div><div className="font-semibold">{d.pickup.name}</div></div>
          <div><div className="text-[12.5px] text-muted">{L("إلى", "To")}</div><div className="font-semibold">{d.dropoff.name}</div></div>
          <div>
            <div className="text-[12.5px] text-muted">{d.deliveredAt ? L("اتسلمت", "Delivered") : L("الوصول المتوقع", "Expected")}</div>
            <div className={`num text-[20px] font-bold ${late ? "text-danger" : "text-ink"}`}><Clock className="me-1 inline size-5" />{hm(d.deliveredAt ?? d.eta)}</div>
            {!d.deliveredAt && minsLeft !== null ? <div className="text-[12.5px] text-muted">{L(`كمان ${minsLeft} دقيقة · الميعاد لحد ${hm(d.window.to)}`, `in ${minsLeft} min · window until ${hm(d.window.to)}`)}</div> : null}
          </div>
        </div>
        {d.driver ? <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-[14px]"><span>{L("السواق", "Driver")}: <b>{d.driver.name}</b> · {d.driver.plate}</span><a href={`tel:${d.driver.phone}`} className="inline-flex items-center gap-1 font-semibold text-primary"><Phone className="size-4" />{L("اتصل", "Call")}</a>{d.quote ? <span className="text-muted">{loc(d.quote.carrierName)}</span> : null}</div> : null}
        {showOtp && !d.deliveredAt ? <div className="mt-3 flex items-center gap-2 rounded-xl bg-brass-soft p-3"><KeyRound className="size-5 text-brass-text" /><span>{L("ادّي الكود ده للسواق وقت الاستلام بس:", "Give this code to the driver only at hand-over:")}</span><span className="num ms-auto text-[22px] font-bold tracking-[0.3em]">{d.otp}</span></div> : null}
      </Card>
      <ShipMap rows={[s]} selectedId={s.id} className="h-72 md:h-96" fitKey={s.id} />
      <div className="grid gap-3 md:grid-cols-2">
        <Card className="p-4"><h2 className="mb-3 font-semibold">{L("المراحل", "Timeline")}</h2><Timeline s={d} /></Card>
        <div className="space-y-3">
          {isChilled(d) ? <Card className="p-4"><h2 className="mb-2 font-semibold">{L("الحرارة على الطريق", "Temperature on the way")}</h2><TempChart temps={d.temps} limit={t ? tdata(t).temperature.chilledMaxC : 5} /></Card> : null}
          <Card className="p-4">
            <h2 className="mb-2 font-semibold">{L("الأصناف", "Items")}</h2>
            <ul className="space-y-1 text-[14px]">{d.items.map((it, i) => <li key={i} className="flex justify-between gap-2"><span>{it.name}</span><span className="num text-muted">{it.receivedQty ?? it.pickedQty ?? it.qty} / {it.qty} {it.unit}</span></li>)}</ul>
            <p className="mt-2 text-[12.5px] text-muted">{L("الطلب اتعمل", "Ordered")} {time(d.events[0]?.at)}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
