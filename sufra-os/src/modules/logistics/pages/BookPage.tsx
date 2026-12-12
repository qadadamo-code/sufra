import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, PackagePlus, Plus, Snowflake, Star, Truck } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, EmptyState, Input, Select, SignaturePad, Switch, useToast } from "@/ui";
import type { DeliveryMode, LgxDoc, Quote, ServiceLevel, ShipmentData } from "@/data/logisticsTypes";
import { loadOf, roadKm, BLOCK_REASON } from "../lib/pricing";
import { CLASS_LABEL, modeOptions, vehicleClass } from "../lib/modes";
import { isChilled, problemText } from "../lib/lifecycle";
import { VEHICLES } from "@/data/logisticsTypes";
import { acceptTerms, bookShipment, cdata, createShipmentFromSource, LgxError, missingAcceptances, quotesFor, sdata, tdata, termsFor } from "../ops";
import { useFmt } from "../ui";
import { useActor } from "./ShipmentsPage";
import type { LgxView } from "../useLgx";

const SERVICE: Record<ServiceLevel, [string, string]> = { express_2h: ["خلال ساعتين", "Within 2 hours"], same_day: ["نفس اليوم", "Same day"], next_day: ["اليوم اللي بعده", "Next day"], scheduled: ["في ميعاد محدد", "Scheduled"] };

export default function BookPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { hm, money } = useFmt();
  const nav = useNavigate();
  const { id } = useParams();
  const drafts = v.shipments.filter((s) => s.status === "draft" || s.status === "failed");
  const sel = (id && v.shipments.find((s) => s.id === id)) || null;
  const [creating, setCreating] = useState(false);

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <Card className="min-w-0 self-start">
        <CardHeader icon={<PackagePlus />} title={L("طلبات مستنية توصيل", "Orders waiting for delivery")} subtitle={L("من السوق أو تحويل مخزن أو يدوي", "From the market, a stock transfer or manual")} action={<Button size="sm" variant="ghost" icon={<Plus />} onClick={() => setCreating(true)}>{L("جديدة", "New")}</Button>} />
        <ul className="space-y-2 px-4 pb-4">
          {drafts.map((s) => {
            const d = sdata(s);
            return (
              <li key={s.id}>
                <button type="button" onClick={() => nav(`/logistics/book/${s.id}`)} className={`w-full rounded-xl border p-3 text-start transition-colors ${sel?.id === s.id ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2"}`}>
                  <div className="flex items-center justify-between gap-2"><span className="num font-semibold">{s.code}</span>{s.status === "failed" ? <Badge tone="warn" size="sm">{L("إعادة حجز", "Rebook")}</Badge> : isChilled(d) ? <Snowflake className="size-4 text-info" /> : null}</div>
                  <div className="truncate text-[14px]">{d.dropoff.name}</div>
                  <div className="num text-[12.5px] text-muted">{hm(d.window.from)}–{hm(d.window.to)} · {money(d.value)}</div>
                </button>
              </li>
            );
          })}
          {!drafts.length ? <li><EmptyState compact icon={<CheckCircle2 />} title={L("كل الطلبات اتحجزلها", "Everything is booked")} /></li> : null}
        </ul>
      </Card>
      <div className="min-w-0">
        {creating ? <NewShipment v={v} onDone={(row) => { setCreating(false); if (row) nav(`/logistics/book/${row.id}`); }} /> : sel ? <Booker key={sel.id} v={v} s={sel} /> : <EmptyState icon={<Truck />} title={L("اختار طلب", "Pick an order")} body={L("اختار التوصيل: بعربيتك، أو بشركة شحن من شركاء سُفرة (قارن الأسعار)، أو المطعم يستلم من عندك.", "Choose: your own vehicle, a Sufra partner carrier (compare quotes), or the restaurant picks up.")} />}
      </div>
    </div>
  );
}

