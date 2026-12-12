/**
 * Smart layer — fraud signals (duplicate bank accounts, rating manipulation, collusion), churn prediction, onboarding
 * nudges, next actions for the portals, the admin funnel and queue health. Deterministic and explainable; pure.
 */
import type { Localized } from "@/data/types";
import type { Escrow, LedgerEntry, Partner, PartnerApplication, PartnerKind, PlatformPolicy, RiskFlag, TrustDispute, TrustRating, TrustTxn } from "@/data/partnerTypes";
import { PARTNER_KINDS } from "@/data/partnerTypes";
import { STEP_LABEL, stepsFor, type StepId } from "./checklist";
import { stepProblems } from "./checks";
import { isOpen, sameRef } from "./disputes";
import { daysBetween, expiryState, tierProgress, KPI_LABEL, appealDeadline } from "./tiers";
import { SLOT_LABEL, TIER_LABEL } from "./policy";
import { free } from "./escrow";

/* ───────── fraud signals ───────── */

const flag = (kind: RiskFlag["kind"], ids: string[], severity: RiskFlag["severity"], detail: Localized, now: string): RiskFlag => ({
  id: `${kind}:${[...ids].sort().join("+")}`,
  kind,
  partnerIds: [...ids].sort(),
  severity,
  detail,
  at: now,
  status: "open",
});

export function duplicateFlags(partners: Partner[], now: string): RiskFlag[] {
  const out: RiskFlag[] = [];
  const group = (key: (p: Partner) => string | null, kind: RiskFlag["kind"], sev: RiskFlag["severity"], label: Localized) => {
    const by = new Map<string, Partner[]>();
    for (const p of partners) {
      const k = key(p);
      if (k) by.set(k, [...(by.get(k) ?? []), p]);
    }
    for (const ps of by.values()) if (ps.length > 1) out.push(flag(kind, ps.map((p) => p.id), sev, { ar: `${label.ar}: ${ps.map((p) => p.name).join("، ")}`, en: `${label.en}: ${ps.map((p) => p.name).join(", ")}` }, now));
  };
  group((p) => p.bank?.hash ?? null, "duplicate_bank", "high", { ar: "نفس الحساب البنكي", en: "Same bank account" });
  group((p) => (p.kind === "restaurant" ? null : p.phone), "duplicate_phone", "medium", { ar: "نفس الموبايل", en: "Same phone" });
  return out;
}

const refKey = (r: { kind: string; refId: string }) => `${r.kind}:${r.refId}`;

export function ratingFlags(ratings: TrustRating[], partners: Partner[], policy: PlatformPolicy, now: string): RiskFlag[] {
  const idOf = new Map(partners.map((p) => [refKey(p.ref), p.id]));
  const nameOf = new Map(partners.map((p) => [p.id, p.name]));
  const out: RiskFlag[] = [];
  const recent = (days: number) => ratings.filter((r) => daysBetween(r.at, now) <= days);
  // reciprocal 5★: A→B and B→A both five stars, repeatedly, within 14 days
  const fives = recent(14).filter((r) => r.stars === 5);
  const pairCount = new Map<string, number>();
  for (const r of fives) {
    const back = fives.filter((o) => o.txnId === r.txnId && sameRef(o.from, r.to) && sameRef(o.to, r.from));
    if (!back.length) continue;
    const a = idOf.get(refKey(r.from));
    const b = idOf.get(refKey(r.to));
    if (!a || !b || a > b) continue; // count each pair once
    const k = `${a}|${b}`;
    pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
  }
  for (const [k, n] of pairCount) {
    if (n < policy.admin.ratingReciprocalMin) continue;
    const [a, b] = k.split("|");
    out.push(flag("rating_reciprocal", [a, b], "medium", { ar: `${nameOf.get(a)} و ${nameOf.get(b)} بيدّوا بعض 5 نجوم (${n} مرة في 14 يوم)`, en: `${nameOf.get(a)} and ${nameOf.get(b)} trade 5★ (${n}× in 14 days)` }, now));
  }
  // burst: one rater rates the same target many times in 7 days
  const burst = new Map<string, number>();
  for (const r of recent(7)) {
    const k = `${refKey(r.from)}>${refKey(r.to)}`;
    burst.set(k, (burst.get(k) ?? 0) + 1);
  }
  for (const [k, n] of burst) {
    if (n < policy.admin.ratingBurstMin) continue;
    const [f, t] = k.split(">");
    const a = idOf.get(f);
    const b = idOf.get(t);
    if (!a || !b) continue;
    out.push(flag("rating_burst", [a, b], "low", { ar: `${n} تقييم من ${nameOf.get(a)} لـ ${nameOf.get(b)} في أسبوع`, en: `${n} ratings from ${nameOf.get(a)} to ${nameOf.get(b)} in a week` }, now));
  }
  return out;
}

