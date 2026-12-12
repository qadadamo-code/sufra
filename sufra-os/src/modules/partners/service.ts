/**
 * Partners & Trust actions: every screen calls these. Each one applies the pure rules (checks, scoring, tiers, escrow,
 * disputes, ratings, credit) to the store in one commit and writes the audit trail. Errors are thrown as plain Errors
 * with an English message; screens show a localized toast.
 */
import type { DisputeReason, Escrow, InfoRequest, LedgerEntry, Partner, PartnerApplication, PartnerAppeal, PartnerDocument, PartnerKind, PartnerRef, PartnersState, PartnerTier, PlatformPolicy, RejectReason, TrustReceipt, TrustTxn, DocSlot, AppealTarget, RiskFlag } from "@/data/partnerTypes";
import type { Localized } from "@/data/types";
import type { Units } from "@/lib/money";
import { uuid } from "@/lib/id";
import { commit, getState, nextCode, now } from "./store";
import { firstTier, policyProblems } from "./policy";
import { stepsFor, gradeQuiz } from "./checklist";
import { partyOfApp, runChecks, stepProblems, type KnownParty } from "./checks";
import { acceptanceScore, autoApproveDecision, riskScore } from "./scoring";
import { acknowledgeWarning, addHours, applyTier, autoLift, ban as banRule, decideAppeal as decideAppealRule, enforceExpiry, issueWarning, liftSuspension, openAppeal as openAppealRule, overrideTier as overrideRule, suspend as suspendRule } from "./tiers";
import { createEscrow, fund, onReceipt, releaseDue, settleFrozen, freeze, refund as refundRule, release as releaseRule } from "./escrow";
import { acceptOffer as acceptOfferRule, addEvidence as addEvidenceRule, closeDispute, decide as decideRule, disputeMoney, escalate as escalateRule, isOpen, openDispute as openDisputeRule, post, respond as respondRule, sameRef, tick as tickDispute, type DecideInput } from "./disputes";
import { rate as rateRule, reveal } from "./ratings";
import { nudgeFor, refreshFlags } from "./smart";

const L = (ar: string, en: string): Localized => ({ ar, en });

/* ───────── helpers ───────── */

function knownParties(s: PartnersState): KnownParty[] {
  return [
    ...s.applications.map(partyOfApp),
    ...s.partners.map((p) => ({ id: p.id, status: p.status, phone: p.phone, taxId: "", nationalId: "", bankHash: p.bank?.hash ?? null, plates: p.vehicles.map((v) => v.plate.replace(/\s+/g, "").toUpperCase()) })),
  ];
}

const setApp = (s: PartnersState, a: PartnerApplication): PartnersState => ({ ...s, applications: s.applications.map((x) => (x.id === a.id ? a : x)) });
const setPartner = (s: PartnersState, p: Partner): PartnersState => ({ ...s, partners: s.partners.map((x) => (x.id === p.id ? p : x)) });
const setEscrow = (s: PartnersState, e: Escrow): PartnersState => ({ ...s, escrows: s.escrows.map((x) => (x.id === e.id ? e : x)) });
const setTxn = (s: PartnersState, t: TrustTxn): PartnersState => ({ ...s, txns: s.txns.map((x) => (x.id === t.id ? t : x)) });

const appOf = (id: string) => {
  const a = getState().applications.find((x) => x.id === id);
  if (!a) throw new Error("application not found");
  return a;
};
const partnerOf = (id: string) => {
  const p = getState().partners.find((x) => x.id === id);
  if (!p) throw new Error("partner not found");
  return p;
};
export const partnerByRef = (s: PartnersState, r: PartnerRef) => s.partners.find((p) => sameRef(p.ref, r)) ?? null;

function rescore(a: PartnerApplication, s: PartnersState, policy: PlatformPolicy, at: string): PartnerApplication {
  const known = knownParties(s);
  const checks = runChecks(a, known, policy, at);
  return { ...a, checks, score: acceptanceScore(a, checks, policy, at).total, risk: riskScore(a, checks, known, at).score };
}

const RESUME_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function resumeCode(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => RESUME_ALPHABET[x % RESUME_ALPHABET.length]).join("");
}

/* ───────── H1: applications ───────── */

export function newApplication(kind: PartnerKind, source: PartnerApplication["source"] = "web"): PartnerApplication {
  const policy = getState().policy;
  if (!policy.kinds[kind].apply.enabled) throw new Error("applications are closed for this type");
  const at = now();
  const a: PartnerApplication = {
    id: uuid(),
    code: nextCode("P"),
    kind,
    status: "draft",
    source,
    step: 0,
    profile: { name: "", legalName: "", contactName: "", phone: "", email: "", governorate: "cairo", city: "", address: "", base: null, taxId: "", commercialRegistry: "", nationalId: "", yearsInBusiness: 0, branches: 1, references: "", monthlyVolume: 0 },
    categories: [],
    vehicles: [],
    areas: [],
    bank: null,
    docs: [],
    terms: null,
    quiz: null,
    otpVerifiedAt: null,
    resumeCode: resumeCode(),
    checks: [],
    score: null,
    risk: null,
    assignee: null,
    slaDueAt: null,
    infoRequests: [],
    ticks: {},
    decision: null,
    pendingApproval: null,
    events: [{ at, by: "applicant", action: "application.created", data: { source } }],
    partnerId: null,
    nudges: [],
    createdAt: at,
    updatedAt: at,
    submittedAt: null,
  };
  commit((s) => ({ ...s, applications: [a, ...s.applications] }), [{ actor: "applicant", action: "application.created", entity: "application", entityId: a.id, after: { kind, source } }]);
  return a;
}

