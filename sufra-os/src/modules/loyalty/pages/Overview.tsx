import { useMemo } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Coins, Crown, Flame, Gift, Megaphone, Network, Rocket, Users } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { EmptyState, StatTile } from "@/ui";
import { BarList, Section } from "@/modules/marketing/ui";
import { useGrowth } from "../store";
import { pointsLiability } from "../derive";
import { liabilityReport } from "../gifts";
import { sortedTiers } from "../tiers";
import { churnTone, TierChip, useMemberRows } from "../bits";
import { Badge } from "@/ui";

export default function Overview() {
  const { L, lang, loc } = useT();
  const s = useGrowth();
  const rows = useMemberRows();
  const st = s.settings;
  const money = (u: number) => formatMoney(u, { lang, whole: true });
  const gifts = useMemo(() => liabilityReport(s.giftCards, s.giftLedger, new Date().toISOString(), st.gifts), [s.giftCards, s.giftLedger, st.gifts]);
  const liability = pointsLiability(rows, st.points.pointValue);
  const netPts = rows.reduce((a, r) => a + Math.max(0, r.network.balance), 0);
  const high = rows.filter((r) => r.churn.band === "high");
  const sent = s.campaigns.filter((c) => c.status === "sent");
  const ads = s.ads.filter((a) => a.restaurantId === s.restaurantId);
  const tiers = sortedTiers(st.tiers);
  const streaks = rows.filter((r) => r.streak.current >= 2).length;
  const expiring = rows.reduce((a, r) => a + (r.restaurant.expiringSoon?.points ?? 0), 0);

  if (!rows.length)
    return <EmptyState icon={<Users />} title={L("لسه مفيش أعضاء", "No members yet")} body={L("أول ما الكاشير يسجّل رقم زبون، هيبدأ يكسب نقاط.", "As soon as the cashier adds a guest's phone, they start earning.")} />;

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} tone="brass" icon={<Users />} label={L("أعضاء الولاء", "Members")} value={rows.length} sub={L(`${streaks} عندهم سلسلة زيارات`, `${streaks} on a visit streak`)} />
        <StatTile index={1} tone="primary" icon={<Coins />} label={L("التزام النقاط", "Points liability")} value={money(liability)} sub={L(`${netPts.toLocaleString()} نقطة شبكة · ${expiring} بتنتهي قريب`, `${netPts.toLocaleString()} network pts · ${expiring} expiring soon`)} />
        <StatTile index={2} tone="info" icon={<Gift />} label={L("رصيد كروت الهدايا", "Gift card liability")} value={money(gifts.outstanding)} sub={L(`${gifts.cards} كارت · بتنتهي خلال ٣٠ يوم ${money(gifts.expiring30)}`, `${gifts.cards} cards · ${money(gifts.expiring30)} expiring in 30d`)} />
        <StatTile index={3} tone="ok" icon={<Megaphone />} label={L("إيراد الحملات", "Campaign revenue")} value={money(sent.reduce((a, c) => a + c.stats.revenue, 0))} sub={L(`${sent.length} حملة · تكلفة ${money(sent.reduce((a, c) => a + c.stats.cost, 0))}`, `${sent.length} sent · cost ${money(sent.reduce((a, c) => a + c.stats.cost, 0))}`)} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Section title={L("توزيع المستويات", "Members by tier")} icon={<Crown />} action={<Link to="/growth/tiers" className="text-[13px] font-semibold text-primary">{L("المستويات", "Tiers")}</Link>}>
          <BarList rows={tiers.map((t) => ({ key: t.id, label: <TierChip tier={t} size="sm" />, value: rows.filter((r) => r.tierId === t.id).length, tone: t.color }))} />
          <p className="mt-3 text-[13px] text-muted">{L(`${rows.filter((r) => r.graceUntil).length} عضو في فترة السماح (هبوط ناعم)`, `${rows.filter((r) => r.graceUntil).length} members in grace (soft landing)`)}</p>
        </Section>
        <Section title={L("زباين ممكن نخسرهم", "Guests at risk")} icon={<AlertTriangle />} className="lg:col-span-2" action={<Link to="/growth/smart" className="text-[13px] font-semibold text-primary">{L("الذكاء", "Smart")}</Link>}>
          {high.length ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {high.sort((a, b) => b.churn.score - a.churn.score).slice(0, 6).map((r) => (
                <li key={r.member.id} className="flex items-center justify-between gap-2 rounded-2xl border border-line px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{r.member.name}</p>
                    <p className="text-[12.5px] text-muted">{L(`آخر زيارة من ${Math.floor((Date.now() - Date.parse(r.lastVisit ?? "")) / 86_400_000)} يوم`, `last visit ${Math.floor((Date.now() - Date.parse(r.lastVisit ?? "")) / 86_400_000)} days ago`)}</p>
                  </div>
                  <Badge tone={churnTone(r.churn.band)}>{r.churn.score}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">{L("مفيش حد في خطر دلوقتي 🎉", "Nobody at risk right now 🎉")}</p>
          )}
        </Section>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Section title={L("إعلاناتك على سُفرة", "Your Sufra ads")} icon={<Rocket />} action={<Link to="/growth/ads" className="text-[13px] font-semibold text-primary">{L("الإعلانات", "Ads")}</Link>}>
          <p className="num font-display text-[34px] font-semibold leading-none">{ads.reduce((a, x) => a + x.stats.bookings, 0)}</p>
          <p className="mt-1 text-[13px] text-muted">{L(`حجز من الإعلانات · صرف ${money(ads.reduce((a, x) => a + x.stats.spend, 0))}`, `bookings from ads · spent ${money(ads.reduce((a, x) => a + x.stats.spend, 0))}`)}</p>
        </Section>
        <Section title={L("شبكة سُفرة", "Sufra network")} icon={<Network />} action={<Link to="/growth/network" className="text-[13px] font-semibold text-primary">{L("الشبكة", "Network")}</Link>}>
          <p className="text-[14px]">{L(`الوضع: ${st.points.network === "both" ? "نقاط المطعم + الشبكة" : st.points.network === "network" ? "شبكة سُفرة بس" : "نقاط المطعم بس"}`, `Mode: ${st.points.network}`)}</p>
          <p className="mt-1 text-[13px] text-muted">{L(`${s.networkMembers.filter((m) => m.status === "active").length} مكان مشترك`, `${s.networkMembers.filter((m) => m.status === "active").length} participating places`)}</p>
        </Section>
        <Section title={L("المكافآت الأكثر طلبًا", "Top rewards")} icon={<Flame />}>
          <ul className="grid gap-1.5 text-[14px]">
            {s.rewards.filter((r) => r.active).slice(0, 4).map((r) => (
              <li key={r.id} className="flex justify-between gap-2">
                <span className="truncate">{loc(r.name)}</span>
                <span className="num text-muted">{r.cost} {L("نقطة", "pts")}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