/** H6.5: a seller whose volume is mostly one buyer, AND they share a bank/phone/device or trade 5★ — collusion */
export function collusionFlags(txns: TrustTxn[], partners: Partner[], ratings: TrustRating[], policy: PlatformPolicy, now: string): RiskFlag[] {
  const byRef = new Map(partners.map((p) => [refKey(p.ref), p]));
  const out: RiskFlag[] = [];
  const sellers = new Map<string, TrustTxn[]>();
  for (const t of txns) if (t.status !== "cancelled") sellers.set(refKey(t.seller), [...(sellers.get(refKey(t.seller)) ?? []), t]);
  for (const [sk, ts] of sellers) {
    if (ts.length < policy.admin.collusionMinTxns) continue;
    const total = ts.reduce((s, t) => s + t.amount, 0);
    const perBuyer = new Map<string, number>();
    for (const t of ts) perBuyer.set(refKey(t.buyer), (perBuyer.get(refKey(t.buyer)) ?? 0) + t.amount);
    for (const [bk, amt] of perBuyer) {
      const share = total ? amt / total : 0;
      if (share < policy.admin.collusionMinShare) continue;
      const s = byRef.get(sk);
      const b = byRef.get(bk);
      if (!s || !b) continue;
      const shared = (s.bank?.hash && s.bank.hash === b.bank?.hash) || s.phone === b.phone || s.fingerprints.some((f) => b.fingerprints.includes(f));
      const fives = ratings.filter((r) => r.stars === 5 && ((refKey(r.from) === sk && refKey(r.to) === bk) || (refKey(r.from) === bk && refKey(r.to) === sk))).length;
      const noDisputes = true;
      if (shared || (fives >= policy.admin.ratingReciprocalMin * 2 && noDisputes))
        out.push(flag("collusion", [s.id, b.id], shared ? "high" : "medium", { ar: `${Math.round(share * 100)}% من مبيعات ${s.name} لـ ${b.name}${shared ? " — وبيشتركوا في بنك/موبايل/جهاز" : " — وتقييمات 5 نجوم متبادلة"}`, en: `${Math.round(share * 100)}% of ${s.name}'s sales go to ${b.name}${shared ? " — sharing bank/phone/device" : " — with mutual 5★"}` }, now));
    }
  }
  return out;
}

/** all fraud flags, keeping the status of flags already reviewed */
export function refreshFlags(prev: RiskFlag[], partners: Partner[], txns: TrustTxn[], ratings: TrustRating[], policy: PlatformPolicy, now: string): RiskFlag[] {
  const fresh = [...duplicateFlags(partners, now), ...ratingFlags(ratings, partners, policy, now), ...collusionFlags(txns, partners, ratings, policy, now)];
  const old = new Map(prev.map((f) => [f.id, f]));
  // one flag per id (a pair can trip the same rule twice, e.g. a rating burst seen from both sides)
  const seen = new Set<string>();
  const once = fresh.filter((f) => !seen.has(f.id) && !!seen.add(f.id));
  return once.map((f) => (old.has(f.id) ? { ...f, status: old.get(f.id)!.status, at: old.get(f.id)!.at } : f));
}

/* ───────── churn ───────── */

export interface Churn {
  score: number;
  level: "low" | "medium" | "high";
  reasons: Localized[];
}