/** autosave (H1.8). Locked once submitted, except the fields an info request reopened. */
export function saveApplication(a: PartnerApplication, changed: string[] = []): PartnerApplication {
  const cur = appOf(a.id);
  if (cur.status !== "draft" && cur.status !== "info_requested") throw new Error("the application is locked");
  const at = now();
  const next = { ...a, updatedAt: at, events: changed.length ? [...a.events, { at, by: "applicant", action: "application.step_saved", data: { fields: changed } }] : a.events };
  commit((s) => setApp(s, next));
  return next;
}

export function resumeApplication(code: string): PartnerApplication | null {
  const c = code.trim().toUpperCase();
  const s = getState();
  const a = s.applications.find((x) => x.resumeCode === c || x.code === c);
  if (!a) return null;
  if (a.status === "draft" && (Date.parse(now()) - Date.parse(a.updatedAt)) / 86_400_000 > s.policy.apply.draftTtlDays) return null;
  commit((st) => st, [{ actor: "applicant", action: "application.resumed", entity: "application", entityId: a.id }]);
  return a;
}

const phoneKey = (x: string) => x.replace(/\D/g, "").slice(-10);

/**
 * /join "resume by code" in the local demo: the resume code + the applicant's mobile + the demo SMS code (DEMO_OTP).
 * Anything that does not match → null (same answer for an unknown code, another phone, a wrong code, a closed draft).
 * In the cloud the same check runs on the server (/api/partners action "resume", real SMS code) → adoptApplication.
 */
export function resumeWithPhone(code: string, phone: string, otp: string): PartnerApplication | null {
  if (otp.trim() !== DEMO_OTP) return null;
  const c = code.trim().toUpperCase();
  const a = getState().applications.find((x) => x.resumeCode === c);
  if (!a || (a.status !== "draft" && a.status !== "info_requested")) return null;
  const k = phoneKey(phone);
  if (k.length !== 10 || phoneKey(a.profile.phone ?? "") !== k) return null;
  return resumeApplication(c);
}

/** cloud: the draft /api/partners returned after the applicant's phone code → into this device's state */
export function adoptApplication(a: PartnerApplication): PartnerApplication {
  commit((s) => ({ ...s, applications: [a, ...s.applications.filter((x) => x.id !== a.id)] }), [{ actor: "applicant", action: "application.resumed", entity: "application", entityId: a.id, after: { via: "server" } }]);
  return a;
}

/** H1.9: the code is sent by SMS/WhatsApp in production; the demo code works when no provider is configured */
export const DEMO_OTP = "000000";
export function verifyOtp(appId: string, code: string): boolean {
  if (code !== DEMO_OTP) return false;
  const at = now();
  commit((s) => setApp(s, { ...appOf(appId), otpVerifiedAt: at, updatedAt: at }), [{ actor: "applicant", action: "otp.verified", entity: "application", entityId: appId }]);
  return true;
}

export function takeQuiz(appId: string, answers: number[]) {
  const s = getState();
  const a = appOf(appId);
  const g = gradeQuiz(answers, s.policy.kinds[a.kind].apply.quizPassPct);
  const prev = a.quiz?.attempts ?? 0;
  if (prev >= 3 && !a.quiz?.passed) throw new Error("no attempts left");
  if (a.quiz && !a.quiz.passed && (Date.parse(now()) - Date.parse(a.quiz.at)) / 3_600_000 < 24) throw new Error("retry after 24 hours");
  const quiz = { answers, score: g.score, passed: g.passed, at: now(), attempts: prev + 1 };
  commit((st) => setApp(st, { ...a, quiz, updatedAt: quiz.at }), [{ actor: "applicant", action: "quiz.taken", entity: "application", entityId: a.id, after: { score: g.score } }]);
  return { ...g, attempts: quiz.attempts };
}

export function acceptTerms(appId: string, name: string) {
  const s = getState();
  const a = appOf(appId);
  if (name.trim().length < 3) throw new Error("type your full name");
  const terms = { version: s.policy.apply.termsVersion, acceptedAt: now(), name: name.trim(), device: typeof navigator !== "undefined" ? navigator.platform || "web" : "web", method: s.policy.kinds[a.kind].apply.requireOtp ? ("checkbox+otp" as const) : ("checkbox" as const) };
  commit((st) => setApp(st, { ...a, terms, updatedAt: terms.acceptedAt }), [{ actor: "applicant", action: "terms.accepted", entity: "application", entityId: a.id, after: { version: terms.version } }]);
}

