/**
 * Lifecycle & tiers: status transitions, KPI-driven promotion/demotion with grace, warnings → suspension → ban,
 * appeals, document expiry, and the "next tier" progress shown in the portals. Pure: functions return new objects.
 */
import type { Localized } from "@/data/types";
import type { AppealTarget, KpiThresholds, Partner, PartnerAppeal, PartnerDocument, PartnerStatus, PartnerTier, PartnerWarning, PlatformPolicy, TierEvent } from "@/data/partnerTypes";
import { SLOT_LABEL, tiersOf } from "./policy";

export const DAY = 86_400_000;
export const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
export const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * DAY).toISOString();
export const addHours = (iso: string, h: number) => new Date(Date.parse(iso) + h * 3_600_000).toISOString();

/* ───────── status transitions ───────── */

const NEXT: Record<PartnerStatus, PartnerStatus[]> = {
  draft: ["submitted", "withdrawn"],
  submitted: ["under_review", "active", "rejected", "withdrawn"],
  under_review: ["info_requested", "active", "rejected", "withdrawn"],
  info_requested: ["under_review", "rejected", "withdrawn"],
  rejected: [],
  withdrawn: [],
  active: ["suspended", "banned"],
  suspended: ["active", "banned"],
  banned: [],
};
export const canTransition = (from: PartnerStatus, to: PartnerStatus) => NEXT[from].includes(to);
export function assertTransition(from: PartnerStatus, to: PartnerStatus) {
  if (!canTransition(from, to)) throw new Error(`partner status ${from} → ${to} is not allowed`);
}

/* ───────── KPI thresholds ───────── */

export type KpiKey = "onTimePct" | "cancelPct" | "rating" | "complaintsPer100" | "jobs" | "months" | "punctuality" | "branches" | "docs";
export const KPI_LABEL: Record<KpiKey, Localized> = {
  onTimePct: { ar: "الالتزام بالمواعيد", en: "On time" },
  cancelPct: { ar: "الإلغاء", en: "Cancellations" },
  rating: { ar: "التقييم", en: "Rating" },
  complaintsPer100: { ar: "الشكاوى لكل 100", en: "Complaints / 100" },
  jobs: { ar: "عدد المعاملات", en: "Completed jobs" },
  months: { ar: "شهور على المنصة", en: "Months on Sufra" },
  punctuality: { ar: "الالتزام بالدفع", en: "Payment punctuality" },
  branches: { ar: "الفروع", en: "Branches" },
  docs: { ar: "المستندات المقبولة", en: "Accepted documents" },
};

export interface Gap {
  key: KpiKey;
  have: number;
  need: number;
  /** "min": have ≥ need; "max": have ≤ need */
  dir: "min" | "max";
  ok: boolean;
}

export const monthsActive = (p: Partner, now: string) => Math.floor(daysBetween(p.activeSince, now) / 30);

export function gaps(p: Partner, t: KpiThresholds, now: string, withVolume: boolean): Gap[] {
  const k = p.kpis;
  const g = (key: KpiKey, have: number, need: number, dir: "min" | "max"): Gap => ({ key, have, need, dir, ok: dir === "min" ? have >= need : have <= need });
  const out = [g("onTimePct", k.onTimePct, t.onTimePct, "min"), g("cancelPct", k.cancelPct, t.cancelPct, "max"), g("rating", k.rating, t.rating, "min"), g("complaintsPer100", k.complaintsPer100, t.complaintsPer100, "max")];
  if (withVolume) out.push(g("jobs", k.jobs, t.jobs, "min"), g("months", monthsActive(p, now), t.months, "min"));
  return out;
}
export const meets = (gs: Gap[]) => gs.every((x) => x.ok);

const activeWarnings = (p: Partner, now: string) => p.warnings.filter((w) => w.expiresAt > now);
const openWarnings = (p: Partner, now: string) => activeWarnings(p, now).filter((w) => !w.acknowledgedAt);

/** enough data to judge (no demotion on a handful of jobs) */
export const MIN_JOBS_TO_JUDGE = 5;

export interface TierDecision {
  to: PartnerTier | null;
  cause: TierEvent["cause"] | null;
  /** new value of belowSince */
  belowSince: string | null;
  note: Localized | null;
}

