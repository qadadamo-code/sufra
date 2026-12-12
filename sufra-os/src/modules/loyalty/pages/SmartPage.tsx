import { useMemo } from "react";
import { Brain, Clock, Gift, HeartCrack, Scale } from "lucide-react";
import { useSession } from "@/auth/session";
import type { GrowthSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { Badge, Switch } from "@/ui";
import { BarList, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { nextBestOffer, optimalSendHour, rewardLift } from "../smart";
import { churnTone, Kv, ReadOnlyNote, TierChip, useMemberRows } from "../bits";

const WHY: Record<string, { ar: string; en: string }> = {
  loves_category: { ar: "بيحب القسم ده", en: "loves this category" },
  win_back: { ar: "نرجّعه", en: "win back" },
  free_for_you: { ar: "مالوش تكلفة", en: "no cost" },
};
const REASONS: Record<string, { ar: string; en: string }> = {
  overdue: { ar: "متأخر عن عادته", en: "overdue vs habit" },
  fewer_visits: { ar: "زياراته بتقل", en: "fewer visits" },
  lower_spend: { ar: "صرفه قل", en: "spending less" },
  bad_rating: { ar: "تقييم واطي", en: "low rating" },
  tier_grace: { ar: "في فترة سماح المستوى", en: "in tier grace" },
  no_visits: { ar: "مفيش زيارات", en: "no visits" },
};

export default function SmartPage() {
  const { L, lang, loc } = useT();
  const { can } = useSession();
  const state = useGrowth();
  const rows = useMemberRows();
  const editable = can("marketing.manage");
  const sm = state.settings.smart;
  const money = (u: number) => formatMoney(u, { lang });
  const set = (x: Partial<GrowthSettings["smart"]>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, smart: { ...s.settings.smart, ...x } } }), { actor: "manager", action: "smart.settings", detail: Object.keys(x).join(",") });

  const atRisk = useMemo(() => [...rows].sort((a, b) => b.churn.score - a.churn.score).slice(0, 10), [rows]);
  const options = useMemo(() => state.rewards.map((r) => ({ reward: r, cost: r.kind === "amount" ? r.value : 0, categories: r.itemId?.includes("coffee") ? ["cat-coffee"] : r.itemId?.includes("dessert") ? ["cat-dessert"] : [], baseUplift: 0.2 })), [state.rewards]);
  const hours = useMemo(() => {
    const c = new Array(24).fill(0) as number[];
    for (const r of rows) c[optimalSendHour(r.member, sm)]++;
    return c.map((n, h) => ({ h, n })).filter((x) => x.n > 0);
  }, [rows, sm]);
  const bands = { high: rows.filter((r) => r.churn.band === "high").length, medium: rows.filter((r) => r.churn.band === "medium").length, low: rows.filter((r) => r.churn.band === "low").length };

  // reward cost vs lift from the sent campaigns (treated vs holdout)
  const lift = useMemo(() => {
    const sent = state.campaigns.filter((c) => c.stats.sent > 0);
    const treatedRevenue = sent.reduce((a, c) => a + c.stats.revenue, 0);
    const treatedMembers = sent.reduce((a, c) => a + c.stats.sent, 0);
    const holdoutRevenue = sent.reduce((a, c) => a + c.stats.holdoutRevenue, 0);
    const holdoutMembers = sent.reduce((a, c) => a + c.stats.holdoutSize, 0);
    const redeemed = state.txns.filter((t) => t.kind === "redeem" && t.wallet === "restaurant").reduce((a, t) => a - t.points, 0);
    const rewardCost = redeemed * state.settings.points.pointValue + sent.reduce((a, c) => a + c.stats.cost, 0);
    return rewardLift({ treatedRevenue, treatedMembers, holdoutRevenue, holdoutMembers, rewardCost, marginPct: state.settings.marketing.grossMarginPct }, sm);
  }, [state, sm]);

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Section title={L("مين ممكن يبطّل ييجي", "Who might stop coming")} subtitle={L(`${bands.high} عالي · ${bands.medium} متوسط · ${bands.low} قليل`, `${bands.high} high · ${bands.medium} medium · ${bands.low} low`)} icon={<HeartCrack />}>
          <ul className="grid gap-2">
            {atRisk.map((r) => {
              const nbo = nextBestOffer(r.member, r.tierId, r.churn.score, options, sm)[0];
              const reward = nbo ? state.rewards.find((x) => x.id === nbo.rewardId) : undefined;
              return (
                <li key={r.member.id} className="grid gap-1 rounded-2xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{r.member.name}</span>
                    <TierChip tier={r.tier} size="sm" />
                    <Badge tone={churnTone(r.churn.band)} size="sm">{r.churn.score}</Badge>
                    <span className="ms-auto inline-flex items-center gap-1 text-[12px] text-muted"><Clock className="size-3.5" />{String(optimalSendHour(r.member, sm)).padStart(2, "0")}:00</span>
                  </div>
                  <p className="text-[12.5px] text-muted">{r.churn.reasons.map((x) => loc(REASONS[x] ?? { ar: x, en: x })).join(" · ")}</p>
                  {reward && nbo ? <p className="text-[13px]"><Gift className="me-1 inline size-3.5" />{loc(reward.name)} <span className="text-muted">— {nbo.why.map((w) => loc(WHY[w] ?? { ar: w, en: w })).join("، ")} · {L("قيمة متوقعة", "EV")} {money(nbo.expectedValue)}</span></p> : null}
                </li>
              );
            })}
          </ul>
        </Section>

        <div className="grid content-start gap-5">
          <Section title={L("المكافآت بتجيب فلوس؟", "Do rewards pay off?")} icon={<Scale />}>
            <Kv k={L("إيراد/عضو (اتبعتله)", "Revenue / treated")} v={money(lift.treatedPerMember)} />
            <Kv k={L("إيراد/عضو (مقارنة)", "Revenue / holdout")} v={money(lift.holdoutPerMember)} />
            <Kv k={L("إيراد إضافي", "Incremental revenue")} v={money(lift.incrementalRevenue)} />
            <Kv k={L("تكلفة المكافآت والرسائل", "Reward + message cost")} v={money(lift.rewardCost)} />
            <Kv k={L("الربح", "Profit")} v={money(lift.profit)} />
            <div className="mt-2"><Badge tone={lift.verdict === "keep" ? "ok" : lift.verdict === "stop" ? "danger" : "warn"}>{loc({ keep: { ar: "كمّل", en: "Keep" }, tune: { ar: "عدّل", en: "Tune" }, stop: { ar: "وقّف", en: "Stop" }, need_data: { ar: "محتاج بيانات أكتر", en: "Need more data" } }[lift.verdict])}</Badge></div>
          </Section>
          <Section title={L("أحسن وقت للإرسال", "Best send hours")} icon={<Clock />}>
            <BarList rows={hours.map((x) => ({ key: String(x.h), label: `${String(x.h).padStart(2, "0")}:00`, value: x.n, tone: "primary" }))} />
          </Section>
          <Section title={L("إعدادات الذكاء", "Smart settings")} icon={<Brain />}>
            <fieldset disabled={!editable} className="grid gap-3">
              <Switch checked={sm.enabled} onChange={(v) => set({ enabled: v })} label={L("شغّل الاقتراحات", "Enable suggestions")} />
              <div className="grid grid-cols-2 gap-3">
                <NumberInput label={L("خطر عالي من", "High risk at")} value={sm.churnHighAt} onChange={(n) => set({ churnHighAt: Math.round(n) })} />
                <NumberInput label={L("متوسط من", "Medium at")} value={sm.churnMediumAt} onChange={(n) => set({ churnMediumAt: Math.round(n) })} />
                <NumberInput label={L("أقصى تكلفة عرض", "Max offer cost")} suffix="%" value={sm.nboMaxCostPct} onChange={(n) => set({ nboMaxCostPct: Math.round(n) })} />
                <NumberInput label={L("ساعة افتراضية", "Default hour")} value={sm.sendTimePrior} onChange={(n) => set({ sendTimePrior: Math.max(10, Math.min(21, Math.round(n))) })} />
                <NumberInput label={L("أقل عينة", "Min sample")} value={sm.liftMinSample} onChange={(n) => set({ liftMinSample: Math.max(1, Math.round(n)) })} />
              </div>
            </fieldset>
          </Section>
        </div>
      </div>
    </div>
  );
}