/** H1.10: submit — checks, score, risk, then auto-approve (S.2) or the review queue (H2.4) */
export function submitApplication(appId: string): PartnerApplication {
  const s = getState();
  const policy = s.policy;
  const at = now();
  const a0 = appOf(appId);
  if (a0.status !== "draft" && a0.status !== "info_requested") throw new Error("already submitted");
  const problems = stepsFor(a0.kind).filter((st) => st !== "review").flatMap((st) => stepProblems(a0, st, policy, at));
  if (problems.length) throw new Error(problems[0].en);
  let a = rescore({ ...a0, submittedAt: a0.submittedAt ?? at }, s, policy, at);
  if (policy.review.duplicateAction === "block" && a.checks.some((c) => c.id.startsWith("duplicate_") && c.matches?.length)) throw new Error("a partner with the same details already exists");
  if (a0.status === "info_requested") {
    const open = a.infoRequests.findIndex((r) => !r.answeredAt);
    const paused = open >= 0 ? Date.parse(at) - Date.parse(a.infoRequests[open].at) : 0;
    a = { ...a, status: "under_review", infoRequests: a.infoRequests.map((r, i) => (i === open ? { ...r, answeredAt: at } : r)), slaDueAt: a.slaDueAt ? new Date(Date.parse(a.slaDueAt) + paused).toISOString() : addHours(at, policy.kinds[a.kind].review.slaHours), updatedAt: at, events: [...a.events, { at, by: "applicant", action: "review.info_answered" }] };
    commit((st) => setApp(st, a), [{ actor: "applicant", action: "review.info_answered", entity: "application", entityId: a.id }]);
    return a;
  }
  const auto = autoApproveDecision(a, a.checks, a.score ?? 0, a.risk ?? 100, policy);
  a = { ...a, status: "submitted", updatedAt: at, events: [...a.events, { at, by: "applicant", action: "application.submitted", data: { score: a.score, risk: a.risk } }] };
  commit((st) => setApp(st, a), [{ actor: "applicant", action: "application.submitted", entity: "application", entityId: a.id, after: { score: a.score, risk: a.risk } }]);
  if (auto.auto) return approve(a.id, "auto", [], "auto-approved (low risk)", true);
  const reviewers = reviewersOf(getState());
  const assignee = policy.review.autoAssign === "round_robin" && reviewers.length ? reviewers[getState().applications.filter((x) => x.assignee).length % reviewers.length] : null;
  a = { ...a, status: "under_review", slaDueAt: addHours(at, policy.kinds[a.kind].review.slaHours), assignee, events: [...a.events, { at, by: "system", action: "review.queued", data: { assignee } }] };
  commit((st) => setApp(st, a), [{ actor: "system", action: "review.assigned", entity: "application", entityId: a.id, after: { assignee } }]);
  return a;
}

export const REVIEWERS = ["منى (المنصة)", "طارق (المنصة)"];
const reviewersOf = (_s: PartnersState) => REVIEWERS;

export function withdraw(appId: string) {
  const a = appOf(appId);
  commit((s) => setApp(s, { ...a, status: "withdrawn", updatedAt: now() }), [{ actor: "applicant", action: "application.withdrawn", entity: "application", entityId: a.id, before: { status: a.status } }]);
}

/** documents: attach / replace a file in a slot (the file itself goes to the private bucket via ./docs.ts) */
export function putDocument(target: { appId?: string; partnerId?: string }, d: Omit<PartnerDocument, "history" | "status" | "note">) {
  const at = now();
  const upsert = (docs: PartnerDocument[]): PartnerDocument[] => {
    const old = docs.find((x) => x.slot === d.slot);
    const next: PartnerDocument = { ...d, status: "uploaded", note: "", history: old ? [{ path: old.path, uploadedAt: old.uploadedAt, status: old.status }, ...old.history] : [] };
    return [...docs.filter((x) => x.slot !== d.slot), next];
  };
  if (target.appId) {
    const a = appOf(target.appId);
    commit((s) => setApp(s, { ...a, docs: upsert(a.docs), updatedAt: at }), [{ actor: "applicant", action: "doc.uploaded", entity: "application", entityId: a.id, after: { slot: d.slot } }]);
  } else if (target.partnerId) {
    const p = partnerOf(target.partnerId);
    commit((s) => setPartner(s, { ...p, docs: upsert(p.docs), updatedAt: at }), [{ actor: p.name, action: "doc.uploaded", entity: "partner", entityId: p.id, after: { slot: d.slot } }]);
  }
}

/* ───────── H2: review ───────── */

export function assign(appId: string, who: string, by: string) {
  const a = appOf(appId);
  commit((s) => setApp(s, { ...a, assignee: who, events: [...a.events, { at: now(), by, action: "review.assigned", data: { who } }] }), [{ actor: by, action: "review.assigned", entity: "application", entityId: a.id, before: { assignee: a.assignee }, after: { assignee: who } }]);
}

export function tick(appId: string, item: string, by: string) {
  const a = appOf(appId);
  const ticks = { ...a.ticks };
  if (ticks[item]) delete ticks[item];
  else ticks[item] = { by, at: now() };
  commit((s) => setApp(s, { ...a, ticks }), [{ actor: by, action: "review.ticked", entity: "application", entityId: a.id, after: { item, on: !!ticks[item] } }]);
}

export function rerunChecks(appId: string, by: string) {
  const s = getState();
  const a = rescore(appOf(appId), s, s.policy, now());
  commit((st) => setApp(st, a), [{ actor: by, action: "checks.ran", entity: "application", entityId: a.id, after: { score: a.score, risk: a.risk } }]);
  return a;
}

