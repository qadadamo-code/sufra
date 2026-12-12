/**
 * In-app marketing for restaurants (pure): audience resolution with consent / unsubscribe / frequency caps / quiet
 * hours (Cairo), deterministic A/B split with holdout, automated journeys (win-back, birthday, review ask, abandoned
 * cart, welcome, tier grace), last-touch attribution, incremental lift and ROI, and the campaign state machine. Spec §5.
 */
import type { Units } from "@/lib/money";
import type { AudienceDef, CampaignSend, Channel, GrowthCampaign, GrowthCampaignStatus, JourneyTriggerKind, MarketingSettings, Member, TierId } from "@/data/loyaltyTypes";
import { addDays, cairoParts, DAY_MS, hm, inWindow, unit } from "./time";

export type ExcludeReason = "no_consent" | "unsubscribed" | "freq_week" | "freq_month" | "too_soon" | "channel_off" | "blocked" | "no_phone";

/* ───────────── consent & unsubscribe ───────────── */

const norm = (s: string) => s.trim().toLowerCase().replace(/[إأآ]/g, "ا").replace(/\s+/g, " ");

/** Inbound reply that opts out ("stop", "الغاء", "إلغاء", "وقف"). */
export const isUnsubscribe = (text: string, s: Pick<MarketingSettings, "unsubscribeKeywords">) => {
  const t = norm(text);
  return s.unsubscribeKeywords.some((k) => t === norm(k) || t.startsWith(norm(k) + " "));
};

export function unsubscribe(m: Member, channel: Channel): Member {
  return { ...m, consent: { ...m.consent, [channel]: false }, unsubscribed: m.unsubscribed.includes(channel) ? m.unsubscribed : [...m.unsubscribed, channel] };
}

/* ───────────── frequency & quiet hours ───────────── */

/** Why a marketing message to this member must not go now (null = OK). Transactional sends never count. */
export function frequencyGate(sends: CampaignSend[], customerId: string, now: string, s: MarketingSettings): ExcludeReason | null {
  const mine = sends.filter((x) => x.customerId === customerId && x.marketing && x.variantId !== null);
  const t = Date.parse(now);
  const last = mine.map((x) => Date.parse(x.at)).filter((x) => x <= t).sort((a, b) => b - a)[0];
  if (last !== undefined && s.minHoursBetween > 0 && t - last < s.minHoursBetween * 3_600_000) return "too_soon";
  if (s.maxPerWeek > 0 && mine.filter((x) => t - Date.parse(x.at) < 7 * DAY_MS && Date.parse(x.at) <= t).length >= s.maxPerWeek) return "freq_week";
  if (s.maxPerMonth > 0 && mine.filter((x) => t - Date.parse(x.at) < 30 * DAY_MS && Date.parse(x.at) <= t).length >= s.maxPerMonth) return "freq_month";
  return null;
}

export const inQuietHours = (at: string, s: Pick<MarketingSettings, "quietFrom" | "quietTo">) => {
  const p = cairoParts(at);
  return inWindow(p.hour * 60 + p.minute, s.quietFrom, s.quietTo);
};

/** First allowed minute at/after `at` (messages are deferred, never dropped). */
export function nextAllowed(at: string, s: Pick<MarketingSettings, "quietFrom" | "quietTo">): string {
  if (!inQuietHours(at, s)) return at;
  const p = cairoParts(at);
  const now = p.hour * 60 + p.minute;
  const end = hm(s.quietTo);
  const wait = (end - now + 1440) % 1440;
  const t = new Date(Date.parse(at) + wait * 60_000);
  t.setUTCSeconds(0, 0);
  return t.toISOString();
}

/* ───────────── audience ───────────── */

export interface MemberFacts {
  member: Member;
  tierId: TierId;
  churn: number;
}

export function matchesAudience(f: MemberFacts, a: AudienceDef, now: string): boolean {
  if (a.tierIds.length && !a.tierIds.includes(f.tierId)) return false;
  if (a.minVisits !== null && f.member.visits.length < a.minVisits) return false;
  if (a.lastVisitOlderThanDays !== null) {
    const last = f.member.visits.map((v) => v.at).sort().pop();
    if (last && Date.parse(now) - Date.parse(last) < a.lastVisitOlderThanDays * DAY_MS) return false;
  }
  if (a.churnAbove !== null && f.churn <= a.churnAbove) return false;
  return true;
}