function Booker({ v, s }: { v: LgxView; s: LgxDoc }) {
  const { L, lang } = useT();
  const { money, loc, time } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const nav = useNavigate();
  const d = sdata(s);
  const [service, setService] = useState<ServiceLevel>(d.service);
  const [showBlocked, setShowBlocked] = useState(false);
  const load = loadOf(d.items);
  const km = roadKm(d.pickup, d.dropoff);
  const cls = vehicleClass(load, km, d.value, v.settings);
  const fleets = v.carriers.filter((c) => cdata(c).kind === "supplier_fleet" && cdata(c).ownerSupplierId === d.supplier.id);
  const fleetFits = fleets.some((f) => cdata(f).vehicles.some((x) => VEHICLES[x.type].kg >= load.kg && (load.chilledM3 === 0 || VEHICLES[x.type].chilledM3 >= load.chilledM3)));
  const opts = modeOptions(v.settings, { supplierHasFleet: fleets.length > 0, fleetFits, restaurantAllowsPickup: true });
  const [mode, setMode] = useState<DeliveryMode>(opts.find((o) => o.mode === d.mode && o.allowed)?.mode ?? "carrier");
  const at = new Date(d.pickupWindow.from);
  const quotes = useMemo(() => quotesFor({ ...d, service } as ShipmentData, v.carriers, v.stats, at, { includeBlocked: showBlocked, settings: v.settings }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.id, service, showBlocked, v.carriers.length]);
  const [pick, setPick] = useState<Quote | null>(null);
  const chosen = pick ?? quotes.find((q) => !q.blocked) ?? null;
  const carrier = chosen ? v.carrierById.get(chosen.carrierId) ?? null : null;
  const terms = termsFor(chosen?.carrierId ?? null, v.terms);
  const myParty = v.perspective === "supplier" ? "supplier" : null;
  const missing = mode === "carrier" && terms ? missingAcceptances(d, chosen?.carrierId ?? null, terms, v.acceptances) : [];
  const [agree, setAgree] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [fleetId, setFleetId] = useState(fleets[0]?.id ?? "");
  const fleet = fleets.find((f) => f.id === fleetId) ?? null;
  const [driverId, setDriverId] = useState(fleet ? cdata(fleet).drivers[0]?.id ?? "" : "");
  const [busy, setBusy] = useState(false);
  const best = quotes.filter((q) => !q.blocked);
  const cheapest = best.length ? Math.min(...best.map((q) => q.total)) : 0;
  const fastest = best.length ? Math.min(...best.map((q) => q.etaHours)) : 0;

  const book = async () => {
    setBusy(true);
    try {
      if (mode === "carrier" && missing.includes("supplier") && myParty && terms) {
        await acceptTerms(db, terms, d.supplier, actor, sig ? "signature" : "checkbox", sig);
      }
      const acceptances = mode === "carrier" && missing.includes("supplier") ? [...v.acceptances, { data: { termsId: terms!.id, version: tdata(terms!).version, party: d.supplier } } as unknown as LgxDoc] : v.acceptances;
      if (mode === "carrier") await bookShipment(db, s.id, { mode: "carrier", quote: chosen!, carrier: carrier! }, { actor, settings: v.settings, terms: v.terms, acceptances });
      else if (mode === "self") {
        const fd = cdata(fleet!);
        const dr = fd.drivers.find((x) => x.id === driverId) ?? fd.drivers[0];
        await bookShipment(db, s.id, { mode: "self", fleet: fleet!, driverId: dr.id, vehicle: dr.vehicle }, { actor, settings: v.settings, terms: v.terms, acceptances: v.acceptances });
      } else await bookShipment(db, s.id, { mode: "restaurant_pickup" }, { actor, settings: v.settings, terms: v.terms, acceptances: v.acceptances });
      toast({ title: L(`${s.code} اتحجزت`, `${s.code} booked`), tone: "success" });
      nav(`/logistics/shipments/${s.id}`);
    } catch (e) {
      const m = (e as Error).message;
      toast({ title: m.startsWith("needs_acceptance") ? L("لازم كل الأطراف توافق على الشروط الأول", "Every party must accept the terms first") : e instanceof LgxError ? problemText(m, lang) : m, tone: "error" });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="num text-[17px] font-bold text-ink">{s.code}</span>
          <span className="text-muted">{d.supplier.name} → {d.dropoff.name}</span>
          <Badge tone="neutral" className="ms-auto">{L("مقترح", "Suggested")}: {loc(CLASS_LABEL[cls])}</Badge>
        </div>
        <p className="mt-1 text-[13px] tabular-nums text-muted">{L("الحمولة", "Load")} {Math.round(load.kg)} {L("كجم", "kg")} · {load.m3.toFixed(2)} م³ {load.chilledM3 ? `· ${L("مبرد", "chilled")} ${load.chilledM3.toFixed(2)} م³` : ""} · {km} {L("كم", "km")} · {L("التسليم", "Deliver")} {time(d.window.from)}</p>
      </Card>

      <fieldset className="grid gap-3 md:grid-cols-3">
        <legend className="mb-2 font-semibold text-ink">{L("هتوصّل إزاي؟", "How will it be delivered?")}</legend>
        {opts.map((o) => (
          <label key={o.mode} className={`block cursor-pointer rounded-xl border p-4 transition-colors ${!o.allowed ? "cursor-not-allowed opacity-60" : mode === o.mode ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2"}`}>
            <input type="radio" name="mode" className="sr-only" disabled={!o.allowed} checked={mode === o.mode} onChange={() => setMode(o.mode)} />
            <span className="block font-semibold text-ink">{loc(o.label)}</span>
            <span className="mt-1 block text-[13px] text-muted">{o.allowed ? loc(o.hint) : loc(o.why)}</span>
          </label>
        ))}
      </fieldset>

      {mode === "carrier" ? (
        <Card className="min-w-0">
          <CardHeader title={L("قارن العروض", "Compare quotes")} subtitle={L("السعر ٤٠٪ · السرعة ٢٥٪ · الالتزام بالمواعيد ٢٠٪ · التقييم ١٥٪", "Price 40% · speed 25% · on-time 20% · rating 15%")}
            action={<Select size="sm" aria-label={L("نوع الخدمة", "Service")} value={service} onChange={(e) => { setService(e.target.value as ServiceLevel); setPick(null); }} options={(Object.keys(SERVICE) as ServiceLevel[]).map((k) => ({ value: k, label: L(SERVICE[k][0], SERVICE[k][1]) }))} />} />
          <div className="space-y-2 px-4 pb-4">
            {quotes.map((q) => {
              const on = !q.blocked && chosen?.carrierId === q.carrierId;
              return (
                <label key={q.carrierId} className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border p-3 ${q.blocked ? "opacity-60" : "cursor-pointer"} ${on ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2"}`}>
                  <input type="radio" name="quote" className="size-4 accent-[var(--sf-primary)]" disabled={!!q.blocked} checked={on} onChange={() => setPick(q)} />
                  <span className="min-w-[160px] flex-1">
                    <span className="block font-semibold text-ink">{loc(q.carrierName)}</span>
                    <span className="text-[12.5px] text-muted">{q.blocked ? loc(BLOCK_REASON[q.blocked]) || q.blocked : `${L(cdata(v.carrierById.get(q.carrierId)!).kind === "chilled" ? "مبرد" : "عادي", cdata(v.carrierById.get(q.carrierId)!).kind === "chilled" ? "Chilled" : "Standard")} · ${q.vehicle} · ${q.km} ${L("كم", "km")}`}</span>
                  </span>
                  {!q.blocked ? (
                    <>
                      <span className="num text-[13px] text-muted"><Star className="me-0.5 inline size-3.5 text-brass" />{q.rating.toFixed(1)} · {q.onTimePct}%</span>
                      <span className="tabular-nums text-[13px]">{time(q.etaAt)}</span>
                      <span className="flex gap-1">{q.total === cheapest ? <Badge tone="ok" size="sm">{L("الأرخص", "Cheapest")}</Badge> : null}{q.etaHours === fastest ? <Badge tone="info" size="sm">{L("الأسرع", "Fastest")}</Badge> : null}</span>
                      <span className="num min-w-[90px] text-end text-[16px] font-bold text-ink">{money(q.total)}</span>
                    </>
                  ) : null}
                </label>
              );
            })}
            {!quotes.length ? <EmptyState compact icon={<Truck />} title={L("مفيش شركة بتغطي المشوار ده بالخدمة دي", "No carrier covers this trip with this service")} body={L("جرّب خدمة تانية أو وصّل بنفسك.", "Try another service level or deliver yourself.")} /> : null}
            <Switch checked={showBlocked} onChange={setShowBlocked} label={L("وريني الشركات اللي مش متاحة وليه", "Show unavailable carriers and why")} />
            {chosen ? (
              <div className="rounded-xl bg-surface-2 p-3 text-[13.5px]">
                <div className="mb-1 font-semibold text-ink">{L("تفاصيل السعر", "Price breakdown")}</div>
                {chosen.lines.map((l) => <div key={l.key} className="flex justify-between"><span>{loc(l.label)}</span><span className="num">{money(l.amount)}</span></div>)}
              </div>
            ) : null}
            {chosen && terms ? (
              <div className="rounded-xl border border-line p-3">
                <div className="font-semibold text-ink">{loc(tdata(terms).title)} · v{tdata(terms).version}</div>
                <p className="text-[13px] text-muted">{L(`غرامة التأخير بحد أقصى ${tdata(terms).late.capBpOfFreight / 100}% من النقل، التلف لحد ${money(tdata(terms).damage.maxPerShipment)}، الحرارة ${tdata(terms).temperature.chilledMaxC}° للمبرد.`, `Late penalty capped at ${tdata(terms).late.capBpOfFreight / 100}% of freight, damage up to ${money(tdata(terms).damage.maxPerShipment)}, chilled at ${tdata(terms).temperature.chilledMaxC}°.`)}</p>
                {missing.length ? (
                  <div className="mt-2 space-y-2">
                    <p className="text-[13px] text-warn">{L("لسه ماوافقش:", "Not accepted yet by:")} {missing.join("، ")}</p>
                    {missing.includes("supplier") && myParty ? (
                      <>
                        <label className="flex items-start gap-2 text-[14px]"><input type="checkbox" className="mt-1 size-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{L("قريت الشروط وموافق عليها باسم المورد", "I have read and accept the terms for the supplier")}</label>
                        <SignaturePad height={110} onChange={setSig} />
                      </>
                    ) : null}
                  </div>
                ) : <p className="mt-1 text-[13px] text-ok">{L("كل الأطراف موافقين على النسخة دي.", "Every party has accepted this version.")}</p>}
              </div>
            ) : null}
          </div>
        </Card>
      ) : mode === "self" ? (
        <Card className="space-y-3 p-4">
          <Select label={L("الأسطول", "Fleet")} value={fleetId} onChange={(e) => setFleetId(e.target.value)} options={fleets.map((f) => ({ value: f.id, label: loc(cdata(f).name) }))} />
          <Select label={L("السواق", "Driver")} value={driverId} onChange={(e) => setDriverId(e.target.value)} options={(fleet ? cdata(fleet).drivers : []).map((x) => ({ value: x.id, label: `${x.name} · ${x.vehicle} · ${x.plate}` }))} />
          <p className="text-[13px] text-muted">{L("السواق هيشوف المشوار في تطبيق السواق، والمطعم هيتابع التتبع وكود التسليم زي أي شحنة.", "The driver sees the job in the driver app; the restaurant tracks it with the same delivery code.")}</p>
        </Card>
      ) : (
        <Card className="p-4 text-[14px] text-muted">{L(`المطعم هيستلم من ${d.pickup.address}. هيوصله رسالة فيها الميعاد وكود الاستلام.`, `The restaurant picks up at ${d.pickup.address}. It gets a message with the time and the pickup code.`)}</Card>
      )}

      <div className="flex justify-end">
        <Button size="lg" loading={busy} disabled={(mode === "carrier" && (!chosen || (missing.includes("supplier") && (!myParty || !agree)) || missing.some((m) => m !== "supplier"))) || (mode === "self" && !fleet)} onClick={book}>
          {mode === "carrier" && chosen ? L(`احجز ${money(chosen.total)}`, `Book ${money(chosen.total)}`) : L("أكّد", "Confirm")}
        </Button>
      </div>
    </div>
  );
}

function NewShipment({ v, onDone }: { v: LgxView; onDone: (row: LgxDoc | null) => void }) {
  const { L } = useT();
  const db = useDb();
  const { toast } = useToast();
  const drops = useMemo(() => {
    const m = new Map<string, ShipmentData["dropoff"] & { rid: string; rname: string }>();
    for (const s of v.shipments) { const d = sdata(s); if (d.dropoff.branchId) m.set(d.dropoff.branchId, { ...d.dropoff, rid: d.restaurant.id, rname: d.restaurant.name ?? "" }); }
    return [...m.values()];
  }, [v.shipments]);
  const pickups = useMemo(() => {
    const m = new Map<string, ShipmentData["pickup"] & { sid: string }>();
    for (const s of v.shipments) { const d = sdata(s); if (d.supplier.kind === "supplier") m.set(d.supplier.id, { ...d.pickup, sid: d.supplier.id }); }
    return [...m.values()];
  }, [v.shipments]);
  const [to, setTo] = useState(drops[0]?.branchId ?? "");
  const [from, setFrom] = useState((v.perspective === "supplier" && v.partyId) || pickups[0]?.sid || "");
  const [item, setItem] = useState("");
  const [kg, setKg] = useState("50");
  const [value, setValue] = useState("2000");
  const [chilled, setChilled] = useState(false);
  const [hours, setHours] = useState("24");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const dp = drops.find((x) => x.branchId === to)!;
    const pk = pickups.find((x) => x.sid === from)!;
    setBusy(true);
    try {
      const start = new Date(Date.now() + Number(hours) * 3_600_000);
      start.setMinutes(0, 0, 0);
      const row = await createShipmentFromSource(db, {
        sourceType: "manual", supplier: { id: pk.sid, name: pk.name }, restaurant: { id: dp.rid, name: dp.rname }, branchId: dp.branchId ?? null,
        pickup: pk, dropoff: dp, window: { from: start.toISOString(), to: new Date(start.getTime() + 2 * 3_600_000).toISOString() },
        items: [{ name: item, qty: Number(kg), unit: "كجم", weightKg: Number(kg), chilled }], valueEgp: Number(value),
      });
      toast({ title: L(`${row.code} اتعملت`, `${row.code} created`), tone: "success" });
      onDone(row);
    } catch (e) { toast({ title: (e as Error).message, tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold text-ink">{L("شحنة يدوي", "Manual shipment")}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <Select label={L("من المورد", "From supplier")} value={from} onChange={(e) => setFrom(e.target.value)} options={pickups.map((p) => ({ value: p.sid, label: p.name }))} />
        <Select label={L("لفرع", "To branch")} value={to} onChange={(e) => setTo(e.target.value)} options={drops.map((x) => ({ value: x.branchId ?? "", label: x.name }))} />
        <Input label={L("الصنف", "Item")} value={item} onChange={(e) => setItem(e.target.value)} />
        <Input label={L("الوزن (كجم)", "Weight (kg)")} inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} />
        <Input label={L("القيمة (جنيه)", "Value (EGP)")} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        <Input label={L("بعد كام ساعة", "In how many hours")} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} />
      </div>
      <Switch checked={chilled} onChange={setChilled} label={L("محتاجة تبريد", "Needs chilling")} />
      <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => onDone(null)}>{L("إلغاء", "Cancel")}</Button><Button loading={busy} disabled={!item.trim() || !to || !from} onClick={save}>{L("اعمل الشحنة", "Create")}</Button></div>
    </Card>
  );
}