export function requestInfo(appId: string, items: string[], message: string, by: string) {
  const s = getState();
  const a = appOf(appId);
  if (a.status !== "under_review" && a.status !== "submitted") throw new Error("only a case under review");
  if (a.infoRequests.length >= s.policy.review.maxInfoRounds) throw new Error("the maximum number of info rounds is reached — decide the case");
  if (message.trim().length < 5) throw new Error("write what is needed");
  const r: InfoRequest = { at: now(), by, items, message, answeredAt: null };
  commit((st) => setApp(st, { ...a, status: "info_requested", infoRequests: [...a.infoRequests, r], events: [...a.events, { at: r.at, by, action: "review.info_requested", data: { items } }] }), [{ actor: by, action: "review.info_requested", entity: "application", entityId: a.id, after: { items } }]);
}

export function setDocStatus(target: { appId?: string; partnerId?: string }, slot: DocSlot, status: "accepted" | "rejected", note: string, by: string) {
  if (status === "rejected" && note.trim().length < 3) throw new Error("write why the document is rejected");
  const f = (docs: PartnerDocument[]) => docs.map((d) => (d.slot === slot ? { ...d, status, note } : d));
  if (target.appId) {
    const a = appOf(target.appId);
    commit((s) => setApp(s, { ...a, docs: f(a.docs) }), [{ actor: by, action: `doc.${status}`, entity: "application", entityId: a.id, after: { slot, note } }]);
  } else if (target.partnerId) {
    const p = partnerOf(target.partnerId);
    commit((s) => setPartner(s, { ...p, docs: f(p.docs) }), [{ actor: by, action: `doc.${status}`, entity: "partner", entityId: p.id, after: { slot, note } }]);
  }
}

export function logDocView(entityId: string, slot: DocSlot, by: string) {
  commit((s) => s, [{ actor: by, action: "doc.viewed", entity: "document", entityId, after: { slot } }]);
}

/** create the partner record from an approved application */
function partnerFromApp(a: PartnerApplication, at: string, refId: string | null): Partner {
  const id = uuid();
  const tier = firstTier(a.kind);
  return {
    id,
    code: a.code.replace(/^P-/, "PR-"),
    kind: a.kind,
    ref: { kind: a.kind, refId: refId ?? id },
    name: a.profile.name,
    phone: a.profile.phone,
    governorate: a.profile.governorate,
    status: "active",
    tier,
    tierSince: at,
    activeSince: at,
    belowSince: null,
    kpis: { jobs: 0, onTimePct: 100, cancelPct: 0, complaintsPer100: 0, rating: 0, ratingCount: 0, paymentPunctualityPct: 100, disputesLostPct: 0, windowDays: 30, jobsLast14: 0, jobsPrev14: 0, lastJobAt: null },
    tierHistory: [{ at, from: null, to: tier, cause: "approval", by: "platform", note: "" }],
    warnings: [],
    suspensions: [],
    appeals: [],
    docs: a.docs.map((d) => ({ ...d, status: d.status === "uploaded" ? "accepted" : d.status })),
    bank: a.bank,
    areas: a.areas,
    vehicles: a.vehicles,
    categories: a.categories,
    branches: a.profile.branches,
    applicationId: a.id,
    credit: a.kind === "restaurant" ? { monthsActive: 0, avgMonthlyPurchases: a.profile.monthlyVolume, latePayments90d: 0, bounced90d: 0, disputesLost90d: 0, overdueDays: 0, outstanding: 0 } : null,
    accessCode: String(100000 + Math.floor(Math.random() * 900000)),
    fingerprints: [],
    createdAt: at,
    updatedAt: at,
  };
}

function approve(appId: string, by: string, reasons: RejectReason[], note: string, auto = false, refId: string | null = null): PartnerApplication {
  const at = now();
  const a = appOf(appId);
  const p = partnerFromApp(a, at, refId);
  const next: PartnerApplication = { ...a, status: "active", partnerId: p.id, decision: { outcome: "approved", reasons, note, by, at, secondBy: a.pendingApproval?.by ?? null }, pendingApproval: null, events: [...a.events, { at, by, action: auto ? "review.auto_approved" : "review.decided", data: { outcome: "approved" } }] };
  commit((s) => ({ ...setApp(s, next), partners: [p, ...s.partners] }), [{ actor: by, action: auto ? "review.auto_approved" : "review.decided", entity: "application", entityId: a.id, before: { status: a.status }, after: { status: "active", partnerId: p.id, tier: p.tier } }]);
  return next;
}

/**
 * H2.6: decide. Approvals of risky cases (risk ≥ fourEyesAboveRisk) need two different reviewers: the first records
 * `pendingApproval`; the second completes it. A score under the minimum needs a written note.
 */