export interface AudienceResult {
  eligible: Member[];
  excluded: { customerId: string; reason: ExcludeReason }[];
  matched: number;
}

export function resolveAudience(facts: MemberFacts[], a: AudienceDef, channel: Channel, sends: CampaignSend[], now: string, s: MarketingSettings): AudienceResult {
  const eligible: Member[] = [];
  const excluded: AudienceResult["excluded"] = [];
  let matched = 0;
  for (const f of facts) {
    if (!matchesAudience(f, a, now)) continue;
    matched++;
    const m = f.member;
    const reason: ExcludeReason | null = !s.channels[channel]
      ? "channel_off"
      : m.blocked
        ? "blocked"
        : !m.phone && channel !== "email"
          ? "no_phone"
          : m.unsubscribed.includes(channel)
            ? "unsubscribed"
            : s.consentRequired && !m.consent[channel]
              ? "no_consent"
              : frequencyGate(sends, m.id, now, s);
    if (reason) excluded.push({ customerId: m.id, reason });
    else eligible.push(m);
  }
  return { eligible, excluded, matched };
}

/* ───────────── A/B split ───────────── */

/** Deterministic: the same customer always lands in the same arm of the same campaign. null = holdout. */
export function assignVariant(customerId: string, campaignId: string, variants: { id: string; share: number }[], holdoutPct: number): string | null {
  const u = unit(`${campaignId}:${customerId}`) * 100;
  if (u < holdoutPct) return null;
  const total = variants.reduce((a, v) => a + Math.max(0, v.share), 0) || 1;
  const x = ((u - holdoutPct) / Math.max(1e-9, 100 - holdoutPct)) * total;
  let acc = 0;
  for (const v of variants) {
    acc += Math.max(0, v.share);
    if (x < acc) return v.id;
  }
  return variants[variants.length - 1]?.id ?? null;
}

/** Winner by the configured metric once enough time has passed (null = not yet / tie). */
export function pickWinner(perVariant: { id: string; sent: number; clicks: number; redemptions: number; revenue: Units }[], sentAt: string, now: string, s: Pick<MarketingSettings, "autoWinnerAfterHours" | "winnerMetric">): string | null {
  if (Date.parse(now) - Date.parse(sentAt) < s.autoWinnerAfterHours * 3_600_000) return null;
  const rate = (v: (typeof perVariant)[number]) => (v.sent ? (s.winnerMetric === "revenue" ? v.revenue : s.winnerMetric === "clicks" ? v.clicks : v.redemptions) / v.sent : 0);
  const sorted = [...perVariant].sort((a, b) => rate(b) - rate(a));
  if (sorted.length < 2 || rate(sorted[0]) === rate(sorted[1])) return null;
  return sorted[0].id;
}

/* ───────────── state machine ───────────── */

const NEXT: Record<GrowthCampaignStatus, Partial<Record<"submit" | "approve" | "schedule" | "send" | "finish" | "cancel" | "edit", GrowthCampaignStatus>>> = {
  draft: { submit: "awaiting_owner", schedule: "scheduled", send: "sending", cancel: "cancelled" },
  awaiting_owner: { approve: "scheduled", edit: "draft", cancel: "cancelled" },
  scheduled: { send: "sending", edit: "draft", cancel: "cancelled" },
  sending: { finish: "sent" },
  sent: {},
  cancelled: {},
};

export function transition(from: GrowthCampaignStatus, action: keyof (typeof NEXT)["draft"] | "approve" | "finish" | "edit"): GrowthCampaignStatus {
  const to = NEXT[from][action];
  if (!to) throw new Error(`bad_transition:${from}:${action}`);
  return to;
}

/** Big sends wait for the owner. */
export const needsOwnerApproval = (audience: number, s: Pick<MarketingSettings, "maxAudienceWithoutApproval">) => audience > s.maxAudienceWithoutApproval;

/* ───────────── journeys ───────────── */

export interface JourneyContext {
  member: Member;
  now: string;
  tierGraceStartedAt?: string | null;
  cartAbandonedAt?: string | null;
  lastSentFor: (trigger: JourneyTriggerKind) => string | null;
}