export function evaluateTier(p: Partner, policy: PlatformPolicy, now: string): TierDecision {
  const stay = (belowSince: string | null = null, note: Localized | null = null): TierDecision => ({ to: null, cause: null, belowSince, note });
  if (p.status !== "active") return stay(p.belowSince);
  if (p.kind === "restaurant") return evaluateRestaurant(p, policy, now);
  const kp = policy.kinds[p.kind].tiers;
  const noPromo = openWarnings(p, now).length > 0;
  if (p.kpis.jobs < MIN_JOBS_TO_JUDGE && p.tier !== "probation") return stay(null, { ar: "مفيش بيانات كفاية", en: "Not enough data" });
  const grace = policy.tiers.demoteGraceDays;
  const below = (ok: boolean, down: PartnerTier): TierDecision => {
    if (ok) return stay(null);
    const since = p.belowSince ?? now;
    if (daysBetween(since, now) >= grace) return { to: down, cause: "demotion", belowSince: null, note: { ar: "المؤشرات تحت الحد أكتر من المهلة", en: "Below thresholds past the grace period" } };
    return stay(since, { ar: `تحت الحد — باقي ${Math.ceil(grace - daysBetween(since, now))} يوم`, en: `Below thresholds — ${Math.ceil(grace - daysBetween(since, now))} day(s) left` });
  };
  switch (p.tier) {
    case "probation": {
      const ready = daysBetween(p.tierSince, now) >= kp.probationDays && p.kpis.jobs >= kp.probationMinJobs && meets(gaps(p, kp.approvedMin, now, false));
      return ready && !noPromo ? { to: "approved", cause: "probation_end", belowSince: null, note: { ar: "خلّص فترة التجربة بنجاح", en: "Probation completed" } } : stay(null);
    }
    case "approved": {
      if (!noPromo && meets(gaps(p, kp.goldMin, now, true))) return { to: "gold", cause: "kpi", belowSince: null, note: { ar: "مؤشرات ذهبية", en: "Gold-level KPIs" } };
      return below(meets(gaps(p, kp.approvedMin, now, false)), "probation");
    }
    case "gold":
      return below(meets(gaps(p, kp.goldMin, now, false)), "approved");
    default:
      return stay(p.belowSince);
  }
}

function evaluateRestaurant(p: Partner, policy: PlatformPolicy, now: string): TierDecision {
  const r = policy.tiers.restaurant;
  const stay = (belowSince: string | null = null): TierDecision => ({ to: null, cause: null, belowSince, note: null });
  const docsOk = policy.kinds.restaurant.apply.requiredDocs.every((s) => p.docs.some((d) => d.slot === s && d.status === "accepted"));
  const punct = p.kpis.paymentPunctualityPct;
  switch (p.tier) {
    case "trial":
      return docsOk && p.kpis.jobs >= r.verifiedAfterOrders ? { to: "verified", cause: "kpi", belowSince: null, note: { ar: "مستندات مقبولة وطلبات مدفوعة", en: "Documents accepted and paid orders" } } : stay();
    case "verified":
      if (p.branches >= r.chainMinBranches && monthsActive(p, now) >= r.partnerAfterMonths && punct >= r.partnerMinPunctuality) return { to: "chain", cause: "kpi", belowSince: null, note: { ar: "سلسلة فروع", en: "Multi-branch chain" } };
      return monthsActive(p, now) >= r.partnerAfterMonths && punct >= r.partnerMinPunctuality ? { to: "partner", cause: "kpi", belowSince: null, note: { ar: "التزام بالدفع ومدة كافية", en: "Punctual payer with tenure" } } : stay();
    case "partner":
    case "chain": {
      if (p.tier === "partner" && p.branches >= r.chainMinBranches) return { to: "chain", cause: "kpi", belowSince: null, note: { ar: "سلسلة فروع", en: "Multi-branch chain" } };
      if (punct >= r.demoteBelowPunctuality) return stay(null);
      const since = p.belowSince ?? now;
      return daysBetween(since, now) >= policy.tiers.demoteGraceDays ? { to: "verified", cause: "demotion", belowSince: null, note: { ar: "الالتزام بالدفع نزل", en: "Payment punctuality dropped" } } : stay(since);
    }
    default:
      return stay();
  }
}