export function decide(appId: string, outcome: "approved" | "rejected", reasons: RejectReason[], note: string, by: string, opts: { refId?: string } = {}): PartnerApplication | "needs_second" {
  const s = getState();
  const a = appOf(appId);
  if (!["submitted", "under_review", "info_requested"].includes(a.status)) throw new Error("this case is already decided");
  const kp = s.policy.kinds[a.kind].review;
  if (outcome === "rejected") {
    if (!reasons.length) throw new Error("pick at least one reason");
    const at = now();
    const next: PartnerApplication = { ...a, status: "rejected", decision: { outcome, reasons, note, by, at, secondBy: null }, pendingApproval: null, events: [...a.events, { at, by, action: "review.decided", data: { outcome, reasons } }] };
    commit((st) => setApp(st, next), [{ actor: by, action: "review.decided", entity: "application", entityId: a.id, before: { status: a.status }, after: { status: "rejected", reasons } }]);
    return next;
  }
  const required = Object.keys(a.ticks);
  void required;
  if ((a.score ?? 0) < kp.minScoreToApprove && note.trim().length < 10) throw new Error("the score is below the minimum: write why you approve (10+ characters)");
  if ((a.risk ?? 0) >= s.policy.review.fourEyesAboveRisk) {
    if (!a.pendingApproval) {
      commit((st) => setApp(st, { ...a, pendingApproval: { by, at: now() }, events: [...a.events, { at: now(), by, action: "review.first_approval" }] }), [{ actor: by, action: "review.first_approval", entity: "application", entityId: a.id }]);
      return "needs_second";
    }
    if (a.pendingApproval.by === by) throw new Error("a second, different reviewer must approve");
  }
  return approve(appId, by, reasons, note, false, opts.refId ?? null);
}

export const cooldownUntil = (a: PartnerApplication, policy: PlatformPolicy) => (a.status === "rejected" && a.decision ? addHours(a.decision.at, policy.kinds[a.kind].review.rejectCooldownDays * 24) : null);

/* ───────── H3: lifecycle ───────── */

export function warn(partnerId: string, reason: Localized, by: string, severe = false) {
  const s = getState();
  const p = partnerOf(partnerId);
  const r = issueWarning(p, reason, s.policy, now(), { id: uuid(), severe, by });
  commit((st) => setPartner(st, r.partner), [{ actor: by, action: "warning.issued", entity: "partner", entityId: p.id, after: { reason: reason.ar, severe } }, ...(r.suspended ? [{ actor: by, action: "status.suspended", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: "suspended" } }] : [])]);
  return r.suspended;
}

export function suspendPartner(partnerId: string, reason: Localized, days: number | null, by: string) {
  const p = partnerOf(partnerId);
  const next = suspendRule(p, reason, days, by, now());
  commit((s) => setPartner(s, next), [{ actor: by, action: "status.suspended", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: "suspended", days } }]);
}

export function liftPartner(partnerId: string, by: string) {
  const p = partnerOf(partnerId);
  const next = liftSuspension(p, by, now());
  commit((s) => setPartner(s, next), [{ actor: by, action: "status.lifted", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: "active" } }]);
}

export function banPartner(partnerId: string, reason: string, by: string, secondBy: string | null) {
  const s = getState();
  const p = partnerOf(partnerId);
  const next = banRule(p, reason, by, secondBy, s.policy, now());
  commit((st) => setPartner(st, next), [{ actor: by, action: "status.banned", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: "banned", secondBy } }]);
}

export function overrideTier(partnerId: string, to: PartnerTier, note: string, by: string) {
  const p = partnerOf(partnerId);
  const next = overrideRule(p, to, by, note, now());
  commit((s) => setPartner(s, next), [{ actor: by, action: "tier.changed", entity: "partner", entityId: p.id, before: { tier: p.tier }, after: { tier: to, note } }]);
}

export function ackWarning(partnerId: string, warningId: string) {
  const p = partnerOf(partnerId);
  commit((s) => setPartner(s, acknowledgeWarning(p, warningId, now())), [{ actor: p.name, action: "warning.acknowledged", entity: "partner", entityId: p.id, after: { warningId } }]);
}

export function openAppeal(partnerId: string, target: AppealTarget, targetId: string, message: string) {
  const s = getState();
  const p = partnerOf(partnerId);
  const next = openAppealRule(p, { id: uuid(), target, targetId, message }, s.policy, now());
  commit((st) => setPartner(st, next), [{ actor: p.name, action: "appeal.opened", entity: "partner", entityId: p.id, after: { target } }]);
}

export function decideAppeal(partnerId: string, appealId: string, accept: boolean, decision: string, by: string) {
  const p = partnerOf(partnerId);
  const next = decideAppealRule(p, appealId, accept, by, decision, now());
  commit((s) => setPartner(s, next), [{ actor: by, action: "appeal.decided", entity: "partner", entityId: p.id, after: { appealId, accept } }]);
}

export const openAppeals = (s: PartnersState): { partner: Partner; appeal: PartnerAppeal }[] => s.partners.flatMap((p) => p.appeals.filter((a) => a.status === "open").map((appeal) => ({ partner: p, appeal })));

/* ───────── H4: trust ───────── */