export function churnRisk(p: Partner, disputes: TrustDispute[], now: string): Churn {
  if (p.status === "banned") return { score: 0, level: "low", reasons: [] };
  let s = 0;
  const reasons: Localized[] = [];
  const add = (n: number, r: Localized) => {
    s += n;
    reasons.push(r);
  };
  const idle = p.kpis.lastJobAt ? daysBetween(p.kpis.lastJobAt, now) : daysBetween(p.activeSince, now);
  if (idle > 14) add(35, { ar: `مفيش شغل من ${Math.floor(idle)} يوم`, en: `No work for ${Math.floor(idle)} days` });
  else if (idle > 7) add(15, { ar: `مفيش شغل من ${Math.floor(idle)} يوم`, en: `No work for ${Math.floor(idle)} days` });
  if (p.kpis.jobsPrev14 >= 4 && p.kpis.jobsLast14 < p.kpis.jobsPrev14 * 0.5) add(25, { ar: `الشغل نزل من ${p.kpis.jobsPrev14} لـ ${p.kpis.jobsLast14}`, en: `Jobs fell from ${p.kpis.jobsPrev14} to ${p.kpis.jobsLast14}` });
  if (p.kpis.ratingCount >= 5 && p.kpis.rating < 4) add(10, { ar: "تقييم منخفض", en: "Low rating" });
  if (p.warnings.some((w) => w.expiresAt > now)) add(10, { ar: "عنده إنذار", en: "Has a warning" });
  const lastDemotion = [...p.tierHistory].reverse().find((e) => e.cause === "demotion");
  if (lastDemotion && daysBetween(lastDemotion.at, now) < 30) add(15, { ar: "نزل مستوى قريب", en: "Recently demoted" });
  if (p.status === "suspended") add(15, { ar: "موقوف", en: "Suspended" });
  const open = disputes.filter((d) => isOpen(d) && (sameRef(d.against, p.ref) || sameRef(d.openedBy, p.ref))).length;
  if (open >= 2) add(10, { ar: `${open} نزاعات مفتوحة`, en: `${open} open disputes` });
  const score = Math.min(100, s);
  return { score, level: score < 30 ? "low" : score < 60 ? "medium" : "high", reasons };
}

/* ───────── onboarding nudges ───────── */

/** hour in Africa/Cairo */
export function cairoHour(iso: string): number {
  const h = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  return Number(h);
}
export function inQuietHours(iso: string, q: { from: string; to: string }): boolean {
  const h = cairoHour(iso);
  const f = Number(q.from.slice(0, 2));
  const t = Number(q.to.slice(0, 2));
  return f > t ? h >= f || h < t : h >= f && h < t;
}

export interface Nudge {
  step: StepId;
  channel: "whatsapp" | "sms" | "push";
  message: Localized;
}

export function nudgeFor(app: PartnerApplication, policy: PlatformPolicy, now: string): Nudge | null {
  const s = policy.smart;
  if (!s.nudgesEnabled || (app.status !== "draft" && app.status !== "info_requested")) return null;
  if ((Date.parse(now) - Date.parse(app.updatedAt)) / 3_600_000 < policy.apply.nudgeAfterHours) return null;
  if (inQuietHours(now, s.quietHours)) return null;
  const week = app.nudges.filter((n) => daysBetween(n.at, now) < 7).length;
  if (week >= s.nudgesMaxPerWeek) return null;
  const step = stepsFor(app.kind).find((st) => st !== "review" && stepProblems(app, st, policy, now).length > 0) ?? "review";
  const channel = s.nudgeChannels[week % s.nudgeChannels.length] ?? "whatsapp";
  const name = app.profile.contactName || app.profile.name || "";
  return {
    step,
    channel,
    message: app.status === "info_requested"
      ? { ar: `أهلاً ${name}، مستنيين منك بيانات إضافية علشان نكمّل مراجعة طلبك ${app.code}.`, en: `Hi ${name}, we need a little more info to finish reviewing ${app.code}.` }
      : { ar: `أهلاً ${name}، طلبك على سُفرة ناقصه خطوة «${STEP_LABEL[step].ar}». كمّله بكود ${app.resumeCode}.`, en: `Hi ${name}, your Sufra application is missing “${STEP_LABEL[step].en}”. Resume with code ${app.resumeCode}.` },
  };
}

/* ───────── portal: what to do next ───────── */

export interface NextAction {
  id: string;
  priority: number;
  label: Localized;
  to: "documents" | "disputes" | "warnings" | "appeal" | "kpis" | "payouts";
}

