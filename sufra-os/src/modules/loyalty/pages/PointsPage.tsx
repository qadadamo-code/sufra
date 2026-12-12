import { useMemo, useState } from "react";
import { Calculator, Clock, Coins, Gift, ShieldAlert, Timer } from "lucide-react";
import { useSession } from "@/auth/session";
import type { NetworkMode, PointsSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney, major } from "@/lib/money";
import { Badge, Button, Segmented, Select, Switch, useToast } from "@/ui";
import { MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { computeEarn, expireTxn, expiryDue } from "../points";
import { ReadOnlyNote, useMemberRows } from "../bits";

const RULE_LABEL: Record<string, { ar: string; en: string }> = {
  spend: { ar: "على الصرف", en: "Spend" },
  item: { ar: "أصناف وأقسام", en: "Items & categories" },
  visit: { ar: "الزيارة", en: "Visit" },
  daypart: { ar: "وقت اليوم", en: "Day-part" },
  birthday: { ar: "عيد الميلاد", en: "Birthday" },
  tier: { ar: "مضاعف المستوى", en: "Tier multiplier" },
  first_order: { ar: "أول طلب", en: "First order" },
  referral: { ar: "ترشيح", en: "Referral" },
};

export default function PointsPage() {
  const { L, lang, loc } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const rows = useMemberRows();
  const editable = can("marketing.manage");
  const p = state.settings.points;
  const set = (x: Partial<PointsSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, points: { ...s.settings.points, ...x } } }), { actor: "manager", action: "points.settings", detail: Object.keys(x).join(",") });
  const money = (u: number) => formatMoney(u, { lang });

  // simulator
  const [spend, setSpend] = useState(major(350));
  const [hour, setHour] = useState(16);
  const [tier, setTier] = useState("silver");
  const [bday, setBday] = useState(false);
  const [first, setFirst] = useState(false);
  const [coffee, setCoffee] = useState(true);
  const sim = useMemo(() => {
    const d = new Date();
    d.setUTCHours(hour - 2, 0, 0, 0);
    const at = d.toISOString();
    const t = state.settings.tiers.tiers.find((x) => x.id === tier);
    return computeEarn(
      {
        restaurantId: state.restaurantId, branchId: null, customerId: "sim", checkId: "sim", at, channel: "dine_in",
        lines: [{ itemId: "x", categoryId: coffee ? "cat-coffee" : "cat-grills", qty: 1, net: spend }],
        tierMultiplierBp: t?.multiplierBp ?? 10_000, birthday: bday ? at.slice(0, 10) : null, birthdayUsedYear: null, isFirstOrder: first, inNetwork: true, history: [],
      },
      p,
      state.settings.network,
    );
  }, [spend, hour, tier, bday, first, coffee, p, state.settings, state.restaurantId]);

  const due = useMemo(() => rows.map((r) => ({ id: r.member.id, pts: expiryDue(state.txns, r.member.id, "restaurant", p, new Date()) })).filter((x) => x.pts > 0), [rows, state.txns, p]);
  const runExpiry = () => {
    const at = new Date().toISOString();
    growthStore.update((s) => ({ ...s, txns: [...s.txns, ...due.map((d) => expireTxn(d.id, s.restaurantId, "restaurant", d.pts, at))] }), { actor: "manager", action: "points.expire", detail: `${due.length} members` });
    toast({ title: L(`انتهت ${due.reduce((a, d) => a + d.pts, 0)} نقطة`, `${due.reduce((a, d) => a + d.pts, 0)} points expired`), tone: "success" });
  };
  const backPct = p.earnSpend ? ((p.earnPoints * p.pointValue) / p.earnSpend) * 100 : 0;

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Section title={L("قواعد الكسب", "Earn rules")} icon={<Coins />} subtitle={L(`يعني ${backPct.toFixed(1)}٪ راجعين للزبون`, `= ${backPct.toFixed(1)}% back to the guest`)}>
          <fieldset disabled={!editable} className="grid gap-4">
            <div className="grid gap-1.5">
              <span className="text-[13px] font-semibold text-ink-2">{L("نوع النقاط", "Points network")}</span>
              <Segmented<NetworkMode>
                label={L("نوع النقاط", "Points network")}
                value={p.network}
                onChange={(v) => set({ network: v })}
                options={[
                  { value: "both", label: L("الاتنين", "Both") },
                  { value: "restaurant", label: L("مطعمي بس", "My restaurant") },
                  { value: "network", label: L("شبكة سُفرة", "Sufra network") },
                ]}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberInput label={L("نقاط", "Points")} value={p.earnPoints} onChange={(n) => set({ earnPoints: Math.round(n) })} hint={L("على كل…", "for every…")} />
              <MoneyInput label={L("صرف", "Spend")} value={p.earnSpend} onChange={(u) => set({ earnSpend: u })} hint={L("قبل الضريبة والخدمة", "before VAT & service")} />
              <MoneyInput label={L("قيمة النقطة", "Point value")} value={p.pointValue} onChange={(u) => set({ pointValue: u })} />
              <NumberInput label={L("نقاط الزيارة", "Per-visit points")} value={p.visitPoints} onChange={(n) => set({ visitPoints: Math.round(n) })} />
              <NumberInput label={L("هدية أول طلب", "First-order bonus")} value={p.firstOrderBonus} onChange={(n) => set({ firstOrderBonus: Math.round(n) })} />
              <NumberInput label={L("مضاعف عيد الميلاد", "Birthday multiplier")} step={0.25} suffix="×" value={p.birthdayMultiplierBp / 10_000} onChange={(n) => set({ birthdayMultiplierBp: Math.round(n * 10_000) })} />
              <NumberInput label={L("أيام حوالين عيد الميلاد", "Birthday window ±days")} value={p.birthdayWindowDays} onChange={(n) => set({ birthdayWindowDays: Math.round(n) })} />
              <NumberInput label={L("نقاط اللي رشّح", "Referrer points")} value={p.referralReferrerPoints} onChange={(n) => set({ referralReferrerPoints: Math.round(n) })} />
              <NumberInput label={L("نقاط صاحبه", "Friend's points")} value={p.referralRefereePoints} onChange={(n) => set({ referralRefereePoints: Math.round(n) })} />
            </div>
            <div className="grid gap-2">
              <span className="text-[13px] font-semibold text-ink-2">{L("مضاعفات وقت اليوم (بتوقيت القاهرة)", "Day-part multipliers (Cairo time)")}</span>
              {p.dayParts.map((d, i) => (
                <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-line p-2.5 text-[14px]">
                  <Switch checked={d.active} onChange={(v) => set({ dayParts: p.dayParts.map((x, j) => (j === i ? { ...x, active: v } : x)) })} label={`${d.from}–${d.to}`} description={L(`×${d.multiplierBp / 10_000} · ${d.days.length ? d.days.length + " أيام" : "كل يوم"}`, `×${d.multiplierBp / 10_000} · ${d.days.length ? d.days.length + " days" : "every day"}`)} />
                </div>
              ))}
              {p.itemRules.map((r, i) => (
                <div key={r.id} className="rounded-2xl border border-line p-2.5">
                  <Switch checked={r.active} onChange={(v) => set({ itemRules: p.itemRules.map((x, j) => (j === i ? { ...x, active: v } : x)) })} label={L(`${r.targetType === "category" ? "قسم" : "صنف"}: ${r.targetId}`, `${r.targetType}: ${r.targetId}`)} description={r.multiplierBp ? `×${r.multiplierBp / 10_000}` : `+${r.points} ${L("نقطة للوحدة", "pts / unit")}`} />
                </div>
              ))}
            </div>
          </fieldset>
        </Section>

        <Section title={L("جرّب الحسبة", "Simulator")} icon={<Calculator />} subtitle={L("نفس المحرك اللي بيشتغل في الكاشير", "The same engine the till runs")}>
          <div className="grid gap-3">
            <MoneyInput label={L("الفاتورة (قبل الضريبة)", "Bill (before VAT)")} value={spend} onChange={setSpend} />
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={L("الساعة", "Hour")} value={hour} min={0} onChange={(n) => setHour(Math.max(0, Math.min(23, Math.round(n))))} />
              <Select label={L("المستوى", "Tier")} value={tier} onChange={(e) => setTier(e.target.value)} options={state.settings.tiers.tiers.map((t) => ({ value: t.id, label: loc(t.name) }))} />
            </div>
            <Switch checked={coffee} onChange={setCoffee} label={L("الطلب قهوة (×٢)", "Coffee order (×2)")} />
            <Switch checked={bday} onChange={setBday} label={L("النهارده عيد ميلاده", "It's their birthday")} />
            <Switch checked={first} onChange={setFirst} label={L("أول طلب", "First order")} />
            <ul className="grid gap-1 rounded-2xl bg-surface-2 p-3 text-[14px]">
              {sim.breakdown.map((b) => (
                <li key={b.rule} className="flex justify-between">
                  <span>{loc(RULE_LABEL[b.rule] ?? { ar: b.rule, en: b.rule })}</span>
                  <span className="num font-semibold">+{b.points}</span>
                </li>
              ))}
              <li className="mt-1 flex justify-between border-t border-line pt-2 font-bold">
                <span>{L("نقاط المطعم", "Restaurant points")}</span>
                <span className="num">{sim.restaurantPoints}</span>
              </li>
              <li className="flex justify-between text-muted">
                <span>{L("نقاط شبكة سُفرة", "Sufra network points")}</span>
                <span className="num">{sim.networkPoints}</span>
              </li>
              {sim.capped ? <li className="text-warn">{L(`اتقصّ ${sim.capped} نقطة بسبب الحد`, `${sim.capped} trimmed by caps`)}</li> : null}
            </ul>
          </div>
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("الصرف والحدود", "Burn & limits")} icon={<ShieldAlert />}>
          <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
            <NumberInput label={L("أقل صرف", "Minimum redemption")} suffix={L("نقطة", "pts")} value={p.minRedeem} onChange={(n) => set({ minRedeem: Math.round(n) })} />
            <NumberInput label={L("أقصى نسبة من الفاتورة", "Max share of the bill")} suffix="%" value={p.maxRedeemPctOfBill / 100} onChange={(n) => set({ maxRedeemPctOfBill: Math.round(Math.min(100, n) * 100) })} />
            <NumberInput label={L("حد الفاتورة الواحدة", "Cap per bill")} value={p.caps.perTxn} onChange={(n) => set({ caps: { ...p.caps, perTxn: Math.round(n) } })} />
            <NumberInput label={L("حد اليوم", "Cap per day")} value={p.caps.perDay} onChange={(n) => set({ caps: { ...p.caps, perDay: Math.round(n) } })} />
            <NumberInput label={L("حد الشهر", "Cap per month")} value={p.caps.perMonth} onChange={(n) => set({ caps: { ...p.caps, perMonth: Math.round(n) } })} />
            <NumberInput label={L("أقصى كسب في اليوم (مرات)", "Max earns per day")} value={p.fraud.maxEarnsPerDay} onChange={(n) => set({ fraud: { ...p.fraud, maxEarnsPerDay: Math.round(n) } })} />
            <NumberInput label={L("أقل وقت بين كسبين", "Min minutes between earns")} suffix={L("دقيقة", "min")} value={p.fraud.minMinutesBetween} onChange={(n) => set({ fraud: { ...p.fraud, minMinutesBetween: Math.round(n) } })} />
            <MoneyInput label={L("فاتورة أكبر من كده تتراجع", "Review bills above")} value={p.fraud.maxSpendPerEarn} onChange={(u) => set({ fraud: { ...p.fraud, maxSpendPerEarn: u } })} />
            <NumberInput label={L("تعديل يدوي فوق كده محتاج موافقة", "Manual adjust approval above")} value={p.fraud.adjustApprovalAbove} onChange={(n) => set({ fraud: { ...p.fraud, adjustApprovalAbove: Math.round(n) } })} />
            <NumberInput label={L("تأمين نقاط الدليفري", "Delivery points lock")} suffix={L("ساعة", "h")} value={p.lockHours.delivery} onChange={(n) => set({ lockHours: { ...p.lockHours, delivery: Math.round(n), online: Math.round(n) } })} />
          </fieldset>
        </Section>

        <Section title={L("انتهاء النقاط", "Expiry")} icon={<Timer />} action={editable && due.length ? <Button size="sm" variant="soft" icon={<Clock className="size-4" />} onClick={runExpiry}>{L(`نفّذ (${due.length})`, `Run (${due.length})`)}</Button> : null}>
          <fieldset disabled={!editable} className="grid gap-3">
            <Segmented<PointsSettings["expiryMode"]>
              label={L("طريقة الانتهاء", "Expiry mode")}
              value={p.expiryMode}
              onChange={(v) => set({ expiryMode: v })}
              options={[
                { value: "rolling", label: L("كل دفعة بعد مدة", "Rolling per earn") },
                { value: "inactivity", label: L("لو بطّل يزور", "On inactivity") },
                { value: "never", label: L("مابتنتهيش", "Never") },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={L("المدة", "After")} suffix={L("شهر", "months")} value={p.expiryMonths} onChange={(n) => set({ expiryMonths: Math.round(n) })} />
              <NumberInput label={L("تنبيه قبلها", "Warn before")} suffix={L("يوم", "days")} value={p.expiryWarnDays} onChange={(n) => set({ expiryWarnDays: Math.round(n) })} />
            </div>
            <p className="text-[13px] text-muted">{L(`${rows.filter((r) => r.restaurant.expiringSoon).length} عضو عندهم نقاط بتنتهي خلال ${p.expiryWarnDays} يوم — رحلة «حافظ على نقاطك» بتفكّرهم.`, `${rows.filter((r) => r.restaurant.expiringSoon).length} members have points expiring within ${p.expiryWarnDays} days.`)}</p>
          </fieldset>
        </Section>
      </div>

      <Section title={L("كتالوج المكافآت", "Rewards catalogue")} icon={<Gift />}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[14px]">
            <thead className="text-start text-[12.5px] text-muted">
              <tr>
                <th className="py-2 text-start">{L("المكافأة", "Reward")}</th>
                <th className="text-start">{L("النقاط", "Points")}</th>
                <th className="text-start">{L("القيمة", "Value")}</th>
                <th className="text-start">{L("المخزون", "Stock")}</th>
                <th className="text-start">{L("للمستويات", "Tiers")}</th>
                <th className="text-start">{L("شغالة", "Active")}</th>
              </tr>
            </thead>
            <tbody>
              {state.rewards.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-2 font-semibold">{loc(r.name)}</td>
                  <td className="num">{r.cost}</td>
                  <td className="num">{r.kind === "amount" ? money(r.value) : r.kind === "percent" ? `${r.value / 100}%` : L("صنف مجاني", "free item")}</td>
                  <td className="num">{r.stock ?? "∞"}</td>
                  <td>{r.tierIds.length ? r.tierIds.map((t) => <Badge key={t} size="sm">{t}</Badge>) : L("الكل", "All")}</td>
                  <td>
                    <Switch checked={r.active} disabled={!editable} onChange={(v) => growthStore.update((s) => ({ ...s, rewards: s.rewards.map((x) => (x.id === r.id ? { ...x, active: v } : x)) }), { actor: "manager", action: "reward.toggle", detail: r.id })} label={<span className="sr-only">{loc(r.name)}</span>} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
