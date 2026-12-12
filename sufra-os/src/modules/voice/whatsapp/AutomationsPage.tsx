/**
 * /messages/automations — WhatsApp conversation settings (spec headline 4 + 5 settings): number strategy (central /
 * own / both), routing & SLA, auto-tags, quick replies, orders & bookings by WhatsApp, automated messages (booking
 * confirmation, order ready, driver on the way, review ask, supplier & market), opt-out words and analytics.
 * Shows «needs owner setup: WHATSAPP_*» from GET /api/whatsapp-send and a live preview of what the automations would
 * send now (and why not). Sending goes through the messaging team's MessagingService.
 */
import { useEffect, useMemo, useState } from "react";
import { Bot, Hash, Plus, Save, Send, ShieldAlert, Trash2, Zap } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import type { ConversationSettings, NumberMode, QuickReply, RoutingMode } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, EmptyState, Input, Segmented, Switch, Textarea, useToast } from "@/ui";
import { useMessagingService } from "@/modules/messaging/useMessaging";
import { decide, routeSender, SKIP_LABEL, waReadiness, type AutoEvent, type WaEnvStatus } from "../lib/waAutomations";
import { useVoiceSettings } from "../ui/useVoice";

type ServerStatus = { configured: boolean; platformDefault: boolean; storage: "supabase" | "none"; webhook: { verifyToken: boolean; appSecret: boolean } };