export function nextActions(p: Partner, disputes: TrustDispute[], policy: PlatformPolicy, now: string): NextAction[] {
  const out: NextAction[] = [];
  for (const d of disputes.filter((x) => (x.status === "open" || x.status === "responded") && sameRef(x.against, p.ref)))
    out.push({ id: `dispute:${d.id}`, priority: 100 - Math.max(0, (Date.parse(d.respondBy) - Date.parse(now)) / 3_600_000), label: { ar: `رد على النزاع ${d.code} قبل ${d.respondBy.slice(11, 16)}`, en: `Answer dispute ${d.code} before ${d.respondBy.slice(11, 16)}` }, to: "disputes" });
  for (const doc of p.docs) {
    const st = expiryState(doc, now);
    if (st === "expired") out.push({ id: `doc:${doc.slot}`, priority: 95, label: { ar: `${SLOT_LABEL[doc.slot].ar} منتهية — ارفع الجديدة`, en: `${SLOT_LABEL[doc.slot].en} expired — upload the new one` }, to: "documents" });
    else if (st === "expiring") out.push({ id: `doc:${doc.slot}`, priority: 70, label: { ar: `${SLOT_LABEL[doc.slot].ar} هتنتهي ${doc.expiresAt?.slice(0, 10)}`, en: `${SLOT_LABEL[doc.slot].en} expires ${doc.expiresAt?.slice(0, 10)}` }, to: "documents" });
    if (doc.status === "rejected") out.push({ id: `rej:${doc.slot}`, priority: 90, label: { ar: `أعد رفع ${SLOT_LABEL[doc.slot].ar}`, en: `Re-upload ${SLOT_LABEL[doc.slot].en}` }, to: "documents" });
  }
  for (const w of p.warnings.filter((x) => !x.acknowledgedAt && x.expiresAt > now)) out.push({ id: `warn:${w.id}`, priority: 80, label: { ar: `اقرأ الإنذار: ${w.reason.ar}`, en: `Read the warning: ${w.reason.en}` }, to: "warnings" });
  if (p.status === "suspended" && !p.appeals.some((a) => a.target === "suspension" && a.status === "open")) {
    const dl = appealDeadline(p, "suspension", "", policy);
    if (!dl || now <= dl) out.push({ id: "appeal", priority: 85, label: { ar: "تقدر تتظلّم من الإيقاف", en: "You can appeal the suspension" }, to: "appeal" });
  }
  if (policy.smart.suggestTier && p.status === "active") {
    const tp = tierProgress(p, policy, now);
    if (tp.next && tp.focus) {
      const it = tp.items.find((i) => i.key === tp.focus)!;
      out.push({ id: "tier", priority: 40, label: { ar: `علشان توصل «${TIER_LABEL[tp.next].ar}»: حسّن ${KPI_LABEL[it.key].ar} (${it.have} من ${it.need})`, en: `To reach “${TIER_LABEL[tp.next].en}”: improve ${KPI_LABEL[it.key].en} (${it.have} of ${it.need})` }, to: "kpis" });
    }
  }
  return out.sort((a, b) => b.priority - a.priority).slice(0, policy.portal.nextActionsMax);
}

/* ───────── payouts (portal) ───────── */

export function payoutSummary(p: Partner, escrows: Escrow[], ledger: LedgerEntry[]) {
  const mine = escrows.filter((e) => sameRef(e.payee, p.ref));
  const held = mine.filter((e) => ["held", "release_scheduled", "frozen"].includes(e.state)).reduce((s, e) => s + free(e), 0);
  const frozen = mine.reduce((s, e) => s + e.frozen, 0);
  const released = mine.reduce((s, e) => s + e.released, 0);
  const net = ledger.filter((l) => sameRef(l.party, p.ref)).reduce((s, l) => s + l.amount, 0);
  const next = mine.filter((e) => e.releaseAt && free(e) > 0).map((e) => e.releaseAt as string).sort()[0] ?? null;
  return { held, frozen, released, ledgerNet: net, nextReleaseAt: next };
}

/* ───────── admin: funnel & queue health ───────── */

export const IN_QUEUE: PartnerApplication["status"][] = ["submitted", "under_review", "info_requested"];