export function applyTier(p: Partner, policy: PlatformPolicy, now: string, by = "system"): { partner: Partner; event: TierEvent | null } {
  const d = evaluateTier(p, policy, now);
  if (!d.to || !d.cause) return { partner: { ...p, belowSince: d.belowSince }, event: null };
  const event: TierEvent = { at: now, from: p.tier, to: d.to, cause: d.cause, by, note: d.note?.ar ?? "" };
  return { partner: { ...p, tier: d.to, tierSince: now, belowSince: null, tierHistory: [...p.tierHistory, event], updatedAt: now }, event };
}

/** H3.11 manual override (platform), one tier of the kind's ladder */
export function overrideTier(p: Partner, to: PartnerTier, by: string, note: string, now: string): Partner {
  if (!tiersOf(p.kind).includes(to)) throw new Error(`tier ${to} is not valid for ${p.kind}`);
  if (note.trim().length < 10) throw new Error("a reason of at least 10 characters is required");
  const ev: TierEvent = { at: now, from: p.tier, to, cause: "manual", by, note };
  return { ...p, tier: to, tierSince: now, belowSince: null, tierHistory: [...p.tierHistory, ev], updatedAt: now };
}

/* ───────── warnings → suspension → ban ───────── */

export function issueWarning(p: Partner, reason: Localized, policy: PlatformPolicy, now: string, opts: { kpi?: string | null; severe?: boolean; by?: string; id: string; source?: string | null; evidence?: PartnerWarning["evidence"] }): { partner: Partner; suspended: boolean } {
  const w: PartnerWarning = { id: opts.id, at: now, reason, kpi: opts.kpi ?? null, expiresAt: addDays(now, policy.tiers.warningTtlDays), acknowledgedAt: null, severe: !!opts.severe, ...(opts.source ? { source: opts.source } : {}), ...(opts.evidence?.length ? { evidence: opts.evidence } : {}) };
  let next: Partner = { ...p, warnings: [w, ...p.warnings], updatedAt: now };
  const count = activeWarnings(next, now).length;
  const limit = policy.kinds[p.kind].tiers.warningsBeforeSuspend;
  if (p.status === "active" && (opts.severe || count > limit)) {
    next = suspend(next, { ar: `تعدّى حد الإنذارات: ${reason.ar}`, en: `Warnings limit exceeded: ${reason.en}` }, policy.kinds[p.kind].tiers.suspendDays, opts.by ?? "system", now);
    return { partner: next, suspended: true };
  }
  return { partner: next, suspended: false };
}

export const acknowledgeWarning = (p: Partner, id: string, now: string): Partner => ({ ...p, warnings: p.warnings.map((w) => (w.id === id && !w.acknowledgedAt ? { ...w, acknowledgedAt: now } : w)), updatedAt: now });

export function suspend(p: Partner, reason: Localized, days: number | null, by: string, now: string): Partner {
  assertTransition(p.status, "suspended");
  return { ...p, status: "suspended", suspensions: [{ at: now, until: days ? addDays(now, days) : null, reason, by, liftedAt: null }, ...p.suspensions], updatedAt: now };
}

export function liftSuspension(p: Partner, by: string, now: string): Partner {
  assertTransition(p.status, "active");
  void by;
  return { ...p, status: "active", suspensions: p.suspensions.map((s, i) => (i === 0 && !s.liftedAt ? { ...s, liftedAt: now } : s)), updatedAt: now };
}

/** timed suspensions end by themselves */
export function autoLift(p: Partner, now: string): Partner {
  const cur = p.suspensions[0];
  if (p.status === "suspended" && cur && !cur.liftedAt && cur.until && cur.until <= now && !expiredDocs(p, now).length) return liftSuspension(p, "system", now);
  return p;
}

export const suspensionsInYear = (p: Partner, now: string) => p.suspensions.filter((s) => daysBetween(s.at, now) <= 365).length;
export const shouldProposeBan = (p: Partner, policy: PlatformPolicy, now: string) => p.status !== "banned" && suspensionsInYear(p, now) >= policy.tiers.banAfterSuspensions;

