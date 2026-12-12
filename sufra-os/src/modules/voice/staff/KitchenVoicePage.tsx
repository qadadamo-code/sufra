/**
 * Kitchen voice alerts (spec 3.5–3.7): late tickets and rush spoken aloud on the kitchen screen, repeated every
 * `repeatMin` minutes, silent in quiet hours, chime first when allowed. Browser voice only (works offline).
 * Leave this page open on the kitchen tablet; tap «شغّل» once so the browser lets it speak.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BellRing, Flame, Moon, Play, Timer, Volume2, VolumeX } from "lucide-react";
import { useBranch, useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, EmptyState, KpiStrip } from "@/ui";
import { inQuiet, kitchenAlerts, ticketAges, type KitchenAlert, type RushState } from "../lib/kitchenAlerts";
import { chime, speaker, ttsSupported } from "../ui/speech";
import { useVoiceSettings } from "../ui/useVoice";

export default function KitchenVoicePage() {
  const { L } = useT();
  const { can } = useSession();
  const branch = useBranch();
  const { voice, dialect } = useVoiceSettings();
  const orders = useLive("orders", { where: { status: ["open", "sent"] } }).data.filter((o) => !branch || o.branchId === branch.id);
  const ids = useMemo(() => orders.map((o) => o.id), [orders]);
  const items = useLive("orderItems", { where: { orderId: ids } }, { enabled: ids.length > 0 }).data;
  const [armed, setArmed] = useState(false);
  const [log, setLog] = useState<(KitchenAlert & { at: number })[]>([]);
  const [now, setNow] = useState(() => new Date());
  const spoken = useRef(new Set<string>());
  const rush = useRef<RushState>({ on: false });
  const cfg = { lateMin: voice.staff.lateMin, rushThreshold: voice.staff.rushThreshold, repeatMin: voice.staff.repeatMin, quietFrom: voice.staff.quietFrom, quietTo: voice.staff.quietTo };

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!voice.staff.kitchenAlerts) return;
    const kOrders = orders.map((o) => ({ id: o.id, number: o.number, status: o.status, branchId: o.branchId }));
    const kItems = items.map((i) => ({ orderId: i.orderId, status: i.status, firedAt: i.firedAt, readyAt: i.readyAt }));
    const r = kitchenAlerts(kOrders, kItems, now, cfg, dialect, spoken.current, rush.current);
    rush.current = r.rush;
    if (!r.alerts.length) return;
    r.alerts.forEach((a) => spoken.current.add(a.key));
    setLog((l) => [...r.alerts.map((a) => ({ ...a, at: Date.now() })), ...l].slice(0, 30));
    if (armed && ttsSupported()) {
      if (voice.staff.alertChime) chime();
      void speaker.speak({ key: "kitchen-alert", text: r.alerts.map((a) => a.text).join(" "), dialect, rate: voice.rate, provider: "browser" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, orders.length, items.length, armed, voice.staff.kitchenAlerts]);

  if (!can("kitchen.view")) return <EmptyState icon={<BellRing />} title={L("مش متاح لدورك", "Not available for your role")} />;
  if (!voice.staff.kitchenAlerts) return <EmptyState icon={<VolumeX />} title={L("تنبيهات المطبخ الصوتية مقفولة", "Kitchen voice alerts are off")} body={L("شغّلها من إعدادات الصوت.", "Turn them on in voice settings.")} />;

  const ages = ticketAges(orders.map((o) => ({ id: o.id, number: o.number, status: o.status })), items.map((i) => ({ orderId: i.orderId, status: i.status, firedAt: i.firedAt, readyAt: i.readyAt })), now.getTime());
  const late = ages.filter((a) => a.minutes >= voice.staff.lateMin);
  const quiet = inQuiet(now, voice.staff.quietFrom, voice.staff.quietTo);

  return (
    <div className="grid gap-4">
      <KpiStrip
        items={[
          { key: "open", label: L("تذاكر شغالة", "Active tickets"), value: ages.length, icon: <Timer /> },
          { key: "late", label: L(`متأخرة (+${voice.staff.lateMin} د)`, `Late (+${voice.staff.lateMin} min)`), value: late.length, tone: late.length ? "danger" : "ok", icon: <BellRing /> },
          { key: "rush", label: L("زحمة", "Rush"), value: rush.current.on ? L("أيوه", "Yes") : L("لأ", "No"), tone: rush.current.on ? "warn" : "neutral", icon: <Flame /> },
          { key: "quiet", label: L("ساعات هادية", "Quiet hours"), value: `${voice.staff.quietFrom}–${voice.staff.quietTo}`, tone: quiet ? "info" : "neutral", icon: <Moon /> },
        ]}
      />
      <Card>
        <CardHeader
          icon={<Volume2 />}
          title={L("التنبيهات الصوتية", "Voice alerts")}
          subtitle={quiet ? L("دلوقتي ساعات هادية: بنكتب التنبيه بس من غير صوت", "Quiet hours now: alerts are shown, not spoken") : armed ? L("شغالة — هنتكلم لما تذكرة تتأخر أو تيجي زحمة", "On — we'll speak when a ticket is late or a rush starts") : L("دوس «شغّل» مرة عشان المتصفح يسمح بالصوت", "Tap “Start” once so the browser allows sound")}
          action={
            armed ? (
              <Button variant="outline" size="sm" icon={<VolumeX />} onClick={() => (speaker.stop(), setArmed(false))}>
                {L("اسكت", "Mute")}
              </Button>
            ) : (
              <Button size="sm" icon={<Play />} onClick={() => (setArmed(true), chime(), void speaker.speak({ key: "kitchen-alert", text: L("التنبيهات الصوتية شغالة.", "Voice alerts are on."), dialect, rate: voice.rate, provider: "browser" }))}>
                {L("شغّل", "Start")}
              </Button>
            )
          }
        />
        {late.length ? (
          <ul className="grid gap-2 p-4">
            {late.map((a) => (
              <li key={a.order.id} className="flex items-center justify-between rounded-2xl border border-danger/40 bg-danger-soft p-3">
                <span className="font-bold">#{a.order.number}</span>
                <Badge tone="danger">{L(`${a.minutes} دقيقة`, `${a.minutes} min`)}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact icon={<Timer />} title={L("مفيش تذاكر متأخرة", "No late tickets")} body={L("كل حاجة في وقتها.", "Everything is on time.")} />
        )}
      </Card>
      {log.length ? (
        <Card>
          <CardHeader title={L("اللي اتقال", "What was said")} />
          <ol className="grid gap-1 p-4 text-[14px]">
            {log.map((a) => (
              <li key={a.key + a.at} className="flex justify-between gap-2">
                <span>{a.text}</span>
                <span className="num text-muted">{new Date(a.at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}