export type SlaState = "ok" | "due_soon" | "overdue" | "paused";
export function slaState(a: PartnerApplication, policy: PlatformPolicy, now: string): SlaState {
  if (a.status === "info_requested") return "paused";
  if (!a.slaDueAt || !IN_QUEUE.includes(a.status)) return "ok";
  const left = Date.parse(a.slaDueAt) - Date.parse(now);
  if (left < 0) return "overdue";
  return left < policy.kinds[a.kind].review.slaHours * 3_600_000 * 0.25 ? "due_soon" : "ok";
}

export interface FunnelRow {
  kind: PartnerKind | "all";
  applied: number;
  verified: number;
  active: number;
  rejected: number;
}

export function funnel(apps: PartnerApplication[], partners: Partner[], policy: PlatformPolicy, now: string, rangeDays = policy.admin.funnelRangeDays): FunnelRow[] {
  const inRange = apps.filter((a) => a.submittedAt && daysBetween(a.submittedAt, now) <= rangeDays);
  const row = (kind: PartnerKind | "all"): FunnelRow => {
    const xs = kind === "all" ? inRange : inRange.filter((a) => a.kind === kind);
    const approvedIds = new Set(xs.filter((a) => a.partnerId).map((a) => a.partnerId as string));
    return {
      kind,
      applied: xs.length,
      verified: xs.filter((a) => a.decision?.outcome === "approved").length,
      active: partners.filter((p) => approvedIds.has(p.id) && p.status === "active" && p.kpis.jobs > 0).length,
      rejected: xs.filter((a) => a.status === "rejected").length,
    };
  };
  return [row("all"), ...PARTNER_KINDS.map(row)];
}

export function queueHealth(apps: PartnerApplication[], policy: PlatformPolicy, now: string) {
  const q = apps.filter((a) => IN_QUEUE.includes(a.status));
  const decided = apps.filter((a) => a.decision && a.submittedAt);
  const hours = decided.map((a) => (Date.parse(a.decision!.at) - Date.parse(a.submittedAt!)) / 3_600_000).sort((a, b) => a - b);
  const within = decided.filter((a) => (Date.parse(a.decision!.at) - Date.parse(a.submittedAt!)) / 3_600_000 <= policy.kinds[a.kind].review.slaHours).length;
  const byAssignee = new Map<string, number>();
  for (const a of q) byAssignee.set(a.assignee ?? "—", (byAssignee.get(a.assignee ?? "—") ?? 0) + 1);
  const overdue = q.filter((a) => slaState(a, policy, now) === "overdue").length;
  return {
    waiting: q.length,
    overdue,
    dueSoon: q.filter((a) => slaState(a, policy, now) === "due_soon").length,
    paused: q.filter((a) => a.status === "info_requested").length,
    p50Hours: hours.length ? Math.round(hours[Math.floor(hours.length / 2)]) : null,
    withinSlaPct: decided.length ? Math.round((within / decided.length) * 100) : null,
    byAssignee: [...byAssignee.entries()].map(([who, n]) => ({ who, n })),
    alert: overdue >= policy.admin.queueAlertOverdue,
  };
}

/** queue order: overdue first, then risk, then age */
export function queueOrder(apps: PartnerApplication[], policy: PlatformPolicy, now: string): PartnerApplication[] {
  const rank = { overdue: 0, due_soon: 1, ok: 2, paused: 3 } as const;
  return apps
    .filter((a) => IN_QUEUE.includes(a.status))
    .sort((a, b) => rank[slaState(a, policy, now)] - rank[slaState(b, policy, now)] || (b.risk ?? 0) - (a.risk ?? 0) || (a.submittedAt ?? "").localeCompare(b.submittedAt ?? ""));
}

/** S.11: governorates where active partners of a kind are fewest (for the picker / landing) */
export function shortage(partners: Partner[], kind: PartnerKind, governorates: string[]): { governorate: string; count: number }[] {
  return governorates.map((g) => ({ governorate: g, count: partners.filter((p) => p.kind === kind && p.status === "active" && (p.governorate === g || p.areas.some((a) => a.governorate === g))).length })).sort((a, b) => a.count - b.count);
}