/** a transaction from another module (Market order, Logistics shipment); with escrow when the policy says so */
export function recordTransaction(x: { kind: TrustTxn["kind"]; refId: string; buyer: PartnerRef; seller: PartnerRef; carrier?: PartnerRef | null; amount: Units; funded?: boolean }): TrustTxn {
  const s = getState();
  const existing = s.txns.find((t) => t.kind === x.kind && t.refId === x.refId);
  if (existing) return existing;
  const at = now();
  const t: TrustTxn = { id: uuid(), code: nextCode("TX"), kind: x.kind, refId: x.refId, buyer: x.buyer, seller: x.seller, carrier: x.carrier ?? null, amount: x.amount, status: "placed", placedAt: at, deliveredAt: null, receipt: null, escrowId: null };
  let e: Escrow | null = null;
  if (s.policy.kinds[x.seller.kind].trust.escrowEnabled) {
    e = createEscrow(uuid(), t.id, x.buyer, x.seller, x.amount, at);
    if (x.funded !== false) e = fund(e, "system", at);
    t.escrowId = e.id;
  }
  commit((st) => ({ ...st, txns: [t, ...st.txns], escrows: e ? [e, ...st.escrows] : st.escrows }), [{ actor: "system", action: "txn.recorded", entity: "txn", entityId: t.id, after: { refId: x.refId, escrow: !!e } }]);
  return t;
}

export function markDelivered(txnId: string, by: string) {
  const t = getState().txns.find((x) => x.id === txnId);
  if (!t) throw new Error("transaction not found");
  if (t.status !== "placed" && t.status !== "in_transit") throw new Error("already delivered");
  commit((s) => setTxn(s, { ...t, status: "delivered", deliveredAt: now() }), [{ actor: by, action: "txn.delivered", entity: "txn", entityId: t.id }]);
}

/** H4.2: proof of receipt → escrow release (scheduled by the seller's tier); a short receipt freezes + opens a dispute */
export function confirmReceipt(txnId: string, r: Omit<TrustReceipt, "at" | "auto"> & { auto?: boolean }) {
  const s = getState();
  const t = s.txns.find((x) => x.id === txnId);
  if (!t) throw new Error("transaction not found");
  if (t.status !== "delivered" && t.status !== "in_transit" && t.status !== "placed") throw new Error("already received");
  if (!s.policy.kinds[t.seller.kind].trust.receiptMethods.includes(r.method) && !r.auto) throw new Error("this proof method is not allowed");
  if (r.shortAmount < 0 || r.shortAmount > t.amount) throw new Error("the short amount is out of range");
  const at = now();
  const receipt: TrustReceipt = { ...r, at, auto: !!r.auto };
  let next: TrustTxn = { ...t, status: r.shortAmount > 0 ? "disputed" : "received", deliveredAt: t.deliveredAt ?? at, receipt };
  const seller = partnerByRef(s, t.seller);
  let escrow = t.escrowId ? s.escrows.find((e) => e.id === t.escrowId) ?? null : null;
  if (escrow && escrow.state !== "pending_funding") escrow = onReceipt(escrow, receipt, t.seller.kind, seller?.tier ?? null, s.policy, at);
  commit((st) => {
    let x = setTxn(st, next);
    if (escrow) x = setEscrow(x, escrow);
    return x;
  }, [{ actor: r.by, action: "txn.received", entity: "txn", entityId: t.id, after: { method: r.method, short: r.shortAmount, escrow: escrow?.state } }]);
  if (r.shortAmount > 0) {
    openDispute({ txnId: t.id, openedBy: t.buyer, against: t.seller, reason: "short_qty", claimed: r.shortAmount, description: "نقص عند الاستلام (تلقائي)" }, "system", { skipFreeze: true });
    next = getState().txns.find((x) => x.id === t.id)!;
  }
  return next;
}

export function openDispute(x: { txnId: string; openedBy: PartnerRef; against: PartnerRef; reason: DisputeReason; claimed: Units; description: string }, by: string, opts: { skipFreeze?: boolean } = {}) {
  const s = getState();
  const t = s.txns.find((y) => y.id === x.txnId);
  if (!t) throw new Error("transaction not found");
  const d = openDisputeRule({ id: uuid(), code: nextCode("DSP"), txn: t, ...x }, s.disputes, s.policy, now());
  const e0 = t.escrowId ? getState().escrows.find((e) => e.id === t.escrowId) ?? null : null;
  const e = e0 && !opts.skipFreeze && ["held", "release_scheduled", "frozen"].includes(e0.state) && sameRef(x.openedBy, t.buyer) ? freeze(e0, x.claimed, by, now()) : e0;
  commit((st) => {
    let y: PartnersState = { ...setTxn(st, { ...t, status: "disputed" }), disputes: [d, ...st.disputes] };
    if (e) y = setEscrow(y, e);
    return y;
  }, [{ actor: by, action: "dispute.opened", entity: "dispute", entityId: d.id, after: { txn: t.code, claimed: x.claimed, reason: x.reason } }]);
  return d;
}

const disputeOf = (id: string) => {
  const d = getState().disputes.find((x) => x.id === id);
  if (!d) throw new Error("dispute not found");
  return d;
};
const setDispute = (s: PartnersState, d: PartnersState["disputes"][number]): PartnersState => ({ ...s, disputes: s.disputes.map((x) => (x.id === d.id ? d : x)) });

export function respondDispute(id: string, by: PartnerRef, note: string, offer: Units | null) {
  const d = respondRule(disputeOf(id), by, note, offer, now());
  commit((s) => setDispute(s, d), [{ actor: by.refId, action: "dispute.responded", entity: "dispute", entityId: id, after: { offer } }]);
}