export function ban(p: Partner, reason: string, by: string, secondBy: string | null, policy: PlatformPolicy, now: string): Partner {
  assertTransition(p.status, "banned");
  if (by === "system") throw new Error("a ban is never automatic");
  if (policy.admin.policyChangeNeedsTwo && (!secondBy || secondBy === by)) throw new Error("a ban needs a second, different platform user");
  if (reason.trim().length < 10) throw new Error("a reason of at least 10 characters is required");
  return { ...p, status: "banned", suspensions: [{ at: now, until: null, reason: { ar: reason, en: reason }, by, liftedAt: null }, ...p.suspensions], updatedAt: now };
}

/* ───────── appeals ───────── */

export function appealDeadline(p: Partner, target: AppealTarget, targetId: string, policy: PlatformPolicy): string | null {
  const w = policy.tiers.appealWindowDays;
  if (target === "suspension") return p.suspensions[0] ? addDays(p.suspensions[0].at, w) : null;
  if (target === "warning") {
    const x = p.warnings.find((y) => y.id === targetId);
    return x ? addDays(x.at, w) : null;
  }
  if (target === "demotion") {
    const ev = [...p.tierHistory].reverse().find((e) => e.cause === "demotion");
    return ev ? addDays(ev.at, w) : null;
  }
  return null;
}

export function openAppeal(p: Partner, a: { id: string; target: AppealTarget; targetId: string; message: string }, policy: PlatformPolicy, now: string): Partner {
  if (a.message.trim().length < 10) throw new Error("explain the appeal in at least 10 characters");
  if (p.appeals.some((x) => x.target === a.target && x.targetId === a.targetId)) throw new Error("an appeal for this already exists");
  const dl = appealDeadline(p, a.target, a.targetId, policy);
  if (dl && now > dl) throw new Error("the appeal window has passed");
  const ap: PartnerAppeal = { id: a.id, target: a.target, targetId: a.targetId, message: a.message, at: now, status: "open", decidedAt: null, decidedBy: null, decision: "" };
  return { ...p, appeals: [ap, ...p.appeals], updatedAt: now };
}

export function decideAppeal(p: Partner, id: string, accept: boolean, by: string, decision: string, now: string): Partner {
  const ap = p.appeals.find((x) => x.id === id);
  if (!ap || ap.status !== "open") throw new Error("no open appeal");
  let next: Partner = { ...p, appeals: p.appeals.map((x) => (x.id === id ? { ...x, status: accept ? "accepted" : "rejected", decidedAt: now, decidedBy: by, decision } : x)), updatedAt: now };
  if (accept) {
    if (ap.target === "suspension" && next.status === "suspended") next = liftSuspension(next, by, now);
    if (ap.target === "warning") next = { ...next, warnings: next.warnings.filter((w) => w.id !== ap.targetId) };
    if (ap.target === "demotion") {
      const ev = [...next.tierHistory].reverse().find((e) => e.cause === "demotion");
      if (ev?.from) next = { ...next, tier: ev.from, tierSince: now, tierHistory: [...next.tierHistory, { at: now, from: next.tier, to: ev.from, cause: "manual", by, note: "appeal accepted" }] };
    }
  }
  return next;
}

export const appealOverdue = (a: PartnerAppeal, policy: PlatformPolicy, now: string) => a.status === "open" && daysBetween(a.at, now) * 24 > policy.tiers.appealSlaHours;

/* ───────── document expiry ───────── */

export type ExpiryState = "valid" | "expiring" | "expired" | "none";
export function expiryState(d: PartnerDocument, now: string, soonDays = 30): ExpiryState {
  if (!d.expiresAt) return "none";
  const left = daysBetween(now, d.expiresAt);
  return left <= 0 ? "expired" : left <= soonDays ? "expiring" : "valid";
}
export const expiredDocs = (p: Partner, now: string) => p.docs.filter((d) => expiryState(d, now) === "expired");

