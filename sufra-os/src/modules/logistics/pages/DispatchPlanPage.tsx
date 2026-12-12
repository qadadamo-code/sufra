import { useMemo, useState } from "react";
import { ArrowLeftRight, Boxes, Layers, Route as RouteIcon, Snowflake } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, EmptyState, Select, Switch, useToast } from "@/ui";
import { VEHICLE_TYPES, VEHICLES, type BackhaulData, type LgxDoc, type RouteData, type VehicleType } from "@/data/logisticsTypes";
import { DeliveryMap, type MapLine, type MapPin } from "@/modules/delivery/map/DeliveryMap";
import { consolidate, matchBackhaul, planRoute, type PlanStop } from "../lib/routing";
import { loadOf } from "../lib/pricing";
import { num } from "../lib/settings";
import { cdata, planDay, sdata, takeBackhaul } from "../ops";
import { useFmt } from "../ui";
import type { LgxView } from "../useLgx";

const VEH: Record<VehicleType, [string, string]> = { motorbike: ["موتوسيكل", "Motorbike"], car: ["عربية ملاكي", "Car"], van: ["فان", "Van"], chilled_van: ["فان مبرد", "Chilled van"], truck_1_5t: ["نقل ١٫٥ طن", "1.5 t truck"], truck_7t: ["نقل ٧ طن", "7 t truck"] };