export function addEvidence(id: string, by: string, kind: "photo" | "document" | "note" | "gps", note: string, path: string | null) {
  const d = addEvidenceRule(disputeOf(id), { id: uuid(), by, kind, path, note, at: now() });
  commit((s) => setDispute(s, d), [{ actor: by, action: "dispute.evidence", entity: "dispute", entityId: id }]);
}

export function escalateDispute(id: string, by: string, note: string) {
  const d = escalateRule(disputeOf(id), by, note, now());
  commit((s) => setDispute(s, d), [{ actor: by, action: "dispute.escalated", entity: "dispute", entityId: id }]);
}

/** money of a final dispute: escrow settlement + ledger lines + the txn closes */
function settleDisputeMoney(s: PartnersState, d: PartnersState["disputes"][number], by: string): PartnersState {
  const t = s.txns.find((x) => x.id === d.txnId)!;
  let e = t.escrowId ? s.escrows.find((x) => x.id === t.escrowId) ?? null : null;
  const m = disputeMoney(d, t, e?.frozen ?? 0);
  if (e && e.state === "frozen" && e.frozen > 0) e = settleFrozen(e, m.toPayee, m.toPayer, by, now());
  let ledger = s.ledger;
  for (const l of m.ledger) ledger = post(ledger, { ...l, id: uuid(), at: now() } as LedgerEntry);
  let next: PartnersState = { ...setTxn(s, { ...t, status: "closed" }), ledger };
  if (e) next = setEscrow(next, e);
  return next;
}

export function acceptOffer(id: string, by: PartnerRef) {
  const d = acceptOfferRule(disputeOf(id), by, now());
  commit((s) => settleDisputeMoney(setDispute(s, d), d, by.refId), [{ actor: by.refId, action: "dispute.settled", entity: "dispute", entityId: id, after: { settlement: d.settlement } }]);
}

export function decideDispute(id: string, x: DecideInput, by: string) {
  const s = getState();
  const d0 = disputeOf(id);
  const t = s.txns.find((y) => y.id === d0.txnId)!;
  const d = decideRule(d0, x, t, by, s.policy, now());
  commit((st) => {
    let next = settleDisputeMoney(setDispute(st, d), d, by);
    // the losing side's KPI
    const loser = x.outcome === "respondent" ? d.openedBy : d.against;
    const lp = partnerByRef(next, loser);
    if (lp) next = setPartner(next, { ...lp, kpis: { ...lp.kpis, disputesLostPct: Math.min(100, lp.kpis.disputesLostPct + 1) }, credit: lp.credit ? { ...lp.credit, disputesLost90d: lp.credit.disputesLost90d + 1 } : null });
    return next;
  }, [{ actor: by, action: "dispute.decided", entity: "dispute", entityId: id, after: { outcome: x.outcome, award: d.decision?.award, penalty: x.penalty } }]);
}

export function closeDisputeCase(id: string, by: string) {
  const d = closeDispute(disputeOf(id), by, now());
  commit((s) => setDispute(s, d), [{ actor: by, action: "dispute.closed", entity: "dispute", entityId: id }]);
}

export function forceEscrow(escrowId: string, action: "release" | "refund", by: string, note: string) {
  const e0 = getState().escrows.find((e) => e.id === escrowId);
  if (!e0) throw new Error("escrow not found");
  if (note.trim().length < 5) throw new Error("write the reason");
  const e = action === "release" ? releaseRule(e0, null, by, now(), note) : refundRule(e0, null, by, now(), note);
  commit((s) => setEscrow(s, e), [{ actor: by, action: `escrow.${action}`, entity: "escrow", entityId: e.id, before: { state: e0.state }, after: { state: e.state } }]);
}

export function rateTxn(txnId: string, from: PartnerRef, to: PartnerRef, stars: number, tags: string[], comment: string) {
  const s = getState();
  const t = s.txns.find((x) => x.id === txnId);
  if (!t) throw new Error("transaction not found");
  const ratings = rateRule(t, { id: uuid(), from, to, stars, tags, comment }, s.ratings, s.policy, now());
  commit((st) => ({ ...st, ratings }), [{ actor: from.refId, action: "rating.created", entity: "txn", entityId: t.id, after: { stars } }]);
}

export function postLedger(e: Omit<LedgerEntry, "id" | "at" | "reversedBy">, by: string) {
  const entry: LedgerEntry = { ...e, id: uuid(), at: now(), reversedBy: null };
  commit((s) => ({ ...s, ledger: post(s.ledger, entry) }), [{ actor: by, action: "ledger.posted", entity: "ledger", entityId: entry.id, after: { type: e.type, amount: e.amount, ref: e.ref } }]);
}

/* ───────── H6: policy & flags ───────── */

export function savePolicy(p: PlatformPolicy, by: string) {
  const problems = policyProblems(p);
  if (problems.length) throw new Error(problems[0].en);
  const before = getState().policy;
  commit((s) => ({ ...s, policy: { ...p, version: before.version + 1, updatedAt: now(), updatedBy: by } }), [{ actor: by, action: "policy.changed", entity: "policy", entityId: String(before.version + 1), before: { version: before.version }, after: { version: before.version + 1 } }]);
}