/** reminders due today: the doc's days-left crosses one of the reminder marks (30/14/3) */
export function expiryReminders(p: Partner, policy: PlatformPolicy, now: string): { slot: PartnerDocument["slot"]; daysLeft: number; label: Localized }[] {
  const marks = policy.tiers.docExpiryReminderDays;
  return p.docs
    .filter((d) => d.expiresAt)
    .map((d) => ({ d, left: Math.ceil(daysBetween(now, d.expiresAt as string)) }))
    .filter(({ left }) => left > 0 && marks.includes(left))
    .map(({ d, left }) => ({ slot: d.slot, daysLeft: left, label: { ar: `${SLOT_LABEL[d.slot].ar} هتنتهي بعد ${left} يوم`, en: `${SLOT_LABEL[d.slot].en} expires in ${left} day(s)` } }));
}

/** H3.9: expired past the grace → warn or suspend (per policy). Returns the partner unchanged when nothing applies. */
export function enforceExpiry(p: Partner, policy: PlatformPolicy, now: string, warnId: string): { partner: Partner; action: "none" | "warned" | "suspended" } {
  if (p.status !== "active") return { partner: p, action: "none" };
  const late = expiredDocs(p, now).filter((d) => daysBetween(d.expiresAt as string, now) >= policy.tiers.expiredDocGraceDays);
  if (!late.length) return { partner: p, action: "none" };
  const names: Localized = { ar: late.map((d) => SLOT_LABEL[d.slot].ar).join("، "), en: late.map((d) => SLOT_LABEL[d.slot].en).join(", ") };
  if (policy.kinds[p.kind].tiers.expiredDocAction === "suspend")
    return { partner: suspend(p, { ar: `مستندات منتهية: ${names.ar}`, en: `Expired documents: ${names.en}` }, null, "system", now), action: "suspended" };
  if (p.warnings.some((w) => w.kpi === "docs" && w.expiresAt > now)) return { partner: p, action: "none" };
  return { partner: issueWarning(p, { ar: `جدّد: ${names.ar}`, en: `Renew: ${names.en}` }, policy, now, { kpi: "docs", id: warnId }).partner, action: "warned" };
}

/* ───────── next tier progress (portals) ───────── */

export interface TierProgress {
  next: PartnerTier | null;
  items: { key: KpiKey; have: number; need: number; dir: "min" | "max"; ok: boolean; pct: number }[];
  /** the one criterion with the biggest gap */
  focus: KpiKey | null;
}

const progressPct = (g: Gap) => {
  if (g.ok) return 100;
  if (g.dir === "min") return g.need > 0 ? Math.max(0, Math.min(99, Math.round((g.have / g.need) * 100))) : 100;
  return g.have > 0 ? Math.max(0, Math.min(99, Math.round((g.need / g.have) * 100))) : 100;
};

export function tierProgress(p: Partner, policy: PlatformPolicy, now: string): TierProgress {
  const ladder = tiersOf(p.kind);
  const i = ladder.indexOf(p.tier);
  const next = i >= 0 && i < ladder.length - 1 ? ladder[i + 1] : null;
  if (!next) return { next: null, items: [], focus: null };
  let gs: Gap[] = [];
  if (p.kind === "restaurant") {
    const r = policy.tiers.restaurant;
    const req = policy.kinds.restaurant.apply.requiredDocs;
    const g = (key: KpiKey, have: number, need: number): Gap => ({ key, have, need, dir: "min", ok: have >= need });
    if (next === "verified") gs = [g("docs", req.filter((s) => p.docs.some((d) => d.slot === s && d.status === "accepted")).length, req.length), g("jobs", p.kpis.jobs, r.verifiedAfterOrders)];
    else if (next === "partner") gs = [g("months", monthsActive(p, now), r.partnerAfterMonths), g("punctuality", p.kpis.paymentPunctualityPct, r.partnerMinPunctuality)];
    else gs = [g("branches", p.branches, r.chainMinBranches)];
  } else {
    const kp = policy.kinds[p.kind].tiers;
    if (next === "approved") {
      gs = [...gaps(p, kp.approvedMin, now, false), { key: "jobs", have: p.kpis.jobs, need: kp.probationMinJobs, dir: "min", ok: p.kpis.jobs >= kp.probationMinJobs }];
    } else gs = gaps(p, kp.goldMin, now, true);
  }
  const items = gs.map((g) => ({ ...g, pct: progressPct(g) }));
  const open = items.filter((x) => !x.ok).sort((a, b) => a.pct - b.pct);
  return { next, items, focus: open[0]?.key ?? null };
}
