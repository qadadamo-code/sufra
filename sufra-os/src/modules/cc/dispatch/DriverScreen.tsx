/**
 * شاشة المندوب (Saqr 2026-12-02): طلباته بس، الموقع بيتبعت طول ما الشاشة مفتوحة، «استلمت» من الفرع و«سلمت» عند الزبون
 * في حدود المسافة اللي في اعدادات التشغيل > التوصيل، والاتصال وواتساب والخريطة. اللاسلكي من الزرار الأصفر.
 */
import { useState } from "react";
import { Bike, CheckCircle2, MapPin, Navigation, Package, Phone, MessageCircle, Satellite } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useSession } from "@/auth/session";
import { formatMoney, type Units } from "@/lib/money";
import { Badge, Button, Card, EmptyState, useToast } from "@/ui";
import { useRiderGps } from "@/modules/delivery/useRiderGps";
import { driverOf } from "../finance/delivery";
import { canAt, customerPoint, metersBetween } from "./rules";
import { STAGE_LABEL, useDispatch, type DRow } from "./useDispatch";
import { deliver, navUrl, pickUp, waUrl } from "./ops";

const GPS_TEXT = { off: "الموقع مقفول", waiting: "بيدور على الموقع…", sharing: "الموقع شغال", denied: "اسمح للموقع من إعدادات الموبايل", unavailable: "الموقع مش متاح على الجهاز ده" } as const;

export default function DriverScreen() {
  const db = useDb();
  const { staff } = useSession();
  const { toast } = useToast();
  const { rows, drivers, rules, shop } = useDispatch();
  const me = drivers.find((d) => staff && driverOf(d).memberId === staff.id) ?? null;
  const mine = me ? rows.filter((r) => r.o.driverId === me.id && r.stage !== "new") : [];
  const active = mine.filter((r) => r.stage !== "delivered").sort((a, b) => a.o.openedAt.localeCompare(b.o.openedAt));
  const done = mine.filter((r) => r.stage === "delivered");
  const onRoad = active.some((r) => r.stage === "road");
  const gps = useRiderGps(db, me && staff ? staff.id : null, !!me, onRoad || active.some((r) => r.stage === "pass"));
  const fix = gps.last ? { lat: gps.last.lat, lng: gps.last.lng, accuracy: gps.last.accuracy } : null;
  const [busy, setBusy] = useState("");

  if (!me)
    return (
      <div className="mx-auto max-w-lg p-4">
        <EmptyState icon={<Bike />} title="حسابك مش مربوط بمندوب" body="المدير يربطه من اعدادات التشغيل > التوصيل > المندوب > «حساب الدخول (شاشة المندوب)»." />
      </div>
    );

  const act = async (r: DRow, kind: "pickup" | "drop") => {
    const check = canAt(kind, rules, fix, kind === "pickup" ? shop : customerPoint(r.o));
    if (!check.ok) return toast({ tone: "error", title: kind === "pickup" ? "مش في الفرع" : "مش عند الزبون", description: check.reason });
    setBusy(r.o.id);
    try {
      await (kind === "pickup" ? pickUp(db, r.o) : deliver(db, r.o));
      toast({ tone: "success", title: kind === "pickup" ? "اتسجل الاستلام" : "اتسجل التسليم" });
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="mx-auto grid max-w-lg gap-3 p-3 pb-24">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-[20px] font-bold">{me.name}</h1>
          <p className="text-[13px] text-muted">النهارده: {done.length} اتسلم · {active.length} معاك</p>
        </div>
        <Badge tone={gps.state === "sharing" ? "ok" : gps.state === "waiting" ? "warn" : "danger"} dot pulse={gps.state === "sharing"} icon={<Satellite />}>{GPS_TEXT[gps.state]}</Badge>
      </div>
      {active.length ? active.map((r) => {
        const cp = customerPoint(r.o);
        const away = fix ? (r.stage === "road" ? (cp ? metersBetween(fix, cp) : null) : shop ? metersBetween(fix, shop) : null) : null;
        return (
          <Card key={r.o.id} className={r.late ? "grid gap-2.5 border-danger p-4" : "grid gap-2.5 p-4"}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[18px] font-bold">#{r.o.number}</span>
              <Badge tone={r.stage === "pass" ? "brass" : r.stage === "road" ? "info" : "neutral"}>{STAGE_LABEL[r.stage]}{r.stage !== "kitchen" ? ` · ${r.mins} د` : ""}</Badge>
            </div>
            <div className="grid gap-1 text-[14.5px]">
              <span className="font-semibold">{r.cust || "زبون"} {r.phone ? <span className="num text-muted" dir="ltr">{r.phone}</span> : null}</span>
              <span className="flex items-start gap-1.5"><MapPin className="mt-0.5 size-4 shrink-0 text-muted" />{[r.o.delivery?.address, r.o.delivery?.area].filter(Boolean).join(" · ") || "—"}</span>
              {r.o.delivery?.notes ? <span className="text-[13px] text-muted">{r.o.delivery.notes}</span> : null}
              <span className="flex flex-wrap gap-x-4 font-semibold"><span className="text-brass-text">التحصيل: <span className="num">{formatMoney(r.total as Units, { lang: "ar" })}</span></span><span>رسوم التوصيل: <span className="num">{formatMoney((r.o.deliveryFee ?? 0) as Units, { lang: "ar" })}</span></span></span>
              {away != null ? <span className="text-[12.5px] text-muted">{r.stage === "road" ? "بعيد عن الزبون" : "بعيد عن الفرع"} {away} متر</span> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {r.phone ? <a className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line px-3 text-[14px] font-semibold" href={`tel:${r.phone}`}><Phone className="size-4" />اتصال</a> : null}
              {r.phone ? <a className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line px-3 text-[14px] font-semibold" href={waUrl(r.phone)} target="_blank" rel="noreferrer"><MessageCircle className="size-4" />واتساب</a> : null}
              <a className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line px-3 text-[14px] font-semibold" href={navUrl(r.o)} target="_blank" rel="noreferrer"><Navigation className="size-4" />الخريطة</a>
            </div>
            {r.stage === "road" ? (
              <Button size="lg" block icon={<CheckCircle2 />} loading={busy === r.o.id} onClick={() => void act(r, "drop")}>سلمت</Button>
            ) : (
              <Button size="lg" block variant="brass" icon={<Package />} loading={busy === r.o.id} disabled={r.stage !== "pass"} onClick={() => void act(r, "pickup")}>{r.stage === "pass" ? "استلمت" : "لسه في المطبخ"}</Button>
            )}
          </Card>
        );
      }) : <EmptyState icon={<Bike />} title="مفيش طلبات معاك دلوقتي" body="أول ما المشرف أو الكاشير يحطلك طلب هيظهر هنا." />}
    </div>
  );
}