export default function AutomationsPage() {
  const { L, lang } = useT();
  const { toast } = useToast();
  const { can, staff } = useSession();
  const { conv, saveConversations, ready } = useVoiceSettings();
  const { svc, ms } = useMessagingService();
  const [s, setS] = useState<ConversationSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState<ServerStatus | null | "unreachable">(null);
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const consents = useLive("messagingConsents").data;
  const reservations = useLive("reservations", { where: { status: "confirmed" } }).data;
  const orders = useLive("orders").data;
  const customers = useLive("customers").data;
  const branches = useLive("branches").data;
  const members = useLive("memberships").data;

  useEffect(() => {
    if (ready && !s) setS(conv);
  }, [ready, conv, s]);
  useEffect(() => {
    let off = false;
    fetch("/api/whatsapp-send", { headers: { accept: "application/json" } })
      .then(async (r) => {
        const j = (await r.json()) as ServerStatus;
        if (!off) setServer(typeof j?.platformDefault === "boolean" ? j : "unreachable");
      })
      .catch(() => !off && setServer("unreachable"));
    return () => {
      off = true;
    };
  }, []);

  const env: WaEnvStatus | null = server && server !== "unreachable" ? { platformDefault: server.platformDefault, ownConnected: ms.mode === "cloud" || ms.mode === "bsp", webhook: server.webhook, storage: server.storage } : null;
  const now = useMemo(() => new Date(), []);

  // what the automations would do right now (last 24 h of events)
  const preview = useMemo(() => {
    if (!s) return [];
    const day = now.getTime() - 86_400_000;
    const phoneOf = (customerId: string | null) => customers.find((c) => c.id === customerId)?.phone ?? "";
    const nameOf = (customerId: string | null) => customers.find((c) => c.id === customerId)?.name ?? "";
    const evs: AutoEvent[] = [];
    for (const r of reservations.filter((x) => Date.parse(x.startsAt) >= now.getTime()).slice(0, 10))
      evs.push({ kind: "booking_confirmed", key: r.id, phone: r.phone, name: r.name, party: r.party, startsAt: r.startsAt, branch: branches.find((b) => b.id === r.branchId)?.name.ar ?? "" });
    for (const o of orders.filter((x) => Date.parse(x.openedAt) >= day)) {
      if (o.status === "ready" && o.mode !== "dine_in") evs.push({ kind: "order_ready", key: o.id, phone: phoneOf(o.customerId), name: nameOf(o.customerId), number: o.number, mode: o.mode });
      if (o.mode === "delivery" && o.deliveryStatus === "picked_up") evs.push({ kind: "driver_on_way", key: o.id, phone: phoneOf(o.customerId), name: nameOf(o.customerId), number: o.number, driver: members.find((m) => m.id === o.driverId)?.name ?? L("المندوب", "the driver"), etaMin: null });
      if (o.status === "closed" && o.customerId && o.closedAt) evs.push({ kind: "review_ask", key: o.id, phone: phoneOf(o.customerId), name: nameOf(o.customerId), number: o.number, total: 0, closedAt: o.closedAt, complained: false });
    }
    const consentOf = (phone: string) => consents.filter((c) => c.phone === phone).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.status;
    return evs.slice(0, 30).map((e) => decide(e, { now, cfg: s, consent: consentOf, sent }));
  }, [s, reservations, orders, customers, branches, members, consents, sent, now, L]);

  if (!can("messages.use")) return <EmptyState icon={<Bot />} title={L("مش متاح لدورك", "Not available for your role")} />;
  if (!s) return null;
  const edit = can("settings.edit");
  const dirty = JSON.stringify(s) !== JSON.stringify(conv);
  const set = (p: Partial<ConversationSettings>) => setS((x) => (x ? { ...x, ...p } : x));
  const sub = <K extends "sla" | "waOrders" | "waBookings" | "automations" | "analytics">(k: K, p: Partial<ConversationSettings[K]>) => setS((x) => (x ? { ...x, [k]: { ...x[k], ...p } } : x));
  const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || lo));
  const needs = waReadiness(s.numberMode, env);

  const save = async () => {
    setBusy(true);
    try {
      await saveConversations(s);
      toast({ title: L("اتحفظ", "Saved"), tone: "success" });
    } finally {
      setBusy(false);
    }
  };

  const sendNow = async (d: (typeof preview)[number]) => {
    try {
      const m = await svc((url) => window.open(url, "_blank", "noopener,noreferrer")).send({ to: d.event.phone, text: d.text, lang: "ar", transactional: d.category === "utility", dedupeKey: `${d.event.kind}:${d.event.key}`, sentBy: staff?.id ?? null });
      setSent((x) => new Set(x).add(`${d.event.kind}:${d.event.key}`));
      toast({ title: m.status === "skipped" ? L("ماتبعتتش", "Skipped") : L("اتبعتت", "Sent"), description: m.error ?? undefined, tone: m.status === "skipped" ? "warn" : "success" });
    } catch {
      toast({ title: L("ماتبعتتش", "Not sent"), tone: "error" });
    }
  };

  const setReply = (i: number, p: Partial<QuickReply>) => set({ quickReplies: s.quickReplies.map((q, j) => (j === i ? { ...q, ...p } : q)) });

  return (
    <div className="grid gap-4 pb-20">
      <Card>
        <CardHeader icon={<Hash />} title={L("رقم الواتساب", "WhatsApp number")} subtitle={L("رقم سُفرة الرئيسي، رقمك الخاص، أو الاتنين", "Sufra's central number, your own, or both")} action={edit ? <Button size="sm" icon={<Save />} loading={busy} disabled={!dirty} onClick={() => void save()}>{L("احفظ", "Save")}</Button> : null} />
        <div className="grid gap-3 p-4">
          <Segmented<NumberMode> label={L("الرقم", "Number")} value={s.numberMode} onChange={(numberMode) => set({ numberMode })} options={[{ value: "both", label: L("الاتنين (افتراضي)", "Both (default)") }, { value: "central", label: L("الرئيسي بس", "Central only") }, { value: "own", label: L("رقمي بس", "My own only") }]} />
          <p className="text-[13px] text-muted">
            {L("رسايل الخدمة هتطلع من:", "Service messages go from:")} <Badge tone="info">{env ? routeSender(s.numberMode, env, "service") : "click_to_chat"}</Badge> · {L("الموردين:", "Suppliers:")} <Badge tone="info">{env ? routeSender(s.numberMode, env, "supplier") : "click_to_chat"}</Badge>
          </p>
          {needs.length ? (
            <div className="grid gap-1 rounded-2xl border border-warn/50 bg-warn-soft p-3 text-[13px]">
              <p className="flex items-center gap-2 font-bold">
                <ShieldAlert className="size-4" /> {L("وضع تجريبي — الرسايل بتتبعت بالضغط (wa.me) لحد ما يتظبط:", "Demo mode — messages go by tap (wa.me) until this is set up:")}
              </p>
              {needs.map((n) => (
                <code key={n} className="text-[12px]" dir="ltr">
                  needs owner setup: {n}
                </code>
              ))}
              {server === "unreachable" ? <p className="text-muted">{L("الـ API بيشتغل على Vercel بس (مش في npm run dev).", "The API runs on Vercel only (not in npm run dev).")}</p> : null}
            </div>
          ) : (
            <Badge tone="ok" dot>{L("واتساب جاهز", "WhatsApp ready")}</Badge>
          )}
        </div>
      </Card>

      <fieldset disabled={!edit} className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={L("التوزيع ووقت الرد", "Routing & response time")} />
          <div className="grid gap-3 p-4">
            <Segmented<RoutingMode> label={L("التوزيع", "Routing")} size="sm" value={s.routing} onChange={(routing) => set({ routing })} options={[{ value: "least_busy", label: L("الأقل شغل", "Least busy") }, { value: "round_robin", label: L("بالدور", "Round robin") }, { value: "manual", label: L("يدوي", "Manual") }]} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label={L("أقصى محادثات للموظف", "Max open per agent")} type="number" value={s.maxOpenPerAgent} onChange={(e) => set({ maxOpenPerAgent: num(e.target.value, 1, 100) })} />
              <Input label={L("أول رد خلال (دقيقة)", "First reply within (min)")} type="number" value={s.sla.firstResponseMin} onChange={(e) => sub("sla", { firstResponseMin: num(e.target.value, 1, 1440) })} />
              <Input label={L("الحل خلال (دقيقة)", "Resolve within (min)")} type="number" value={s.sla.resolutionMin} onChange={(e) => sub("sla", { resolutionMin: num(e.target.value, 5, 10080) })} />
              <Input label={L("تحذير عند (%)", "Warn at (%)")} type="number" value={s.sla.warnPct} onChange={(e) => sub("sla", { warnPct: num(e.target.value, 10, 99) })} />
              <Input label={L("ساعات العمل من", "Business hours from")} type="time" value={s.sla.hours.from} onChange={(e) => sub("sla", { hours: { ...s.sla.hours, from: e.target.value } })} />
              <Input label={L("لحد", "Until")} type="time" value={s.sla.hours.to} onChange={(e) => sub("sla", { hours: { ...s.sla.hours, to: e.target.value } })} />
            </div>
            <Switch checked={s.sla.businessHoursOnly} onChange={(businessHoursOnly) => sub("sla", { businessHoursOnly })} label={L("الوقت يتحسب في ساعات العمل بس", "Count only business hours")} />
            <Switch checked={s.autoTags} onChange={(autoTags) => set({ autoTags })} label={L("تصنيف أوتوماتيك (طلب، حجز، شكوى…)", "Auto-tag (order, booking, complaint…)")} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Zap />} title={L("الطلبات والحجوزات من واتساب", "Orders & bookings from WhatsApp")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.waOrders.enabled} onChange={(enabled) => sub("waOrders", { enabled })} label={L("افهم الطلبات من الرسايل", "Read orders from messages")} />
            <Switch checked={s.waOrders.sendToKitchen} onChange={(sendToKitchen) => sub("waOrders", { sendToKitchen })} label={L("ابعت للمطبخ على طول بعد التأكيد", "Send to the kitchen right after confirming")} />
            <Switch checked={s.waBookings.enabled} onChange={(enabled) => sub("waBookings", { enabled })} label={L("افهم طلبات الحجز", "Read booking requests")} />
            <Input label={L("كلمات إلغاء الاشتراك", "Opt-out words")} value={s.optOutKeywords.join("، ")} onChange={(e) => set({ optOutKeywords: e.target.value.split(/[،,]/).map((x) => x.trim()).filter(Boolean).slice(0, 20) })} hint={L("STOP و«وقف» شغالين دايمًا", "STOP and «وقف» always work")} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Bot />} title={L("رسايل أوتوماتيك", "Automated messages")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.automations.bookingConfirm} onChange={(bookingConfirm) => sub("automations", { bookingConfirm })} label={L("تأكيد الحجز", "Booking confirmation")} />
            <Switch checked={s.automations.orderReady} onChange={(orderReady) => sub("automations", { orderReady })} label={L("الطلب جاهز", "Order ready")} />
            <Switch checked={s.automations.driverOnWay} onChange={(driverOnWay) => sub("automations", { driverOnWay })} label={L("المندوب في الطريق", "Driver on the way")} />
            <Switch checked={s.automations.reviewAsk} onChange={(reviewAsk) => sub("automations", { reviewAsk })} label={L("طلب تقييم (للي وافقوا بس)", "Review request (opted-in only)")} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label={L("التقييم بعد (دقيقة)", "Review after (min)")} type="number" value={s.automations.reviewDelayMin} onChange={(e) => sub("automations", { reviewDelayMin: num(e.target.value, 10, 4320) })} />
              <Input label={L("حد أدنى للفاتورة", "Minimum bill")} type="number" value={s.automations.reviewMinTotal} onChange={(e) => sub("automations", { reviewMinTotal: num(e.target.value, 0, 100000) })} />
            </div>
            <Switch checked={s.automations.supplierNotify} onChange={(supplierNotify) => sub("automations", { supplierNotify })} label={L("إشعارات الموردين والسوق", "Supplier & market notifications")} />
          </div>
        </Card>

        <Card>
          <CardHeader title={L("التحليلات", "Analytics")} />
          <div className="grid gap-3 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label={L("هدف أول رد (ثانية)", "First-reply target (s)")} type="number" value={s.analytics.responseTargetSec} onChange={(e) => sub("analytics", { responseTargetSec: num(e.target.value, 30, 86400) })} />
              <Input label={L("نافذة التحويل لطلب (ساعة)", "Conversion window (h)")} type="number" value={s.analytics.conversionWindowHours} onChange={(e) => sub("analytics", { conversionWindowHours: num(e.target.value, 1, 168) })} />
              <Input label={L("عدد أكتر الأسئلة", "Top questions")} type="number" value={s.analytics.topQuestions} onChange={(e) => sub("analytics", { topQuestions: num(e.target.value, 3, 30) })} />
              <Input label={L("أقل عدد للترتيب", "Minimum for ranking")} type="number" value={s.analytics.minForRanking} onChange={(e) => sub("analytics", { minForRanking: num(e.target.value, 1, 100) })} />
            </div>
            <Switch checked={s.analytics.sentimentEnabled} onChange={(sentimentEnabled) => sub("analytics", { sentimentEnabled })} label={L("قياس المزاج", "Sentiment")} />
            <Switch checked={s.analytics.alertOnNegative} onChange={(alertOnNegative) => sub("analytics", { alertOnNegative })} label={L("نبّه المدير لما عميل يزعل", "Alert the manager on a negative chat")} />
            <Switch checked={s.analytics.excludeAutomated} onChange={(excludeAutomated) => sub("analytics", { excludeAutomated })} label={L("الرد الأوتوماتيك مش بيتحسب رد", "Automated replies don't count as replies")} />
            <Switch checked={s.analytics.branchCompare} onChange={(branchCompare) => sub("analytics", { branchCompare })} label={L("مقارنة الفروع", "Branch comparison")} />
            <Switch checked={s.analytics.businessHoursOnly} onChange={(businessHoursOnly) => sub("analytics", { businessHoursOnly })} label={L("احسب ساعات العمل بس", "Business hours only")} />
            <Switch checked={s.analytics.export} onChange={(v) => sub("analytics", { export: v })} label={L("تصدير CSV", "CSV export")} />
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader icon={<Zap />} title={L("ردود سريعة", "Quick replies")} subtitle={L("{name} اسم العميل · {menu} لينك المنيو", "{name} customer name · {menu} menu link")} action={<Button size="sm" variant="outline" icon={<Plus />} onClick={() => set({ quickReplies: [...s.quickReplies, { id: `qr-${Date.now().toString(36)}`, title: L("رد جديد", "New reply"), body: "", lang }].slice(0, 40) })}>{L("ضيف", "Add")}</Button>} />
          <div className="grid gap-3 p-4 md:grid-cols-2">
            {s.quickReplies.map((q, i) => (
              <div key={q.id} className="grid gap-2 rounded-2xl border border-line p-3">
                <div className="flex gap-2">
                  <Input size="sm" wrapClassName="flex-1" aria-label={L("العنوان", "Title")} value={q.title} onChange={(e) => setReply(i, { title: e.target.value.slice(0, 40) })} />
                  <Segmented size="sm" label={L("اللغة", "Language")} value={q.lang} onChange={(v) => setReply(i, { lang: v })} options={[{ value: "ar", label: "ع" }, { value: "en", label: "EN" }]} />
                  <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label={L("امسح", "Delete")} onClick={() => set({ quickReplies: s.quickReplies.filter((_, j) => j !== i) })} />
                </div>
                <Textarea rows={2} aria-label={L("النص", "Text")} value={q.body} onChange={(e) => setReply(i, { body: e.target.value.slice(0, 1000) })} />
              </div>
            ))}
          </div>
        </Card>
      </fieldset>

      <Card>
        <CardHeader icon={<Send />} title={L("هيتبعت إيه دلوقتي؟", "What would send now?")} subtitle={L("آخر ٢٤ ساعة: كل رسالة أوتوماتيك وليه اتبعتت أو لأ", "Last 24 h: every automated message and why it would or wouldn't send")} />
        {preview.length ? (
          <ul className="divide-y divide-line">
            {preview.map((d) => (
              <li key={`${d.event.kind}:${d.event.key}`} className="flex flex-wrap items-center gap-2 p-3 text-[14px]">
                <Badge tone={d.send ? "ok" : "neutral"}>{d.event.kind}</Badge>
                <span className="min-w-0 flex-1 truncate">{d.text}</span>
                {d.send ? (
                  <Button size="sm" variant="soft" icon={<Send />} onClick={() => void sendNow(d)}>
                    {L("ابعت", "Send")}
                  </Button>
                ) : (
                  <Badge tone="warn">{L(SKIP_LABEL[d.reason!].ar, SKIP_LABEL[d.reason!].en)}</Badge>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact icon={<Bot />} title={L("مفيش أحداث في آخر ٢٤ ساعة", "No events in the last 24 h")} />
        )}
      </Card>
    </div>
  );
}
