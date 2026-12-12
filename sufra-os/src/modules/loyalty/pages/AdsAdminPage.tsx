import { useMemo, useState } from "react";
import { Check, Gavel, ShieldCheck, X } from "lucide-react";
import { useSession } from "@/auth/session";
import type { AdCampaign, AdPlacement, AdsSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { Badge, Button, EmptyState, Input, Segmented, Switch, useToast } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { useGrowthSync } from "../sync";
import { useDb, useLive } from "@/data/hooks";
import { adInvoice, adTransition, bidderOf, policyCheck, runAuction } from "../ads";
import { Kv } from "../bits";

const PLACEMENT: Record<AdPlacement, { ar: string; en: string }> = {
  search_top: { ar: "أول نتايج البحث", en: "Top of search" },
  home_banner: { ar: "بانر الرئيسية", en: "Home banner" },
  suggested: { ar: "«مقترح ليك»", en: "“Suggested for you”" },
};

/** Sufra staff: ad approval queue (only the platform may approve/reject), policy, live auction preview, billing. */
export default function AdsAdminPage() {
  const { L, lang, loc } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  useGrowthSync();
  const db = useDb();
  const state = useGrowth();
  const s = state.settings.ads;
  // every restaurant's ads (platform admins read across tenants; RLS: lg_docs kind = 'ad')
  const adRows = useLive("lgDocs", { where: { kind: "ad" } }, { unscoped: true });
  const allAds = useMemo(() => adRows.data.map((row) => ({ row, ad: row.data as unknown as AdCampaign })), [adRows.data]);
  const admin = can("platform.admin");
  const money = (u: number) => formatMoney(u, { lang });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [placement, setPlacement] = useState<AdPlacement>("search_top");
  const set = (x: Partial<AdsSettings>) => growthStore.update((st) => ({ ...st, settings: { ...st.settings, ads: { ...st.settings.ads, ...x } } }), { actor: "platform", action: "ads.policy", detail: Object.keys(x).join(",") });

  const queue = allAds.filter((x) => x.ad.status === "pending_review");
  const review = async ({ row, ad: a }: (typeof allAds)[number], action: "approve" | "reject") => {
    const note = notes[a.id]?.trim() ?? "";
    if (action === "reject" && !note) {
      toast({ title: L("اكتب سبب الرفض", "Write a rejection reason"), tone: "error" });
      return;
    }
    try {
      const to = adTransition(a.status, action, "platform");
      const next: AdCampaign = { ...a, status: to, review: { by: "platform", at: new Date().toISOString(), note, violations: policyCheck(a, s) } };
      await db.update("lgDocs", row.id, { status: to, data: next as unknown as Record<string, unknown> });
      await db.audit(`ad.${action}`, "lgDocs", row.id, { ad: a.id, restaurantId: row.restaurantId, note });
      toast({ title: action === "approve" ? L("اتوافق عليه", "Approved") : L("اترفض", "Rejected"), tone: "success" });
    } catch {
      toast({ title: L("مينفعش", "Not allowed"), tone: "error" });
    }
  };

  const live = allAds.map((x) => x.ad).filter((a) => a.status === "live" && a.placement === placement);
  const wins = useMemo(() => runAuction(live.map((a) => bidderOf(a, s)), s.slots[placement], s), [live, s, placement]);
  const billing = useMemo(() => {
    const by = new Map<string, { name: string; spend: number }>();
    for (const { ad: a } of allAds) {
      const r = by.get(a.restaurantId) ?? { name: loc(a.restaurantName), spend: 0 };
      r.spend += a.stats.spend;
      by.set(a.restaurantId, r);
    }
    return [...by.entries()].filter(([, r]) => r.spend > 0);
  }, [allAds, loc]);

  return (
    <div className="grid gap-5">
      <PageHeader icon={<ShieldCheck />} kicker={L("منصة سُفرة", "Sufra platform")} title={L("مراجعة الإعلانات", "Ad review")} subtitle={L("مفيش إعلان يشتغل غير بعد موافقة فريق سُفرة، ودايمًا عليه «مُموَّل».", "No ad runs before Sufra approves it, and every ad is labelled “Sponsored”.")} />
      <Section title={L(`مستني المراجعة (${queue.length})`, `Waiting for review (${queue.length})`)} icon={<Gavel />}>
        {queue.length === 0 ? (
          <EmptyState icon={<Check />} title={L("مفيش حاجة مستنية", "Queue is empty")} body={L("كل الإعلانات اتراجعت.", "Every ad has been reviewed.")} />
        ) : (
          <ul className="grid gap-3">
            {queue.map((item) => {
              const a = item.ad;
              const v = policyCheck(a, s);
              return (
                <li key={item.row.id} className="grid gap-2 rounded-2xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{loc(a.restaurantName)}</span>
                    <Badge size="sm" tone="info">{loc(PLACEMENT[a.placement])}</Badge>
                    <span className="num text-[12.5px] text-muted">{a.bidModel.toUpperCase()} {money(a.bid)} · {L("يومي", "daily")} {money(a.dailyBudget)}</span>
                  </div>
                  <div className="rounded-xl bg-surface-2 p-3">
                    <Badge size="sm" tone="brass">{s.labelAr}</Badge>
                    <p className="mt-1 font-semibold">{loc(a.creative.headline) || "—"}</p>
                    <p className="text-[13px] text-muted">{loc(a.creative.body)}</p>
                  </div>
                  <p className="text-[12.5px] text-muted">{L("استهداف:", "Targeting:")} {[...a.targeting.cities, ...a.targeting.areas, ...a.targeting.cuisines].join(" · ") || L("الكل", "everyone")}</p>
                  {v.length ? <div className="flex flex-wrap gap-1">{v.map((x) => <Badge key={x} size="sm" tone="warn">{x}</Badge>)}</div> : <Badge size="sm" tone="ok" dot>{L("مفيش مخالفات", "No policy issues")}</Badge>}
                  <Input aria-label={L("ملاحظة المراجعة", "Review note")} placeholder={L("ملاحظة (لازم مع الرفض)", "Note (required to reject)")} value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} disabled={!admin} />
                  <div className="flex gap-2">
                    <Button size="sm" icon={<Check className="size-4" />} disabled={!admin || v.length > 0} onClick={() => void review(item, "approve")}>{L("موافقة", "Approve")}</Button>
                    <Button size="sm" variant="soft" icon={<X className="size-4" />} disabled={!admin} onClick={() => void review(item, "reject")}>{L("رفض", "Reject")}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("المزاد دلوقتي", "Live auction")} icon={<Gavel />} action={<Segmented<AdPlacement> label={L("المكان", "Placement")} value={placement} onChange={setPlacement} options={(Object.keys(PLACEMENT) as AdPlacement[]).map((p) => ({ value: p, label: loc(PLACEMENT[p]) }))} />}>
          {wins.length === 0 ? <p className="text-muted">{L("مفيش إعلانات شغالة هنا", "No live ads here")}</p> : (
            <ol className="grid gap-2">
              {wins.map((w) => {
                const a = allAds.find((x) => x.ad.id === w.id)!.ad;
                return <li key={w.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2"><span className="font-semibold">#{w.position} {loc(a.restaurantName)}</span><span className="num text-[13px]">{L("يدفع", "pays")} {money(w.price)} / {a.bidModel === "cpc" ? L("ضغطة", "click") : L("حجز", "booking")}</span></li>;
              })}
            </ol>
          )}
          <h3 className="mt-4 mb-1 text-[13px] font-semibold">{L("فواتير الإعلانات", "Ad billing")}</h3>
          {billing.map(([rid, r]) => <Kv key={rid} k={r.name} v={money(adInvoice(r.spend, s).total)} />)}
        </Section>

        <Section title={L("سياسة الإعلانات", "Ad policy")} icon={<ShieldCheck />}>
          <fieldset disabled={!admin} className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <MoneyInput label={L("أقل CPC", "Reserve CPC")} value={s.reserveCpc} onChange={(u) => set({ reserveCpc: u })} />
              <MoneyInput label={L("أقل CPB", "Reserve CPB")} value={s.reserveCpb} onChange={(u) => set({ reserveCpb: u })} />
              <MoneyInput label={L("أقل ميزانية يومية", "Min daily budget")} value={s.minDailyBudget} onChange={(u) => set({ minDailyBudget: u })} />
              <NumberInput label={L("أقل جودة", "Min quality")} step={0.05} value={s.minQualityScore} onChange={(n) => set({ minQualityScore: Math.max(0, Math.min(1, n)) })} />
              <NumberInput label={L("طول العنوان", "Headline max")} value={s.headlineMax} onChange={(n) => set({ headlineMax: Math.max(10, Math.round(n)) })} />
              <NumberInput label={L("تكرار/جهاز/يوم", "Freq cap / device / day")} value={s.freqCapPerDevicePerDay} onChange={(n) => set({ freqCapPerDevicePerDay: Math.max(1, Math.round(n)) })} />
              <NumberInput label={L("ضغطات/جهاز/يوم", "Clicks / device / day")} value={s.maxClicksPerDevicePerDay} onChange={(n) => set({ maxClicksPerDevicePerDay: Math.max(1, Math.round(n)) })} />
              <NumberInput label={L("ضغطة مكررة خلال", "Duplicate click within")} suffix={L("ث", "s")} value={s.invalidClickSeconds} onChange={(n) => set({ invalidClickSeconds: Math.max(0, Math.round(n)) })} />
            </div>
            {(Object.keys(PLACEMENT) as AdPlacement[]).map((p) => (
              <NumberInput key={p} label={L(`أماكن: ${PLACEMENT[p].ar}`, `Slots: ${PLACEMENT[p].en}`)} value={s.slots[p]} onChange={(n) => set({ slots: { ...s.slots, [p]: Math.max(0, Math.min(6, Math.round(n))) } })} />
            ))}
            <Switch checked={s.approvalRequired} onChange={(v) => set({ approvalRequired: v || true })} label={L("المراجعة إجبارية", "Review required")} description={L("مقفولة دايمًا — قرار المالك", "Always on — owner decision")} disabled />
            <Input label={L("كلمات ممنوعة (بفاصلة)", "Banned words (comma separated)")} value={s.bannedWords.join(", ")} onChange={(e) => set({ bannedWords: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
            <p className="text-[12.5px] text-muted">{L(`العلامة الثابتة: «${s.labelAr}» / “${s.labelEn}”`, `Fixed label: “${s.labelAr}” / “${s.labelEn}”`)}</p>
          </fieldset>
        </Section>
      </div>
    </div>
  );
}