/** Should this journey fire for this member now? One message per occurrence. */
export function journeyDue(trigger: JourneyTriggerKind, ctx: JourneyContext, s: MarketingSettings): boolean {
  const now = Date.parse(ctx.now);
  const visits = ctx.member.visits.map((v) => v.at).sort();
  const last = visits[visits.length - 1];
  const sent = ctx.lastSentFor(trigger);
  switch (trigger) {
    case "winback": {
      if (!last || now - Date.parse(last) < s.winbackDays * DAY_MS) return false;
      return !sent || Date.parse(sent) < Date.parse(last); // once per lapse
    }
    case "birthday": {
      if (!ctx.member.birthday) return false;
      const p = cairoParts(ctx.now);
      const [, mm, dd] = ctx.member.birthday.split("-").map(Number);
      for (const y of [p.y, p.y + 1]) {
        const b = Date.UTC(y, mm - 1, dd);
        const today = Date.UTC(p.y, p.m - 1, p.d);
        const diff = (b - today) / DAY_MS;
        if (diff >= 0 && diff <= s.birthdayDaysBefore) return !sent || cairoParts(sent).y !== y || Date.parse(sent) < b - 30 * DAY_MS;
      }
      return false;
    }
    case "post_visit_review": {
      if (!last) return false;
      const since = now - Date.parse(last);
      return since >= s.reviewAskHours * 3_600_000 && since < (s.reviewAskHours + 24) * 3_600_000 && (!sent || Date.parse(sent) < Date.parse(last));
    }
    case "abandoned_cart": {
      if (!ctx.cartAbandonedAt) return false;
      const since = now - Date.parse(ctx.cartAbandonedAt);
      return since >= s.abandonedCartMinutes * 60_000 && since < 24 * 3_600_000 && (!sent || Date.parse(sent) < Date.parse(ctx.cartAbandonedAt));
    }
    case "welcome":
      return visits.length === 1 && !sent;
    case "tier_grace":
      return !!ctx.tierGraceStartedAt && (!sent || Date.parse(sent) < Date.parse(ctx.tierGraceStartedAt));
  }
}

/* ───────────── attribution & ROI ───────────── */

export interface OrderEvent {
  customerId: string;
  at: string;
  revenue: Units;
}

/** Last-touch: each order goes to the latest send to that customer within the window before it. */
export function attribute(sends: CampaignSend[], orders: OrderEvent[], windowDays: number): Map<string, { orders: number; revenue: Units }> {
  const out = new Map<string, { orders: number; revenue: Units }>();
  for (const o of orders) {
    const t = Date.parse(o.at);
    const touch = sends
      .filter((x) => x.customerId === o.customerId && Date.parse(x.at) <= t && t - Date.parse(x.at) <= windowDays * DAY_MS)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    if (!touch) continue;
    const key = touch.variantId === null ? `${touch.campaignId}:holdout` : touch.campaignId;
    const r = out.get(key) ?? { orders: 0, revenue: 0 };
    r.orders++;
    r.revenue += o.revenue;
    out.set(key, r);
  }
  return out;
}

export interface Roi {
  revenue: Units;
  incrementalRevenue: Units;
  cost: Units;
  profit: Units;
  roi: number;
  liftPct: number;
}

/**
 * ROI against the holdout: incremental revenue = treated revenue − holdout revenue per member × treated members.
 * profit = incremental revenue × gross margin − cost (messages + offers).
 */
export function campaignRoi(c: Pick<GrowthCampaign, "stats">, offerCost: Units, s: Pick<MarketingSettings, "grossMarginPct">): Roi {
  const treated = Math.max(0, c.stats.sent);
  const perHold = c.stats.holdoutSize > 0 ? c.stats.holdoutRevenue / c.stats.holdoutSize : 0;
  const baseline = perHold * treated;
  const incrementalRevenue = Math.round(c.stats.revenue - baseline);
  const cost = c.stats.cost + offerCost;
  const profit = Math.round((incrementalRevenue * s.grossMarginPct) / 100) - cost;
  const liftPct = baseline > 0 ? ((c.stats.revenue - baseline) / baseline) * 100 : 0;
  return { revenue: c.stats.revenue, incrementalRevenue, cost, profit, roi: cost > 0 ? profit / cost : 0, liftPct };
}

export const messageCost = (n: number, channel: Channel, s: Pick<MarketingSettings, "costPerMessage">) => n * s.costPerMessage[channel];

/** Personalise {name} {points} {tier} {restaurant} {link}. */
export const renderText = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** Scheduled time respecting quiet hours. */
export const scheduleAt = (wanted: string, s: MarketingSettings) => nextAllowed(wanted, s);

export const daysSince = (iso: string | undefined, now: string) => (iso ? Math.floor((Date.parse(now) - Date.parse(iso)) / DAY_MS) : Infinity);
export { addDays };
