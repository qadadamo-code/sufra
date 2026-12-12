/**
 * تطبيق السواق (موبايل): مشاويري، الخريطة، استلام الأصناف وقراءة الحرارة، الطريق مع الموقع، إثبات التسليم
 * (كود من المطعم + صورة + توقيع + حرارة + جوه نطاق العنوان)، وبلاغ مشكلة أو فشل التسليم.
 * Same pattern as the restaurant rider app (src/modules/cc/dispatch/DriverScreen.tsx): mx-auto max-w-lg, big buttons.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Camera, CheckCircle2, MapPin, Navigation, Package, Phone, Satellite, Snowflake, Thermometer, Truck } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, EmptyState, Input, OtpInput, Select, SignaturePad, Switch, Textarea, useToast } from "@/ui";
import type { LgxDoc, ShipIssue, ShipmentData, ShipmentStatus } from "@/data/logisticsTypes";
import { isChilled, problemText, STATUS_LABEL } from "../lib/lifecycle";
import { geofence } from "../lib/track";
import { flag, num } from "../lib/settings";
import { capturePod, cdata, failShipment, LgxError, moveShipment, pickupCheck, pushGps, reportIssue, sdata, tdata, termsFor, addTemperature } from "../ops";
import { StatusBadge, useFmt } from "../ui";
import { useActor } from "./ShipmentsPage";
import type { LgxView } from "../useLgx";

const navUrl = (p: { lat: number; lng: number }) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;

export default function DriverApp({ v }: { v: LgxView }) {
  const { L } = useT();
  const { staff } = useSession();
  const { hm } = useFmt();
  // the driver's own jobs; the carrier office (no driver row) sees all of its company's jobs
  const myDriverIds = v.carriers.flatMap((c) => cdata(c).drivers.filter((d) => d.memberId && d.memberId === staff?.id).map((d) => d.id));
  const isOffice = myDriverIds.length === 0;
  const jobs = v.shipments.filter((s) => {
    const d = sdata(s);
    if (!["assigned", "at_pickup", "picked_up", "in_transit", "at_dropoff"].includes(s.status)) return false;
    if (v.perspective === "platform") return true;
    return isOffice ? !!s.carrierId && v.myCarrierIds.includes(s.carrierId) : !!d.driver && myDriverIds.includes(d.driver.id);
  }).sort((a, b) => sdata(a).window.from.localeCompare(sdata(b).window.from));
  const [openId, setOpenId] = useState<string | null>(null);
  const job = jobs.find((j) => j.id === openId) ?? null;

  return (
    <div className="mx-auto max-w-lg space-y-3 p-3 pb-24">
      <header className="flex items-center gap-2">
        {job ? <Button variant="ghost" size="sm" icon={<ArrowRight className="rtl:rotate-0 ltr:rotate-180" />} onClick={() => setOpenId(null)}>{L("مشاويري", "My jobs")}</Button> : <Link to="/logistics" className="text-[13px] text-muted hover:underline">{L("الشحن", "Logistics")}</Link>}
        <h1 className="ms-auto text-[17px] font-bold text-ink">{staff?.name ?? L("السواق", "Driver")}</h1>
      </header>
      {job ? <Job v={v} s={job} /> : jobs.length ? (
        <ul className="space-y-2">
          {jobs.map((s) => {
            const d = sdata(s);
            return (
              <li key={s.id}>
                <Card interactive className="p-4" onClick={() => setOpenId(s.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(s.id); }}>
                  <div className="flex items-center justify-between gap-2"><span className="num text-[17px] font-bold">{s.code}</span><StatusBadge status={s.status} size="sm" /></div>
                  <div className="mt-1 text-[15px]"><Package className="me-1 inline size-4 text-muted" />{d.pickup.name}</div>
                  <div className="text-[15px]"><MapPin className="me-1 inline size-4 text-primary" />{d.dropoff.name}</div>
                  <div className="mt-1 flex items-center gap-2 text-[13px] tabular-nums text-muted">{L("التسليم", "Deliver")} {hm(d.window.from)}–{hm(d.window.to)}{isChilled(d) ? <Badge size="sm" tone="info" icon={<Snowflake />}>{L("مبرد", "Chilled")}</Badge> : null}{isOffice && d.driver ? ` · ${d.driver.name}` : ""}</div>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : <EmptyState icon={<Truck />} title={L("مفيش مشاوير دلوقتي", "No jobs right now")} body={L("أول ما شركتك تسندلك شحنة هتظهر هنا.", "Jobs show up here as soon as your company assigns you one.")} />}
    </div>
  );
}

function Job({ v, s }: { v: LgxView; s: LgxDoc }) {
  const { L, lang } = useT();
  const { hm, loc, money } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const d: ShipmentData = sdata(s);
  const termsDoc = (d.termsId && v.terms.find((t) => t.id === d.termsId)) || termsFor(s.carrierId, v.terms);
  const limit = termsDoc ? tdata(termsDoc).temperature.chilledMaxC : 5;
  const chilled = isChilled(d);
  const [busy, setBusy] = useState(false);
  const [fix, setFix] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsState, setGps] = useState<"off" | "on" | "denied">("off");
  const onRoad = ["picked_up", "in_transit", "at_dropoff"].includes(s.status);
  const lastSent = useRef(0);

  // GPS while on the road (every riders.gpsSec seconds)
  useEffect(() => {
    if (!onRoad || typeof navigator === "undefined" || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const at = { lat: p.coords.latitude, lng: p.coords.longitude };
        setFix(at); setGps("on");
        if (Date.now() - lastSent.current > num(v.settings, "riders.gpsSec") * 1000) { lastSent.current = Date.now(); void pushGps(db, s.id, at); }
      },
      () => setGps("denied"),
      { enableHighAccuracy: true, maximumAge: 10_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [onRoad, s.id, db, v.settings]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast({ title: ok, tone: "success" }); } catch (e) { toast({ title: e instanceof LgxError ? problemText(e.message, lang) : (e as Error).message, tone: "error" }); } finally { setBusy(false); }
  };
  const target = ["assigned", "at_pickup"].includes(s.status) ? d.pickup : d.dropoff;
  const here = fix ?? d.trail.at(-1) ?? null;

  return (
    <div className="space-y-3">
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2"><span className="num text-[20px] font-bold">{s.code}</span><StatusBadge status={s.status} /></div>
        <div className="mt-2 text-[15px] font-semibold">{["assigned", "at_pickup"].includes(s.status) ? L("روح استلم من", "Pick up at") : L("سلّم في", "Deliver to")}: {target.name}</div>
        <div className="text-[14px] text-muted">{target.address}</div>
        <div className="mt-1 text-[13px] tabular-nums text-muted">{["assigned", "at_pickup"].includes(s.status) ? `${hm(d.pickupWindow.from)}–${hm(d.pickupWindow.to)}` : `${hm(d.window.from)}–${hm(d.window.to)}`}{d.cod ? ` · ${L("حصّل", "Collect")} ${money(d.cod.amount)}` : ""}</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a href={navUrl(target)} target="_blank" rel="noopener" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-white"><Navigation className="size-5" />{L("الخريطة", "Navigate")}</a>
          <a href={`tel:${target.phone}`} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line font-semibold text-ink"><Phone className="size-5" />{L("اتصل", "Call")}</a>
        </div>
        {onRoad ? <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-muted"><Satellite className="size-3.5" />{gpsState === "on" ? L("الموقع شغال", "Sharing location") : gpsState === "denied" ? L("اسمح للموقع من إعدادات الموبايل", "Allow location in phone settings") : L("بيدور على الموقع…", "Finding location…")}</p> : null}
      </Card>

      {s.status === "assigned" ? <Button size="xl" block loading={busy} onClick={() => run(() => moveShipment(db, s.id, "at_pickup", actor, here ?? {}), L("وصلت المورد", "Arrived at the supplier"))}>{L("وصلت عند المورد", "I'm at the supplier")}</Button> : null}
      {s.status === "at_pickup" ? <PickupStep d={d} chilled={chilled} limit={limit} busy={busy} onDone={(picked, tempC, waited) => run(async () => { await pickupCheck(db, s.id, { picked, tempC, waitedMin: waited }, actor); await moveShipment(db, s.id, "picked_up", actor); }, L("استلمت البضاعة", "Goods picked up"))} /> : null}
      {s.status === "picked_up" ? <Button size="xl" block loading={busy} onClick={() => run(() => moveShipment(db, s.id, "in_transit", actor), L("على الطريق", "On the way"))}>{L("اتحركت", "I'm on my way")}</Button> : null}
      {s.status === "in_transit" ? (
        <>
          <Button size="xl" block loading={busy} onClick={() => run(() => moveShipment(db, s.id, "at_dropoff", actor, here ?? {}), L("وصلت", "Arrived"))}>{L("وصلت عند المطعم", "I'm at the restaurant")}</Button>
          {chilled ? <TempQuick limit={limit} onSave={(c) => run(() => addTemperature(db, s.id, c, actor), L("القراءة اتسجلت", "Reading saved"))} /> : null}
        </>
      ) : null}
      {s.status === "at_dropoff" ? <PodStep v={v} d={d} chilled={chilled} limit={limit} here={here} busy={busy} onDone={(pod, received, waited) => run(() => capturePod(db, s.id, pod, { received, waitedMin: waited, codCollected: !!d.cod }, actor), L("اتسلمت. شكراً!", "Delivered. Thanks!"))} /> : null}

      <IssueBox onReport={(kind, note) => run(() => reportIssue(db, s.id, { kind, note }, actor), L("البلاغ اتبعت", "Issue reported"))}
        canFail={["in_transit", "at_dropoff", "at_pickup"].includes(s.status)}
        onFail={(reason, note) => run(() => failShipment(db, s.id, reason, note, actor), L("اتسجل إن التسليم فشل", "Marked as failed"))} />
      <p className="text-center text-[12px] text-muted">{loc(STATUS_LABEL[s.status as ShipmentStatus])} · {d.items.length} {L("صنف", "items")}</p>
    </div>
  );
}

function PickupStep({ d, chilled, limit, busy, onDone }: { d: ShipmentData; chilled: boolean; limit: number; busy: boolean; onDone: (picked: Record<number, number>, tempC: number | null, waited: number) => void }) {
  const { L } = useT();
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(d.items.map((it, i) => [i, it.qty])));
  const [temp, setTemp] = useState("");
  const [waited, setWaited] = useState("0");
  const t = temp === "" ? null : Number(temp);
  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold text-ink">{L("راجع الأصناف قبل ما تشيل", "Check the items before loading")}</h2>
      <ul className="space-y-2">
        {d.items.map((it, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-[15px]">{it.name}{it.chilled || it.frozen ? <Snowflake className="ms-1 inline size-4 text-info" /> : null}</span>
            <Input aria-label={L(`كمية ${it.name}`, `Qty of ${it.name}`)} inputMode="decimal" className="w-24 text-center" value={String(qty[i])} onChange={(e) => setQty((q) => ({ ...q, [i]: Number(e.target.value) || 0 }))} end={<span className="text-[12px] text-muted">/{it.qty}</span>} />
          </li>
        ))}
      </ul>
      {chilled ? <Input label={L("حرارة الصندوق عند الاستلام °م", "Load temperature at pickup °C")} inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value)} error={t !== null && t > limit ? L(`أعلى من ${limit}°! ماتستلمش`, `Above ${limit}°! Do not load`) : undefined} /> : null}
      <Input label={L("استنيت كام دقيقة عند المورد", "Minutes you waited at the supplier")} inputMode="numeric" value={waited} onChange={(e) => setWaited(e.target.value)} />
      <Button size="xl" block loading={busy} disabled={chilled && (t === null || t > limit)} onClick={() => onDone(qty, t, Number(waited) || 0)}>{L("استلمت وشلت", "Loaded")}</Button>
    </Card>
  );
}

function TempQuick({ limit, onSave }: { limit: number; onSave: (c: number) => void }) {
  const { L } = useT();
  const [t, setT] = useState("");
  return (
    <Card className="flex items-end gap-2 p-3">
      <Input wrapClassName="flex-1" label={<span className="inline-flex items-center gap-1"><Thermometer className="size-4" />{L(`قراءة حرارة (الحد ${limit}°)`, `Temperature reading (limit ${limit}°)`)}</span>} inputMode="decimal" value={t} onChange={(e) => setT(e.target.value)} />
      <Button disabled={t === "" || Number.isNaN(Number(t))} onClick={() => { onSave(Number(t)); setT(""); }}>{L("سجّل", "Save")}</Button>
    </Card>
  );
}

function PodStep({ v, d, chilled, limit, here, busy, onDone }: { v: LgxView; d: ShipmentData; chilled: boolean; limit: number; here: { lat: number; lng: number } | null; busy: boolean; onDone: (pod: Parameters<typeof capturePod>[2], received: Record<number, number>, waited: number) => void }) {
  const { L } = useT();
  const [otp, setOtp] = useState("");
  const [name, setName] = useState("");
  const [temp, setTemp] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const [damaged, setDamaged] = useState(false);
  const [waited, setWaited] = useState("0");
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(d.items.map((it, i) => [i, it.pickedQty ?? it.qty])));
  const fence = geofence(here, d.dropoff, num(v.settings, "pod.geofenceM"));
  const needOtp = flag(v.settings, "pod.requireOtp");
  const needPhoto = flag(v.settings, "pod.requirePhoto");
  const needSig = flag(v.settings, "pod.requireSignature");
  const otpOk = otp === d.otp;
  const t = temp === "" ? null : Number(temp);
  const missing = [
    needOtp && !otpOk ? L("الكود", "the code") : null,
    needPhoto && !photo ? L("الصورة", "the photo") : null,
    needSig && !sig ? L("التوقيع", "the signature") : null,
    !name.trim() ? L("اسم المستلم", "receiver's name") : null,
    chilled && t === null ? L("الحرارة", "the temperature") : null,
  ].filter(Boolean);
  const onFile = (f: File | undefined) => {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      // shrink to keep the row small
      const img = new Image();
      img.onload = () => { const c = document.createElement("canvas"); const k = Math.min(1, 640 / img.width); c.width = img.width * k; c.height = img.height * k; c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height); setPhoto(c.toDataURL("image/jpeg", 0.7)); };
      img.src = String(r.result);
    };
    r.readAsDataURL(f);
  };
  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold text-ink">{L("إثبات التسليم", "Proof of delivery")}</h2>
      <div className={`rounded-lg p-2 text-[13px] ${fence.inside ? "bg-ok-soft text-ink" : "bg-warn-soft text-ink"}`}>
        <MapPin className="me-1 inline size-4" />{fence.distanceM === null ? L("مش عارف موقعك", "Location unknown") : fence.inside ? L(`انت عند العنوان (${fence.distanceM} م)`, `At the address (${fence.distanceM} m)`) : L(`انت بعيد ${fence.distanceM} م عن العنوان`, `${fence.distanceM} m from the address`)}
      </div>
      <ul className="space-y-2">
        {d.items.map((it, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-[15px]">{it.name}</span>
            <Input aria-label={L(`المستلم من ${it.name}`, `Received of ${it.name}`)} inputMode="decimal" className="w-24 text-center" value={String(qty[i])} onChange={(e) => setQty((q) => ({ ...q, [i]: Number(e.target.value) || 0 }))} end={<span className="text-[12px] text-muted">/{it.pickedQty ?? it.qty}</span>} />
          </li>
        ))}
      </ul>
      <div>
        <p className="mb-1 text-[14px] font-medium">{L("كود التسليم من المطعم", "Delivery code from the restaurant")}</p>
        <OtpInput length={4} value={otp} onChange={setOtp} invalid={otp.length === 4 && !otpOk} label={L("كود التسليم", "Delivery code")} />
      </div>
      <Input label={L("اسم اللي استلم", "Received by")} value={name} onChange={(e) => setName(e.target.value)} />
      {chilled ? <Input label={L("الحرارة عند التسليم °م", "Temperature at delivery °C")} inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value)} hint={t !== null && t > limit ? L(`أعلى من ${limit}° — هيتسجل كسر سلسلة تبريد`, `Above ${limit}° — recorded as a cold-chain break`) : undefined} /> : null}
      <label className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-line text-[15px] font-semibold">
        <Camera className="size-5" />{photo ? L("غيّر الصورة", "Retake photo") : L("صوّر البضاعة", "Photo of the goods")}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      </label>
      {photo ? <img src={photo} alt={L("صورة التسليم", "Delivery photo")} className="max-h-40 rounded-lg border border-line" /> : null}
      <div><p className="mb-1 text-[14px] font-medium">{L("توقيع المستلم", "Receiver's signature")}</p><SignaturePad height={130} onChange={setSig} /></div>
      <Switch checked={damaged} onChange={setDamaged} label={L("فيه تلف ظاهر", "Visible damage")} />
      <Input label={L("استنيت كام دقيقة", "Minutes waited")} inputMode="numeric" value={waited} onChange={(e) => setWaited(e.target.value)} />
      {missing.length ? <p className="text-[13px] text-warn">{L("ناقص:", "Missing:")} {missing.join("، ")}</p> : null}
      <Button size="xl" block loading={busy} disabled={missing.length > 0} icon={<CheckCircle2 />}
        onClick={() => onDone({ receivedBy: name, photo, signature: sig, otpOk, tempC: t, lat: here?.lat ?? null, lng: here?.lng ?? null, distanceM: fence.distanceM, damaged }, qty, Number(waited) || 0)}>{L("سلّمت", "Delivered")}</Button>
    </Card>
  );
}

function IssueBox({ onReport, onFail, canFail }: { onReport: (k: ShipIssue["kind"], note: string) => void; onFail: (r: NonNullable<ShipmentData["failReason"]>, note: string) => void; canFail: boolean }) {
  const { L } = useT();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ShipIssue["kind"]>("traffic");
  const [note, setNote] = useState("");
  const [fail, setFail] = useState<NonNullable<ShipmentData["failReason"]>>("restaurant_closed");
  const K: Record<ShipIssue["kind"], [string, string]> = { traffic: ["زحمة", "Traffic"], vehicle: ["عطل في العربية", "Vehicle problem"], address: ["العنوان", "Address"], closed: ["المكان مقفول", "Closed"], damage: ["تلف", "Damage"], temperature: ["الحرارة", "Temperature"], short: ["ناقص", "Short"], other: ["حاجة تانية", "Other"] };
  const F: Record<NonNullable<ShipmentData["failReason"]>, [string, string]> = { restaurant_closed: ["المطعم مقفول", "Restaurant closed"], supplier_not_ready: ["المورد مش جاهز", "Supplier not ready"], carrier_no_show: ["الناقل محضرش", "Carrier no-show"], refused: ["رفضوا الاستلام", "Refused"], address: ["العنوان غلط", "Wrong address"], vehicle: ["العربية عطلت", "Vehicle broke down"], other: ["حاجة تانية", "Other"] };
  if (!open) return <Button variant="ghost" block icon={<AlertTriangle />} onClick={() => setOpen(true)}>{L("بلّغ عن مشكلة", "Report a problem")}</Button>;
  return (
    <Card className="space-y-3 p-4">
      <Select label={L("المشكلة", "Problem")} value={kind} onChange={(e) => setKind(e.target.value as ShipIssue["kind"])} options={(Object.keys(K) as ShipIssue["kind"][]).map((k) => ({ value: k, label: L(K[k][0], K[k][1]) }))} />
      <Textarea label={L("التفاصيل", "Details")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2"><Button disabled={!note.trim()} onClick={() => { onReport(kind, note); setOpen(false); setNote(""); }}>{L("ابعت", "Send")}</Button><Button variant="ghost" onClick={() => setOpen(false)}>{L("إلغاء", "Cancel")}</Button></div>
      {canFail ? (
        <div className="space-y-2 border-t border-line pt-3">
          <Select label={L("التسليم فشل بسبب", "Delivery failed because")} value={fail} onChange={(e) => setFail(e.target.value as typeof fail)} options={(Object.keys(F) as (keyof typeof F)[]).map((k) => ({ value: k, label: L(F[k][0], F[k][1]) }))} />
          <Button variant="danger-soft" block disabled={!note.trim()} onClick={() => onFail(fail, note)}>{L("التسليم فشل", "Delivery failed")}</Button>
        </div>
      ) : null}
    </Card>
  );
}