export default function DispatchPlanPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { hm } = useFmt();
  const db = useDb();
  const { toast } = useToast();
  const vlabel = (t: VehicleType) => L(VEH[t][0], VEH[t][1]);
  // shipments still to be driven (not on the road yet)
  const open = v.shipments.filter((s) => ["draft", "booked", "assigned"].includes(s.status));
  const days = [...new Set(open.map((s) => sdata(s).window.from.slice(0, 10)))].sort();
  const [day, setDay] = useState(days[0] ?? new Date().toISOString().slice(0, 10));
  const [vehicle, setVehicle] = useState<VehicleType>("chilled_van");
  const [multi, setMulti] = useState(true);
  const todays = open.filter((s) => sdata(s).window.from.slice(0, 10) === day);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const chosen = todays.filter((s) => picked.size === 0 || picked.has(s.id));
  const start = chosen[0] ? { lat: sdata(chosen[0]).pickup.lat, lng: sdata(chosen[0]).pickup.lng } : { lat: 30.05, lng: 31.24 };
  const startAt = chosen.length ? new Date(Math.min(...chosen.map((s) => Date.parse(sdata(s).pickupWindow.from)))).toISOString() : new Date().toISOString();
  const serviceMin = num(v.settings, "dispatch.serviceMin");

  const plan = useMemo(() => {
    const stops: PlanStop[] = [];
    for (const s of chosen) {
      const d = sdata(s);
      const l = loadOf(d.items);
      if (multi) stops.push({ id: `${s.id}:p`, shipmentId: s.id, kind: "pickup", name: d.supplier.name ?? d.pickup.name, lat: d.pickup.lat, lng: d.pickup.lng, window: d.pickupWindow, serviceMin, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0 });
      stops.push({ id: `${s.id}:d`, shipmentId: s.id, kind: "drop", name: d.dropoff.name, lat: d.dropoff.lat, lng: d.dropoff.lng, window: d.window, serviceMin, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0 });
    }
    return planRoute(start, startAt, stops, vehicle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen.map((s) => s.id).join(","), vehicle, multi, serviceMin]);

  const loads = useMemo(() => consolidate(todays.map((s) => { const l = loadOf(sdata(s).items); return { id: s.id, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0 }; })), [todays]);
  const code = (id: string) => v.shipments.find((s) => s.id === id)?.code ?? id.slice(0, 6);

  const pins: MapPin[] = [{ id: "start", lat: start.lat, lng: start.lng, kind: "kitchen", tone: "muted", label: L("البداية", "Start") }, ...plan.stops.map((p, i): MapPin => ({ id: p.id, lat: p.lat, lng: p.lng, kind: p.kind === "pickup" ? "kitchen" : "door", text: String(i + 1), tone: p.late ? "danger" : p.kind === "pickup" ? "brass" : "primary" }))];
  const lines: MapLine[] = [{ id: "route", points: [start, ...plan.stops.map((p) => ({ lat: p.lat, lng: p.lng }))], color: "var(--sf-primary)" }];

  const save = async () => {
    const sup = v.perspective === "supplier" && v.partyId ? v.partyId : sdata(chosen[0]).supplier.id;
    const { row } = await planDay(db, { supplierId: sup, day, vehicle, carrierId: chosen[0].carrierId, driverName: sdata(chosen[0]).driver?.name ?? L("سواق", "Driver"), start, startAt, shipments: chosen, serviceMin, includePickups: multi });
    toast({ title: L(`المسار ${row.code} اتحفظ`, `Route ${row.code} saved`), tone: "success" });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select label={L("اليوم", "Day")} value={day} onChange={(e) => { setDay(e.target.value); setPicked(new Set()); }} options={(days.length ? days : [day]).map((d) => ({ value: d, label: d }))} />
        <Select label={L("العربية", "Vehicle")} value={vehicle} onChange={(e) => setVehicle(e.target.value as VehicleType)} options={VEHICLE_TYPES.map((t) => ({ value: t, label: `${vlabel(t)} · ${VEHICLES[t].kg} ${L("كجم", "kg")}` }))} />
        <Switch checked={multi} onChange={setMulti} label={L("لمّ من كذا مورد في نفس الرحلة", "Collect from several suppliers on one trip")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card className="min-w-0">
          <CardHeader icon={<RouteIcon />} title={L("ترتيب المشوار", "Stop order")} subtitle={L(`${plan.km} كم · ${Math.round(plan.minutes / 60 * 10) / 10} ساعة · أقصى حمولة ${Math.round(plan.maxKg)} كجم`, `${plan.km} km · ${Math.round(plan.minutes / 60 * 10) / 10} h · peak load ${Math.round(plan.maxKg)} kg`)}
            action={<Button size="sm" disabled={!chosen.length} onClick={save}>{L("احفظ المسار", "Save route")}</Button>} />
          <ol className="space-y-1.5 px-4 pb-4">
            {plan.stops.map((p, i) => (
              <li key={p.id} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
                <span className={`num grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white ${p.late ? "bg-danger" : p.kind === "pickup" ? "bg-brass" : "bg-primary"}`}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{p.kind === "pickup" ? L("استلام", "Pick up") : L("تسليم", "Drop")} · {p.name}</span>
                  <span className="num text-[12.5px] text-muted">{code(p.shipmentId)} · {L("الوصول", "arrive")} {hm(p.arriveAt)} · {L("الميعاد", "window")} {hm(p.window.from)}–{hm(p.window.to)}{p.waitMin ? ` · ${L("استنى", "wait")} ${p.waitMin}′` : ""}</span>
                </span>
                {p.late ? <Badge tone="danger" size="sm">+{p.lateMin}′</Badge> : null}
                {p.chilled ? <Snowflake className="size-4 text-info" aria-label={L("مبرد", "Chilled")} /> : null}
              </li>
            ))}
            {plan.unplanned.length ? <li className="text-[13px] text-warn">{L("مش هتلحق العربية دي:", "Does not fit this vehicle:")} {plan.unplanned.map(code).join("، ")}</li> : null}
            {!plan.stops.length ? <EmptyState compact icon={<RouteIcon />} title={L("مفيش شحنات في اليوم ده", "No shipments that day")} /> : null}
          </ol>
          <div className="border-t border-line px-4 py-3">
            <p className="mb-2 text-[13px] font-semibold text-muted">{L("الشحنات (سيبها كلها لو عايز الكل)", "Shipments (leave all off for all)")}</p>
            <div className="flex flex-wrap gap-1.5">
              {todays.map((s) => (
                <Button key={s.id} size="sm" variant={picked.has(s.id) ? "secondary" : "ghost"} aria-pressed={picked.has(s.id)} onClick={() => setPicked((x) => { const n = new Set(x); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })}>{s.code}</Button>
              ))}
            </div>
          </div>
        </Card>
        <div className="space-y-4">
          <DeliveryMap className="h-80 w-full overflow-hidden rounded-xl border border-line" ariaLabel={L("خريطة المسار", "Route map")} pins={pins} lines={lines} fitKey={plan.stops.map((p) => p.id).join(",") + vehicle} />
          <Card>
            <CardHeader icon={<Layers />} title={L("تجميع الحمولات", "Load consolidation")} subtitle={L(`${todays.length} شحنة في ${loads.loads.length} عربية`, `${todays.length} shipments in ${loads.loads.length} vehicles`)} />
            <ul className="space-y-1.5 px-4 pb-4 text-[14px]">
              {loads.loads.map((l, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2">
                  <span className="font-semibold">{vlabel(l.vehicle)} {l.chilled ? <Snowflake className="inline size-3.5 text-info" /> : null}</span>
                  <span className="num text-muted">{l.ids.map(code).join(" + ")}</span>
                  <span className="num">{l.kg} {L("كجم", "kg")} · {Math.round((l.kg / VEHICLES[l.vehicle].kg) * 100)}%</span>
                </li>
              ))}
              {loads.tooBig.length ? <li className="text-warn">{L("أكبر من أي عربية:", "Bigger than any vehicle:")} {loads.tooBig.map(code).join("، ")}</li> : null}
            </ul>
          </Card>
        </div>
      </div>
      <Backhauls v={v} hm={hm} />
      <SavedRoutes v={v} />
    </div>
  );
}

function Backhauls({ v, hm }: { v: LgxView; hm: (s: string | null) => string }) {
  const { L } = useT();
  const { loc } = useFmt();
  const db = useDb();
  const { toast } = useToast();
  const cands = v.shipments.filter((s) => ["draft", "booked"].includes(s.status)).map((s) => { const d = sdata(s); const l = loadOf(d.items); return { id: s.id, pickup: d.pickup, dropoff: d.dropoff, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0, window: d.window }; });
  if (!v.backhauls.length) return null;
  return (
    <Card>
      <CardHeader icon={<ArrowLeftRight />} title={L("رحلات راجعة فاضية", "Empty return trips (backhaul)")} subtitle={L("عربية رايحة فاضية؟ حمّلها شحنة في طريقها بخصم", "A truck going back empty? Load a shipment on its way, at a discount")} />
      <ul className="space-y-2 px-4 pb-4">
        {v.backhauls.map((b) => {
          const x = b.data as unknown as BackhaulData;
          const c = v.carrierById.get(x.carrierId);
          const m = matchBackhaul(x, cands, num(v.settings, "dispatch.backhaulKm"));
          return (
            <li key={b.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{x.from.label} → {x.to.label}</span>
                <Badge tone="brass" size="sm">-{x.discountBp / 100}%</Badge>
                <span className="text-[13px] text-muted">{c ? loc(cdata(c).name) : ""} · {x.freeKg} {L("كجم فاضي", "kg free")} · {hm(x.freeFrom)}–{hm(x.freeTo)}</span>
                <Badge tone={b.status === "matched" ? "ok" : "neutral"} size="sm" className="ms-auto">{b.status === "matched" ? L("اتحجزت", "Matched") : L("متاحة", "Open")}</Badge>
              </div>
              {m.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[13.5px]">
                  <span className="text-muted">{L("ينفع ياخد:", "Can take:")}</span>
                  {m.map((y) => <Badge key={y.id} tone="info" size="sm">{v.shipments.find((s) => s.id === y.id)?.code} · +{y.detourKm} {L("كم", "km")}</Badge>)}
                  {v.perspective === "platform" || v.perspective === "supplier" ? <Button size="sm" variant="secondary" onClick={async () => { await takeBackhaul(db, b, m.map((y) => y.id)); toast({ title: L("اتحجزت على الرحلة الراجعة", "Matched to the return trip"), tone: "success" }); }}>{L("احجزهم", "Take them")}</Button> : null}
                </div>
              ) : <p className="mt-1 text-[13px] text-muted">{L("مفيش شحنات على الطريق ده دلوقتي.", "No shipments on this lane right now.")}</p>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function SavedRoutes({ v }: { v: LgxView }) {
  const { L } = useT();
  const { hm } = useFmt();
  if (!v.routes.length) return null;
  return (
    <Card>
      <CardHeader icon={<Boxes />} title={L("المسارات المحفوظة", "Saved routes")} />
      <ul className="divide-y divide-line px-4 pb-3">
        {v.routes.map((r: LgxDoc) => {
          const x = r.data as unknown as RouteData;
          return (
            <li key={r.id} className="py-2.5 text-[14px]">
              <div className="flex flex-wrap items-center gap-2"><span className="num font-semibold">{r.code}</span><span>{x.driverName}</span><span className="text-muted">{x.day} · {x.km} {L("كم", "km")} · {x.stops.length} {L("وقفة", "stops")}</span></div>
              <div className="num mt-1 text-[12.5px] text-muted">{x.stops.map((s) => `${s.name} ${hm(s.arriveAt)}`).join(" ← ")}</div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
