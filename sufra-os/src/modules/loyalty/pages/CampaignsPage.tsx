import { useMemo, useState } from "react";
import { BellRing, Megaphone, Route, ShieldCheck, Users } from "lucide-react";
import { useSession } from "@/auth/session";
import type { AudienceDef, Channel, GrowthCampaign, MarketingSettings, TierId } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Input, Segmented, Switch, Textarea, useToast } from "@/ui";
import { BarList, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { campaignRoi, messageCost, needsOwnerApproval, renderText, resolveAudience, scheduleAt, transition, type ExcludeReason } from "../campaigns";
import { missingSetup } from "../settings";
import { sortedTiers } from "../tiers";
import { Kv, ReadOnlyNote, SetupChip, useMemberRows } from "../bits";

const CONFIGURED: ReadonlySet<string> = new Set();
const CH_ENV = { whatsapp: "whatsapp", sms: "sms", email: "email", push: "push" } as const;

const EXCL: Record<ExcludeReason, { ar: string; en: string }> = {
  no_consent: { ar: "من غير موافقة", en: "No consent" },
  unsubscribed: { ar: "لغى الاشتراك", en: "Unsubscribed" },
  freq_week: { ar: "وصل حد الأسبوع", en: "Weekly cap" },
  freq_month: { ar: "وصل حد الشهر", en: "Monthly cap" },
  too_soon: { ar: "اتبعتله من قريب", en: "Sent too recently" },
  channel_off: { ar: "القناة مقفولة", en: "Channel off" },
  blocked: { ar: "موقوف", en: "Blocked" },
  no_phone: { ar: "من غير موبايل", en: "No phone" },
};

const STATUS_TONE: Record<GrowthCampaign["status"], "neutral" | "warn" | "info" | "primary" | "ok" | "danger"> = { draft: "neutral", awaiting_owner: "warn", scheduled: "info", sending: "primary", sent: "ok", cancelled: "danger" };

export default function CampaignsPage() {
  const { L, lang, loc } = useT();
  const { can, role } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const rows = useMemberRows();
  const editable = can("marketing.manage");
  const m = state.settings.marketing;
  const money = (u: number) => formatMoney(u, { lang });
  const set = (x: Partial<MarketingSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, marketing: { ...s.settings.marketing, ...x } } }), { actor: "manager", action: "marketing.settings", detail: Object.keys(x).join(",") });

  // builder
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [aud, setAud] = useState<AudienceDef>({ tierIds: [], minVisits: null, lastVisitOlderThanDays: null, churnAbove: null });
  const [textA, setTextA] = useState(L("يا {name} عندك {points} نقطة — تعالى استخدمها النهارده", "{name}, you have {points} points — use them today"));
  const [textB, setTextB] = useState("");
  const [when, setWhen] = useState("");
  const now = new Date().toISOString();
  const facts = useMemo(() => rows.map((r) => ({ member: r.member, tierId: r.tierId, churn: r.churn.score })), [rows]);
  const preview = useMemo(() => resolveAudience(facts, aud, channel, state.sends, now, m), [facts, aud, channel, state.sends, m]); // eslint-disable-line react-hooks/exhaustive-deps
  const exclCounts = useMemo(() => {
    const c = new Map<ExcludeReason, number>();
    for (const e of preview.excluded) c.set(e.reason, (c.get(e.reason) ?? 0) + 1);
    return [...c.entries()];
  }, [preview]);
  const cost = messageCost(preview.eligible.length, channel, m);
  const approval = needsOwnerApproval(preview.eligible.length, m);
  const chEnv = missingSetup(CH_ENV[channel], CONFIGURED);
  const sample = preview.eligible[0];
  const sampleRow = sample ? rows.find((r) => r.member.id === sample.id) : undefined;

  const create = () => {
    const id = `cmp-${Date.now().toString(36)}`;
    const variants = textB.trim()
      ? [{ id: "A", label: "A", text: { ar: textA, en: textA }, share: 50 }, { id: "B", label: "B", text: { ar: textB, en: textB }, share: 50 }]
      : [{ id: "A", label: "A", text: { ar: textA, en: textA }, share: 100 }];
    const owner = role === "owner";
    const status = approval && !owner ? transition("draft", "submit") : transition("draft", "schedule");
    const c: GrowthCampaign = {
      id, restaurantId: state.restaurantId, name: name || L("حملة جديدة", "New campaign"), audience: aud, channel, variants, holdoutPct: m.holdoutPct,
      scheduleAt: scheduleAt(when ? new Date(when).toISOString() : now, m), sendTimeOpt: m.sendTimeOptimization, offerRewardId: null, status,
      stats: { targeted: preview.matched, sent: 0, excluded: preview.excluded.length, clicked: 0, converted: 0, revenue: 0, cost: 0, holdoutRevenue: 0, holdoutSize: 0 }, createdAt: now,
    };
    growthStore.update((s) => ({ ...s, campaigns: [c, ...s.campaigns] }), { actor: role ?? "manager", action: "campaign.create", detail: `${id} ${status}` });
    toast({ title: status === "awaiting_owner" ? L("مستنية موافقة المالك", "Waiting for owner approval") : L("الحملة اتجدولت", "Campaign scheduled"), tone: "success" });
  };
  const act = (c: GrowthCampaign, action: "approve" | "cancel") => {
    try {
      const to = transition(c.status, action);
      growthStore.update((s) => ({ ...s, campaigns: s.campaigns.map((x) => (x.id === c.id ? { ...x, status: to } : x)) }), { actor: role ?? "manager", action: `campaign.${action}`, detail: c.id });
    } catch {
      toast({ title: L("مينفعش", "Not allowed"), tone: "error" });
    }
  };
  const toggleTier = (t: TierId) => setAud((a) => ({ ...a, tierIds: a.tierIds.includes(t) ? a.tierIds.filter((x) => x !== t) : [...a.tierIds, t] }));

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Section title={L("حملة جديدة", "New campaign")} icon={<Megaphone />} action={<SetupChip env={chEnv} />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <Input label={L("اسم الحملة", "Name")} value={name} onChange={(e) => setName(e.target.value)} />
            <Segmented<Channel> label={L("القناة", "Channel")} value={channel} onChange={setChannel} options={[{ value: "whatsapp", label: L("واتساب", "WhatsApp") }, { value: "push", label: L("إشعار", "Push") }, { value: "sms", label: "SMS" }, { value: "email", label: L("إيميل", "Email") }]} />
            <div className="grid gap-2">
              <span className="text-[13px] font-semibold">{L("المستويات", "Tiers")}</span>
              <div className="flex flex-wrap gap-2">
                {sortedTiers(state.settings.tiers).map((t) => (
                  <button key={t.id} type="button" onClick={() => toggleTier(t.id)} aria-pressed={aud.tierIds.includes(t.id)} className={`rounded-full border px-3 py-1 text-[13px] font-semibold ${aud.tierIds.includes(t.id) ? "border-primary bg-primary/10 text-primary" : "border-line"}`}>{loc(t.name)}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <NumberInput label={L("زيارات على الأقل", "Min visits")} value={aud.minVisits ?? 0} onChange={(n) => setAud({ ...aud, minVisits: n > 0 ? Math.round(n) : null })} />
              <NumberInput label={L("غايب أكتر من", "Away more than")} suffix={L("يوم", "days")} value={aud.lastVisitOlderThanDays ?? 0} onChange={(n) => setAud({ ...aud, lastVisitOlderThanDays: n > 0 ? Math.round(n) : null })} />
              <NumberInput label={L("خطر غياب فوق", "Churn above")} value={aud.churnAbove ?? 0} onChange={(n) => setAud({ ...aud, churnAbove: n > 0 ? Math.round(n) : null })} />
            </div>
            <Textarea label={L("نسخة A", "Variant A")} value={textA} onChange={(e) => setTextA(e.target.value)} hint={L("متغيرات: {name} {points} {tier}", "Variables: {name} {points} {tier}")} />
            <Textarea label={L("نسخة B (اختياري — تجربة A/B)", "Variant B (optional — A/B test)")} value={textB} onChange={(e) => setTextB(e.target.value)} />
            <Input label={L("ميعاد الإرسال", "Send at")} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} hint={L(`ساعات الهدوء ${m.quietFrom}–${m.quietTo} بتتأجل تلقائي`, `Quiet hours ${m.quietFrom}–${m.quietTo} are skipped automatically`)} />
            <Button icon={<BellRing className="size-4" />} onClick={create} disabled={!textA.trim() || preview.eligible.length === 0}>
              {approval && role !== "owner" ? L("ابعت للمالك يوافق", "Send for owner approval") : L("جدول الحملة", "Schedule")}
            </Button>
          </fieldset>
        </Section>

        <Section title={L("الجمهور", "Audience")} icon={<Users />}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-surface-2 p-3"><p className="num text-[24px] font-bold">{preview.matched}</p><p className="text-[12px] text-muted">{L("مطابق", "Matched")}</p></div>
            <div className="rounded-2xl bg-surface-2 p-3"><p className="num text-[24px] font-bold text-ok">{preview.eligible.length}</p><p className="text-[12px] text-muted">{L("هيوصلهم", "Will receive")}</p></div>
            <div className="rounded-2xl bg-surface-2 p-3"><p className="num text-[24px] font-bold">{preview.excluded.length}</p><p className="text-[12px] text-muted">{L("مستبعد", "Excluded")}</p></div>
          </div>
          {exclCounts.length ? <div className="mt-3"><BarList rows={exclCounts.map(([r, n]) => ({ key: r, label: loc(EXCL[r]), value: n, tone: "warn" }))} /></div> : null}
          <div className="mt-3">
            <Kv k={L("تكلفة الرسائل", "Message cost")} v={money(cost)} />
            <Kv k={L("مجموعة مقارنة (مش هتتبعت)", "Holdout (not sent)")} v={`${m.holdoutPct}%`} />
            {approval ? <p className="mt-2 flex items-center gap-2 text-[13px]"><ShieldCheck className="size-4 text-warn" />{L(`أكتر من ${m.maxAudienceWithoutApproval} — محتاجة موافقة المالك`, `Over ${m.maxAudienceWithoutApproval} — needs owner approval`)}</p> : null}
          </div>
          {sample && sampleRow ? (
            <div className="mt-3 rounded-2xl border border-line p-3 text-[13.5px]">
              <p className="mb-1 text-[12px] text-muted">{L("معاينة", "Preview")}</p>
              <p className="whitespace-pre-wrap">{renderText(textA, { name: sample.name.split(" ")[0], points: sampleRow.restaurant.available, tier: loc(sampleRow.tier.name) })}</p>
            </div>
          ) : null}
        </Section>
      </div>

      <Section title={L("الحملات", "Campaigns")} icon={<Megaphone />}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead><tr className="text-muted"><th className="py-2 text-start font-medium">{L("الحملة", "Campaign")}</th><th className="text-start font-medium">{L("الحالة", "Status")}</th><th className="text-end font-medium">{L("اتبعت", "Sent")}</th><th className="text-end font-medium">{L("رجعوا", "Converted")}</th><th className="text-end font-medium">{L("إيراد إضافي", "Incremental")}</th><th className="text-end font-medium">ROI</th><th /></tr></thead>
            <tbody>
              {state.campaigns.map((c) => {
                const offer = state.rewards.find((r) => r.id === c.offerRewardId);
                const roi = campaignRoi(c, offer?.kind === "amount" ? offer.value * c.stats.converted : 0, m);
                return (
                  <tr key={c.id} className="border-t border-line">
                    <td className="py-2 font-semibold">{c.name}<span className="ms-2 text-[11.5px] text-muted">{c.channel}{c.variants.length > 1 ? " · A/B" : ""}</span></td>
                    <td><Badge size="sm" tone={STATUS_TONE[c.status]}>{c.status}</Badge></td>
                    <td className="num text-end">{c.stats.sent}</td>
                    <td className="num text-end">{c.stats.converted}</td>
                    <td className="num text-end">{c.stats.sent ? money(roi.incrementalRevenue) : "—"}</td>
                    <td className="num text-end">{c.stats.sent ? `${roi.roi.toFixed(1)}×` : "—"}</td>
                    <td className="text-end">
                      {c.status === "awaiting_owner" && role === "owner" ? <Button size="sm" onClick={() => act(c, "approve")}>{L("وافق", "Approve")}</Button> : null}
                      {editable && (c.status === "draft" || c.status === "scheduled" || c.status === "awaiting_owner") ? <Button size="sm" variant="ghost" onClick={() => act(c, "cancel")}>{L("إلغاء", "Cancel")}</Button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("رحلات تلقائية", "Automated journeys")} icon={<Route />}>
          <ul className="grid gap-2">
            {state.journeys.map((j) => (
              <li key={j.id} className="flex items-center gap-3 rounded-2xl border border-line p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{loc(j.name)}</p>
                  <p className="truncate text-[12.5px] text-muted">{loc(j.text)}</p>
                  <p className="num text-[12px] text-muted">{L(`اتبعت ${j.stats.sent} · رجع ${j.stats.converted} · ${money(j.stats.revenue)}`, `sent ${j.stats.sent} · converted ${j.stats.converted} · ${money(j.stats.revenue)}`)}</p>
                </div>
                <Switch checked={j.enabled} disabled={!editable} onChange={(v) => growthStore.update((s) => ({ ...s, journeys: s.journeys.map((x) => (x.id === j.id ? { ...x, enabled: v } : x)) }), { actor: "manager", action: "journey.toggle", detail: `${j.id}=${v}` })} label={L("شغالة", "On")} />
              </li>
            ))}
          </ul>
        </Section>

        <Section title={L("الموافقة والتكرار", "Consent & frequency")} icon={<ShieldCheck />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={L("أقصى/أسبوع", "Max / week")} value={m.maxPerWeek} onChange={(n) => set({ maxPerWeek: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("أقصى/شهر", "Max / month")} value={m.maxPerMonth} onChange={(n) => set({ maxPerMonth: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("أقل فاصل", "Min gap")} suffix={L("ساعة", "h")} value={m.minHoursBetween} onChange={(n) => set({ minHoursBetween: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("مجموعة مقارنة", "Holdout")} suffix="%" value={m.holdoutPct} onChange={(n) => set({ holdoutPct: Math.max(0, Math.min(50, Math.round(n))) })} />
              <NumberInput label={L("نافذة الإسناد", "Attribution window")} suffix={L("يوم", "days")} value={m.attributionWindowDays} onChange={(n) => set({ attributionWindowDays: Math.max(1, Math.round(n)) })} />
              <NumberInput label={L("رجّع الغايب بعد", "Win-back after")} suffix={L("يوم", "days")} value={m.winbackDays} onChange={(n) => set({ winbackDays: Math.max(7, Math.round(n)) })} />
              <NumberInput label={L("موافقة المالك فوق", "Owner approval above")} value={m.maxAudienceWithoutApproval} onChange={(n) => set({ maxAudienceWithoutApproval: Math.max(1, Math.round(n)) })} />
              <NumberInput label={L("هامش الربح", "Gross margin")} suffix="%" value={m.grossMarginPct} onChange={(n) => set({ grossMarginPct: Math.max(0, Math.min(100, Math.round(n))) })} />
            </div>
            <Segmented<MarketingSettings["winnerMetric"]> label={L("الفايز في A/B على أساس", "A/B winner by")} value={m.winnerMetric} onChange={(v) => set({ winnerMetric: v })} options={[{ value: "redemptions", label: L("استخدام", "Redemptions") }, { value: "revenue", label: L("إيراد", "Revenue") }, { value: "clicks", label: L("ضغطات", "Clicks") }]} />
            <Switch checked={m.consentRequired} onChange={(v) => set({ consentRequired: v })} label={L("لازم موافقة الضيف", "Require guest consent")} description={L("قانون حماية البيانات المصري ١٥١/٢٠٢٠", "Egypt data protection law 151/2020")} />
            <Switch checked={m.sendTimeOptimization} onChange={(v) => set({ sendTimeOptimization: v })} label={L("أحسن وقت لكل ضيف", "Best send time per guest")} />
            {(["whatsapp", "push", "sms", "email"] as const).map((ch) => (
              <div key={ch} className="flex items-center justify-between gap-2">
                <Switch checked={m.channels[ch]} onChange={(v) => set({ channels: { ...m.channels, [ch]: v } })} label={ch} />
                <SetupChip env={missingSetup(CH_ENV[ch], CONFIGURED)} />
              </div>
            ))}
            <p className="text-[12.5px] text-muted">{L("كلمات الإلغاء:", "Unsubscribe keywords:")} <span dir="auto">{m.unsubscribeKeywords.join("، ")}</span></p>
          </fieldset>
        </Section>
      </div>
    </div>
  );
}
