import { useMemo } from "react";
import { Award, Crown, Flame, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { useSession } from "@/auth/session";
import type { TierDef, TierSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Segmented, Switch, useToast } from "@/ui";
import { MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { ACHIEVEMENTS, evaluateTier, reviewDue, sortedTiers, unlockedAchievements, validateTiers } from "../tiers";
import { suggestThresholds } from "../smart";
import { ReadOnlyNote, Ring, TierChip, useMemberRows } from "../bits";

export default function TiersPage() {
  const { L, lang } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const rows = useMemberRows();
  const editable = can("marketing.manage");
  const t = state.settings.tiers;
  const tiers = sortedTiers(t);
  const set = (x: Partial<TierSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, tiers: { ...s.settings.tiers, ...x } } }), { actor: "manager", action: "tiers.settings", detail: Object.keys(x).join(",") });
  const setTier = (id: string, x: Partial<TierDef>) => {
    const next = t.tiers.map((y) => (y.id === id ? { ...y, ...x } : y));
    const err = validateTiers(next);
    if (err) {
      toast({ title: L("الحدود لازم تبدأ من صفر وتزيد", "Thresholds must start at 0 and increase"), tone: "error" });
      return;
    }
    set({ tiers: next });
  };
  const suggested = useMemo(() => suggestThresholds(rows.map((r) => r.value)), [rows]);
  const achievements = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of rows) for (const a of unlockedAchievements({ visits: r.member.visits, referrals: state.members.filter((m) => m.referredBy === r.member.id).length, tierId: r.tierId, streakBest: r.streak.best })) c.set(a, (c.get(a) ?? 0) + 1);
    return c;
  }, [rows, state.members]);

  const runReview = () => {
    const now = new Date();
    let up = 0, down = 0, grace = 0;
    growthStore.update(
      (s) => ({
        ...s,
        tiers: s.tiers.map((mt) => {
          if (!reviewDue(mt.lastReviewAt, t.reviewCadence, now) && !mt.graceUntil) return mt;
          const r = rows.find((x) => x.member.id === mt.customerId);
          if (!r) return mt;
          const ev = evaluateTier(mt, r.value, t, now, true);
          if (ev.change === "up") up++;
          if (ev.change === "down") down++;
          if (ev.change === "grace" && !mt.graceUntil) grace++;
          const changed = ev.tierId !== mt.tierId;
          return { ...mt, tierId: ev.tierId, graceUntil: ev.graceUntil, lastReviewAt: now.toISOString(), since: changed ? now.toISOString() : mt.since, history: changed ? [...mt.history, { at: now.toISOString(), from: mt.tierId, to: ev.tierId, reason: ev.change === "up" ? "upgrade" : "downgrade" }] : mt.history };
        }),
      }),
      { actor: "manager", action: "tiers.review", detail: "manual run" },
    );
    toast({ title: L(`المراجعة خلصت: ${up} ترقية، ${down} نزول، ${grace} دخلوا فترة سماح`, `Review done: ${up} up, ${down} down, ${grace} into grace`), tone: "success" });
  };

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiers.map((x) => {
          const n = rows.filter((r) => r.tierId === x.id).length;
          return (
            <div key={x.id} className="rounded-[20px] border border-line bg-surface p-4" style={{ borderColor: `color-mix(in srgb, ${x.color} 35%, var(--sf-line))` }}>
              <TierChip tier={x} />
              <p className="num mt-3 font-display text-[30px] font-semibold leading-none">{n}</p>
              <p className="mt-1 text-[12.5px] text-muted">{L(`من ${x.threshold.toLocaleString()} · نقاط ×${x.multiplierBp / 10_000}`, `from ${x.threshold.toLocaleString()} · ${x.multiplierBp / 10_000}× points`)}</p>
            </div>
          );
        })}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Section title={L("المستويات والمميزات", "Tiers & perks")} icon={<Crown />} action={editable ? <Button size="sm" variant="soft" icon={<Wand2 className="size-4" />} onClick={() => set({ tiers: t.tiers.map((x) => ({ ...x, threshold: suggested[sortedTiers(t).findIndex((y) => y.id === x.id)] ?? x.threshold })) })}>{L(`اقتراح: ${suggested.slice(1).join(" / ")}`, `Suggest: ${suggested.slice(1).join(" / ")}`)}</Button> : null}>
          <fieldset disabled={!editable} className="grid gap-3">
            {tiers.map((x) => (
              <div key={x.id} className="grid gap-3 rounded-2xl border border-line p-3 sm:grid-cols-[auto_repeat(2,minmax(0,1fr))]">
                <div className="flex items-center"><TierChip tier={x} /></div>
                <NumberInput label={L("من", "From")} value={x.threshold} onChange={(n) => setTier(x.id, { threshold: Math.round(n) })} />
                <NumberInput label={L("مضاعف النقاط", "Multiplier")} step={0.05} suffix="×" value={x.multiplierBp / 10_000} onChange={(n) => setTier(x.id, { multiplierBp: Math.round(n * 10_000) })} />
                <div className="grid gap-1 sm:col-span-3 sm:grid-cols-2">
                  <Switch checked={x.perks.priorityBooking} onChange={(v) => setTier(x.id, { perks: { ...x.perks, priorityBooking: v } })} label={L("أولوية في الحجز", "Priority booking")} />
                  <Switch checked={x.perks.birthdayDish} onChange={(v) => setTier(x.id, { perks: { ...x.perks, birthdayDish: v } })} label={L("طبق عيد الميلاد", "Birthday dish")} />
                  <Switch checked={x.perks.surpriseGifts} onChange={(v) => setTier(x.id, { perks: { ...x.perks, surpriseGifts: v } })} label={L("هدايا مفاجأة", "Surprise gifts")} />
                  <Switch checked={x.perks.freeDeliveryMinSpend !== null} onChange={(v) => setTier(x.id, { perks: { ...x.perks, freeDeliveryMinSpend: v ? 0 : null } })} label={L("توصيل مجاني", "Free delivery")} description={x.perks.freeDeliveryMinSpend ? L(`فوق ${formatMoney(x.perks.freeDeliveryMinSpend, { lang, whole: true })}`, `above ${formatMoney(x.perks.freeDeliveryMinSpend, { lang, whole: true })}`) : undefined} />
                </div>
              </div>
            ))}
          </fieldset>
        </Section>

        <Section title={L("التأهيل والهبوط الناعم", "Qualification & soft landing")} icon={<RefreshCw />} action={editable ? <Button size="sm" variant="soft" onClick={runReview}>{L("راجع دلوقتي", "Run review")}</Button> : null}>
          <fieldset disabled={!editable} className="grid gap-3">
            <Segmented<TierSettings["metric"]> label={L("على أساس", "Based on")} value={t.metric} onChange={(v) => set({ metric: v })} options={[{ value: "points", label: L("نقاط", "Points") }, { value: "spend", label: L("صرف", "Spend") }, { value: "visits", label: L("زيارات", "Visits") }]} />
            <Segmented<TierSettings["window"]> label={L("الفترة", "Window")} value={t.window} onChange={(v) => set({ window: v })} options={[{ value: "rolling_12m", label: L("آخر ١٢ شهر", "Last 12 months") }, { value: "calendar_year", label: L("السنة", "Calendar year") }, { value: "lifetime", label: L("من الأول", "Lifetime") }]} />
            <Segmented<TierSettings["reviewCadence"]> label={L("المراجعة", "Review")} value={t.reviewCadence} onChange={(v) => set({ reviewCadence: v })} options={[{ value: "monthly", label: L("كل شهر", "Monthly") }, { value: "quarterly", label: L("كل ٣ شهور", "Quarterly") }]} />
            <Switch checked={t.softLanding} onChange={(v) => set({ softLanding: v })} label={L("هبوط ناعم", "Soft landing")} description={L("فترة سماح قبل النزول، ونزول مستوى واحد بس", "Grace before a drop, one level at a time")} />
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={L("فترة السماح", "Grace")} suffix={L("يوم", "days")} value={t.graceDays} onChange={(n) => set({ graceDays: Math.round(n) })} />
              <NumberInput label={L("أقصى نزول", "Max drop")} suffix={L("مستوى", "tiers")} value={t.maxDropTiers} onChange={(n) => set({ maxDropTiers: Math.max(1, Math.round(n)) })} />
              <NumberInput label={L("فرصة المفاجأة", "Surprise chance")} suffix="%" value={t.surpriseChancePct} onChange={(n) => set({ surpriseChancePct: Math.round(n) })} />
              <MoneyInput label={L("ميزانية المفاجآت/شهر", "Surprise budget / month")} value={t.surpriseMonthlyBudget} onChange={(u) => set({ surpriseMonthlyBudget: u })} />
              <NumberInput label={L("تجميد السلسلة/شهر", "Streak freezes / month")} value={t.streakFreezePerMonth} onChange={(n) => set({ streakFreezePerMonth: Math.round(n) })} />
              <NumberInput label={L("نبّه عند", "Nudge at")} suffix="%" value={t.nudgeAtPct} onChange={(n) => set({ nudgeAtPct: Math.round(n) })} />
            </div>
          </fieldset>
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("قريبين من المستوى الجاي", "Close to the next tier")} icon={<Sparkles />}>
          <ul className="grid gap-2">
            {rows.filter((r) => r.progress.nudge && r.progress.next).sort((a, b) => b.progress.pct - a.progress.pct).slice(0, 8).map((r) => (
              <li key={r.member.id} className="flex items-center gap-3 rounded-2xl border border-line px-3 py-2">
                <Ring pct={r.progress.pct} color={r.progress.next!.color} size={48}>{r.progress.pct}%</Ring>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{r.member.name}</p>
                  <p className="text-[12.5px] text-muted">{L(`باقيله ${r.progress.missing} نقطة لـ`, `${r.progress.missing} pts to`)} <TierChip tier={r.progress.next!} size="sm" /></p>
                </div>
                {r.streak.current >= 2 ? <Badge tone="brass" icon={<Flame />}>{r.streak.current}</Badge> : null}
              </li>
            ))}
          </ul>
        </Section>
        <Section title={L("الإنجازات", "Achievements")} icon={<Award />}>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ACHIEVEMENTS.map((a) => (
              <li key={a.id} className="rounded-2xl border border-line p-3 text-center">
                <div className="text-[26px]" aria-hidden>{a.icon}</div>
                <p className="mt-1 text-[13px] font-semibold">{lang === "ar" ? a.name.ar : a.name.en}</p>
                <p className="num text-[12px] text-muted">{achievements.get(a.id) ?? 0} {L("عضو", "members")}</p>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