export function setFlagStatus(id: string, status: RiskFlag["status"], by: string) {
  commit((s) => ({ ...s, flags: s.flags.map((f) => (f.id === id ? { ...f, status } : f)) }), [{ actor: by, action: `flag.${status}`, entity: "flag", entityId: id }]);
}

/* ───────── the nightly run (also on demand from the control room) ───────── */

export interface RunReport {
  promoted: number;
  demoted: number;
  lifted: number;
  expiredActions: number;
  disputesEscalated: number;
  escrowsReleased: number;
  autoReceipts: number;
  nudges: number;
  flags: number;
}

export function runDaily(by = "system"): RunReport {
  const r: RunReport = { promoted: 0, demoted: 0, lifted: 0, expiredActions: 0, disputesEscalated: 0, escrowsReleased: 0, autoReceipts: 0, nudges: 0, flags: 0 };
  const at = now();
  commit((s0) => {
    let s = s0;
    const policy = s.policy;
    // partners: timed suspensions, document expiry, tiers
    const partners = s.partners.map((p0) => {
      let p = autoLift(p0, at);
      if (p.status !== p0.status) r.lifted++;
      const ex = enforceExpiry(p, policy, at, uuid());
      if (ex.action !== "none") r.expiredActions++;
      p = ex.partner;
      const t = applyTier(p, policy, at, by);
      if (t.event) t.event.cause === "demotion" ? r.demoted++ : r.promoted++;
      return t.partner;
    });
    s = { ...s, partners };
    // receipts nobody confirmed → auto-confirmed after N hours
    for (const t of s.txns.filter((x) => x.status === "delivered" && x.deliveredAt && (Date.parse(at) - Date.parse(x.deliveredAt)) / 3_600_000 >= policy.trust.autoConfirmReceiptHours)) {
      const receipt: TrustReceipt = { method: "otp", at, by: "system", geo: null, photo: null, shortAmount: 0, auto: true };
      s = setTxn(s, { ...t, status: "received", receipt });
      const e = t.escrowId ? s.escrows.find((x) => x.id === t.escrowId) : null;
      if (e && (e.state === "held" || e.state === "release_scheduled")) s = setEscrow(s, onReceipt(e, receipt, t.seller.kind, partnerByRef(s, t.seller)?.tier ?? null, policy, at));
      r.autoReceipts++;
    }
    // dispute clocks
    s = { ...s, disputes: s.disputes.map((d) => { const n = tickDispute(d, at); if (n !== d) r.disputesEscalated++; return n; }) };
    // what partners recorded in the cloud without moving money (they never write escrow / ledger rows):
    //   a dispute opened by the buyer → freeze the claim; a confirmed receipt → schedule / make the release
    for (const d of s.disputes.filter((x) => x.status === "open" || x.status === "responded" || x.status === "escalated")) {
      const t = s.txns.find((x) => x.id === d.txnId);
      const e = t?.escrowId ? s.escrows.find((x) => x.id === t.escrowId) : null;
      if (t && e && sameRef(d.openedBy, t.buyer) && (e.state === "held" || e.state === "release_scheduled")) {
        try { s = setEscrow(s, freeze(e, d.claimed, by, at)); } catch { /* nothing left to freeze */ }
      }
    }
    for (const t of s.txns.filter((x) => x.receipt && (x.status === "received" || x.status === "disputed"))) {
      const e = t.escrowId ? s.escrows.find((x) => x.id === t.escrowId) : null;
      if (e && e.state === "held" && !e.releaseAt) s = setEscrow(s, onReceipt(e, t.receipt!, t.seller.kind, partnerByRef(s, t.seller)?.tier ?? null, policy, at));
    }
    // settlements agreed in the partner portal (cloud: the partner cannot move money) → escrow + ledger now
    for (const d of s.disputes.filter((x) => x.status === "resolved" && x.settlement !== null)) {
      const t = s.txns.find((x) => x.id === d.txnId);
      if (t && t.status !== "closed") s = settleDisputeMoney(s, d, by);
    }
    // escrow releases due
    s = { ...s, escrows: s.escrows.map((e) => { const n = releaseDue(e, at); if (n !== e) r.escrowsReleased++; return n; }) };
    // ratings whose window ended are revealed
    let ratings = s.ratings;
    for (const t of s.txns) ratings = reveal(ratings, t, policy, at);
    s = { ...s, ratings };
    // onboarding nudges (recorded; sending is WhatsApp/SMS when configured)
    s = { ...s, applications: s.applications.map((a) => { const n = nudgeFor(a, policy, at); if (!n) return a; r.nudges++; return { ...a, nudges: [...a.nudges, { at, channel: n.channel, step: n.step }] }; }) };
    // fraud flags
    const flags = refreshFlags(s.flags, s.partners, s.txns, s.ratings, policy, at);
    r.flags = flags.filter((f) => f.status === "open").length;
    return { ...s, flags };
  }, [{ actor: by, action: "daily.run", entity: "system", entityId: at.slice(0, 10) }]);
  return r;
}

export const openDisputesOf = (s: PartnersState, ref: PartnerRef) => s.disputes.filter((d) => isOpen(d) && (sameRef(d.against, ref) || sameRef(d.openedBy, ref)));
export { L as loc };
