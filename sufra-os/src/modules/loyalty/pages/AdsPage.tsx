import { useMemo, useState } from "react";
import { BadgeCheck, Gauge, Megaphone, Pause, Play, Send, Sparkles, Target } from "lucide-react";
import { useSession } from "@/auth/session";
import type { AdCampaign, AdPlacement } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney, major } from "@/lib/money";
import { Badge, Button, EmptyState, Input, Segmented, StatTile, useToast } from "@/ui";
import { BarList, MoneyInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { adInvoice, adKpis, adTransition, bidderOf, pacing, policyCheck, suggestBid, validateCampaign, type AdAction } from "../ads";
import { Kv, ReadOnlyNote } from "../bits";

const PLACEMENT: Record<AdPlacement, { ar: string; en: string }> = {
  search_top: { ar: "أول نتايج البحث", en: "Top of search" },
  home_banner: { ar: "بانر الرئيسية", en: "Home banner" },
  suggested: { ar: "«مقترح ليك»", en: "“Suggested for you”" },
};
const STATUS_TONE: Record<AdCampaign["status"], "neutral" | "warn" | "info" | "ok" | "danger" | "primary"> = { draft: "neutral", pending_review: "warn", approved: "info", rejected: "danger", live: "ok", paused: "neutral", ended: "neutral" };
const VIOLATION: Record<string, { ar: string; en: string }> = {
  banned_word: { ar: "كلمة ممنوعة", en: "Banned word" },
  headline_length: { ar: "العنوان طويل", en: "Headline too long" },
  phone_in_text: { ar: "رقم تليفون في النص", en: "Phone number in text" },
  all_caps: { ar: "حروف كبيرة كلها", en: "All caps" },
  empty: { ar: "نص فاضي", en: "Empty text" },
  price_claim: { ar: "ادعاء سعر/أرخص", en: "Price claim" },
  missing_label: { ar: "من غير علامة «مُموَّل»", en: "Missing “Sponsored” label" },
};
const AVG_BOOKING = major(450);


export default function AdsPage() {
  const { L, lang, loc } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const canBuy = can("ads.buy");
  const s = state.settings.ads;
  const money = (u: number) => formatMoney(u, { lang });
  const mine = state.ads.filter((a) => a.restaurantId === state.restaurantId);
  const [selId, setSelId] = useState(mine[0]?.id ?? null);
  const sel = mine.find((a) => a.id === selId) ?? mine[0];
  const now = new Date().toISOString();

  const totals = useMemo(() => mine.reduce((a, x) => ({ impressions: a.impressions + x.stats.impressions, clicks: a.clicks + x.stats.clicks, bookings: a.bookings + x.stats.bookings, spend: a.spend + x.stats.spend, spentToday: a.spentToday + x.stats.spentToday }), { impressions: 0, clicks: 0, bookings: 0, spend: 0, spentToday: 0 }), [mine]);
  const k = adKpis({ stats: totals }, AVG_BOOKING);

  const act = (a: AdCampaign, action: AdAction) => {
    try {
      if (action === "submit") {
        const v = policyCheck(a, s);
        const errs = validateCampaign(a, s);
        if (errs.length) {
          toast({ title: L("راجع الميزانية والمزايدة والتواريخ", "Check budget, bid and dates"), tone: "error" });
          return;
        }
        growthStore.update((st) => ({ ...st, ads: st.ads.map((x) => (x.id === a.id ? { ...x, status: adTransition(x.status, "submit", "advertiser"), review: { by: null, at: null, note: "", violations: v } } : x)) }), { actor: "advertiser", action: "ad.submit", detail: a.id });
        toast({ title: L("اتبعت لمراجعة سُفرة", "Sent to Sufra for review"), tone: "success" });
        return;
      }
      growthStore.update((st) => ({ ...st, ads: st.ads.map((x) => (x.id === a.id ? { ...x, status: adTransition(x.status, action, "advertiser") } : x)) }), { actor: "advertiser", action: `ad.${action}`, detail: a.id });
    } catch {
      toast({ title: L("مينفعش", "Not allowed"), tone: "error" });
    }
  };
  const patch = (a: AdCampaign, x: Partial<AdCampaign>) => growthStore.update((st) => ({ ...st, ads: st.ads.map((y) => (y.id === a.id ? { ...y, ...x } : y)) }), { actor: "advertiser", action: "ad.edit", detail: `${a.id}:${Object.keys(x).join(",")}` });

  const newDraft = () => {
    const id = `ad-${Date.now().toString(36)}`;
    const base = mine[0];
    const d: AdCampaign = {
      id, restaurantId: state.restaurantId, restaurantName: base?.restaurantName ?? { ar: "مطعمك", en: "Your restaurant" }, slug: base?.slug ?? "", placement: "search_top", bidModel: "cpc", bid: s.reserveCpc, dailyBudget: s.minDailyBudget, totalBudget: s.minDailyBudget * 30, pacing: "even",
      targeting: { cities: ["cairo"], areas: [], cuisines: [] }, creative: { headline: { ar: "", en: "" }, body: { ar: "", en: "" }, imageUrl: null }, startsOn: now.slice(0, 10), endsOn: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
      status: "draft", review: { by: null, at: null, note: "", violations: [] }, stats: { impressions: 0, clicks: 0, bookings: 0, spend: 0, spentToday: 0 }, daily: [], rating: base?.rating ?? 4.2,
    };
    growthStore.update((st) => ({ ...st, ads: [...st.ads, d] }), { actor: "advertiser", action: "ad.create", detail: id });
    setSelId(id);
  };

  const field = state.ads.filter((a) => a.status === "live" && a.id !== sel?.id && a.placement === sel?.placement).map((a) => bidderOf(a, s));
  const myQs = sel ? bidderOf(sel, s).qs : 0;
  const suggested = sel ? suggestBid(field, myQs, 1, s) : 0;
  const pace = sel ? pacing({ ...sel, spentToday: sel.stats.spentToday, spentTotal: sel.stats.spend }, now, s) : null;
  const violations = sel ? policyCheck(sel, s) : [];
  const editableSel = canBuy && sel && (sel.status === "draft" || sel.status === "rejected");

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!canBuy} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} tone="primary" icon={<Megaphone />} label={L("ظهور", "Impressions")} value={totals.impressions.toLocaleString()} sub={L("آخر ١٤ يوم", "last 14 days")} />
        <StatTile index={1} tone="brass" icon={<Target />} label={L("نسبة الضغط", "CTR")} value={`${(k.ctr * 100).toFixed(2)}%`} sub={L(`${totals.clicks} ضغطة`, `${totals.clicks} clicks`)} />
        <StatTile index={2} tone="ok" icon={<BadgeCheck />} label={L("حجوزات", "Bookings")} value={totals.bookings} sub={L(`${money(k.costPerBooking)} للحجز`, `${money(k.costPerBooking)} / booking`)} />
        <StatTile index={3} tone="info" icon={<Gauge />} label={L("العائد على الإعلان", "ROAS")} value={`${k.roas.toFixed(1)}×`} sub={L(`صرف ${money(totals.spend)}`, `spent ${money(totals.spend)}`)} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
        <Section title={L("إعلاناتك على سُفرة", "Your Sufra ads")} icon={<Megaphone />} action={canBuy ? <Button size="sm" onClick={newDraft}>{L("إعلان جديد", "New ad")}</Button> : null}>
          {mine.length === 0 ? (
            <EmptyState icon={<Megaphone />} title={L("مفيش إعلانات", "No ads yet")} body={L("اظهر أول نتايج البحث في سُفرة بعلامة «مُموَّل».", "Show at the top of Sufra search, always labelled “Sponsored”.")} />
          ) : (
            <ul className="grid gap-2">
              {mine.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setSelId(a.id)} aria-pressed={sel?.id === a.id} className={`w-full rounded-2xl border p-3 text-start ${sel?.id === a.id ? "border-primary bg-primary/5" : "border-line"}`}>
                    <div className="flex items-center justify-between gap-2"><span className="font-semibold">{loc(PLACEMENT[a.placement])}</span><Badge size="sm" tone={STATUS_TONE[a.status]}>{a.status}</Badge></div>
                    <p className="num mt-1 text-[12.5px] text-muted">{a.bidModel.toUpperCase()} {money(a.bid)} · {L("يومي", "daily")} {money(a.dailyBudget)}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {sel ? (
          <Section title={loc(PLACEMENT[sel.placement])} icon={<Target />} action={
            <div className="flex gap-2">
              {canBuy && (sel.status === "draft" || sel.status === "rejected") ? <Button size="sm" icon={<Send className="size-4" />} onClick={() => act(sel, "submit")}>{L("ابعت للمراجعة", "Submit for review")}</Button> : null}
              {canBuy && sel.status === "approved" ? <Button size="sm" icon={<Play className="size-4" />} onClick={() => act(sel, "start")}>{L("ابدأ", "Start")}</Button> : null}
              {canBuy && sel.status === "live" ? <Button size="sm" variant="soft" icon={<Pause className="size-4" />} onClick={() => act(sel, "pause")}>{L("وقف مؤقت", "Pause")}</Button> : null}
              {canBuy && sel.status === "paused" ? <Button size="sm" icon={<Play className="size-4" />} onClick={() => act(sel, "resume")}>{L("كمّل", "Resume")}</Button> : null}
            </div>
          }>
            {sel.status === "rejected" && sel.review.note ? <p className="mb-3 rounded-xl bg-danger/10 px-3 py-2 text-[13px]">{L("سبب الرفض:", "Rejected:")} {sel.review.note}</p> : null}
            <fieldset disabled={!editableSel} className="grid gap-3">
              <Segmented<AdPlacement> label={L("المكان", "Placement")} value={sel.placement} onChange={(v) => patch(sel, { placement: v })} options={(Object.keys(PLACEMENT) as AdPlacement[]).map((p) => ({ value: p, label: loc(PLACEMENT[p]) }))} />
              <Segmented<"cpc" | "cpb"> label={L("الدفع", "Pay per")} value={sel.bidModel} onChange={(v) => patch(sel, { bidModel: v, bid: v === "cpc" ? s.reserveCpc : s.reserveCpb })} options={[{ value: "cpc", label: L("ضغطة", "Click") }, { value: "cpb", label: L("حجز", "Booking") }]} />
              <div className="grid grid-cols-3 gap-3">
                <MoneyInput label={L("المزايدة", "Bid")} value={sel.bid} onChange={(u) => patch(sel, { bid: u })} />
                <MoneyInput label={L("ميزانية يومية", "Daily budget")} value={sel.dailyBudget} onChange={(u) => patch(sel, { dailyBudget: u })} />
                <MoneyInput label={L("الميزانية الكلية", "Total budget")} value={sel.totalBudget} onChange={(u) => patch(sel, { totalBudget: u })} />
              </div>
              <Input label={L("العنوان", "Headline")} value={sel.creative.headline.ar} maxLength={s.headlineMax + 10} onChange={(e) => patch(sel, { creative: { ...sel.creative, headline: { ar: e.target.value, en: sel.creative.headline.en || e.target.value } } })} hint={`${sel.creative.headline.ar.length}/${s.headlineMax}`} />
              <Input label={L("الوصف", "Body")} value={sel.creative.body.ar} onChange={(e) => patch(sel, { creative: { ...sel.creative, body: { ar: e.target.value, en: sel.creative.body.en || e.target.value } } })} />
              <Input label={L("مناطق (بفاصلة)", "Areas (comma separated)")} value={sel.targeting.areas.join(", ")} onChange={(e) => patch(sel, { targeting: { ...sel.targeting, areas: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} />
              <Input label={L("مطابخ (بفاصلة)", "Cuisines (comma separated)")} value={sel.targeting.cuisines.join(", ")} onChange={(e) => patch(sel, { targeting: { ...sel.targeting, cuisines: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} />
            </fieldset>
            {violations.length ? (
              <div className="mt-3 flex flex-wrap gap-2">{violations.map((v) => <Badge key={v} tone="warn" size="sm">{loc(VIOLATION[v] ?? { ar: v, en: v })}</Badge>)}</div>
            ) : null}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <Kv k={L("جودة الإعلان", "Quality score")} v={myQs.toFixed(2)} />
                <Kv k={<span className="inline-flex items-center gap-1"><Sparkles className="size-3.5" />{L("مزايدة مقترحة للمركز الأول", "Suggested bid for #1")}</span>} v={money(suggested)} />
                {pace ? <Kv k={L("إيقاع الصرف", "Pacing")} v={pace.exhausted ? L("خلصت ميزانية النهارده", "Today’s budget spent") : `${Math.round(pace.throttle * 100)}%`} /> : null}
                {pace ? <Kv k={L("متوقع النهارده", "Projected today")} v={money(Math.min(pace.projected, sel.dailyBudget))} /> : null}
                <Kv k={L("فاتورة (شامل ١٤٪ ض.ق.م)", "Invoice (incl. 14% VAT)")} v={money(adInvoice(sel.stats.spend, s).total)} />
              </div>
              <BarList rows={sel.daily.slice(-7).map((d) => ({ key: d.date, label: d.date.slice(5), value: d.clicks, tone: "primary" }))} />
            </div>
            <p className="mt-3 text-[12.5px] text-muted">{L(`كل الإعلانات بتظهر بعلامة «${s.labelAr}» وبتتراجع من فريق سُفرة قبل ما تشتغل.`, `Every ad shows a “${s.labelEn}” label and is reviewed by Sufra before it runs.`)}</p>
          </Section>
        ) : null}
      </div>
    </div>
  );
}
