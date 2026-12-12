/**
 * Generic Egyptian demo data for Partners & Trust: suppliers, shipping & delivery companies, independent drivers and
 * restaurants at every tier/status, a review queue (overdue, info requested, duplicates), escrows in every state,
 * disputes on each clock, ratings (incl. a manipulation pair) and a collusion pattern. Dates are relative to `now`.
 */
import type { BankDetails, Partner, PartnerApplication, PartnerDocument, PartnerKind, PartnerKpis, PartnerRef, PartnersState, PartnerTier, PartnerVehicle, ServiceArea, TrustDispute, TrustRating, TrustTxn, DocSlot, Escrow } from "@/data/partnerTypes";
import { DEMO_RESTAURANT_ID } from "@/data/seedIds";
import { seedId } from "@/lib/id";
import { major } from "@/lib/money";
import { defaultPolicy } from "./policy";
import { governorate } from "./checklist";
import { partyOfApp, runChecks } from "./checks";
import { acceptanceScore, riskScore } from "./scoring";
import { createEscrow, fund, freeze, release, scheduleRelease, settleFrozen } from "./escrow";
import { addDays, addHours } from "./tiers";
import { refreshFlags } from "./smart";

const sid = (k: string) => seedId(`partners:${k}`);

const doc = (slot: DocSlot, orgId: string, now: string, o: Partial<PartnerDocument> = {}): PartnerDocument => ({
  slot,
  fileName: `${slot}.jpg`,
  mime: "image/jpeg",
  size: 420_000,
  path: `${orgId}/${slot}/${sid(`${orgId}:${slot}`)}.jpg`,
  uploadedAt: addDays(now, -40),
  issuedAt: slot === "criminal_record" ? addDays(now, -30) : addDays(now, -400),
  expiresAt: ["photo", "national_id_back", "commercial_registry", "bank_letter", "fleet_list"].includes(slot) ? null : addDays(now, 300),
  status: "accepted",
  note: "",
  history: [],
  ...o,
});

const kpis = (o: Partial<PartnerKpis> = {}): PartnerKpis => ({ jobs: 40, onTimePct: 94, cancelPct: 3, complaintsPer100: 2, rating: 4.5, ratingCount: 30, paymentPunctualityPct: 0, disputesLostPct: 2, windowDays: 30, jobsLast14: 18, jobsPrev14: 20, lastJobAt: null, ...o });

const bank = (n: number, holder: string, verified = true): BankDetails => ({ method: "bank", bankName: n % 2 ? "البنك الأهلي المصري" : "بنك مصر", holder, last4: String(1000 + n * 37).slice(-4), hash: `demo-bank-${n}`, verified });

interface PSeed {
  key: string;
  kind: PartnerKind;
  refId?: string;
  name: string;
  phone: string;
  gov: string;
  tier: PartnerTier;
  status?: Partner["status"];
  monthsAgo: number;
  k?: Partial<PartnerKpis>;
  bankN?: number;
  docs?: DocSlot[];
  docPatch?: Partial<Record<DocSlot, Partial<PartnerDocument>>>;
  vehicles?: PartnerVehicle[];
  categories?: string[];
  branches?: number;
  credit?: Partner["credit"];
  fingerprints?: string[];
}

function partner(x: PSeed, now: string): Partner {
  const id = sid(`p:${x.key}`);
  const policy = defaultPolicy(now);
  const slots = x.docs ?? policy.kinds[x.kind].apply.requiredDocs;
  const g = governorate(x.gov);
  const activeSince = addDays(now, -30 * x.monthsAgo);
  const areas: ServiceArea[] = [{ governorate: x.gov }, ...(x.kind === "driver" && g ? [{ governorate: x.gov, center: g.center, radiusKm: 8 }] : [])];
  return {
    id,
    code: `PR-${x.key.toUpperCase().slice(0, 6)}`,
    kind: x.kind,
    ref: { kind: x.kind, refId: x.refId ?? id },
    name: x.name,
    phone: x.phone,
    governorate: x.gov,
    status: x.status ?? "active",
    tier: x.tier,
    tierSince: addDays(now, -Math.min(30 * x.monthsAgo, 45)),
    activeSince,
    belowSince: null,
    kpis: kpis({ lastJobAt: addDays(now, -1), ...x.k }),
    tierHistory: [{ at: activeSince, from: null, to: x.kind === "restaurant" ? "trial" : "probation", cause: "approval", by: "platform", note: "" }],
    warnings: [],
    suspensions: [],
    appeals: [],
    docs: slots.map((s) => doc(s, id, now, x.docPatch?.[s])),
    bank: x.kind === "restaurant" ? null : bank(x.bankN ?? x.key.length + 3, x.name),
    areas,
    vehicles: x.vehicles ?? [],
    categories: x.categories ?? [],
    branches: x.branches ?? 1,
    applicationId: null,
    credit: x.credit ?? null,
    accessCode: "123456",
    fingerprints: x.fingerprints ?? [`fp-${x.key}`],
    createdAt: activeSince,
    updatedAt: addDays(now, -1),
  };
}

const V = (type: PartnerVehicle["type"], plate: string, kg: number, chilled = false): PartnerVehicle => ({ type, plate, capacityKg: kg, chilled, licenceExpiresAt: null });

function blankApp(id: string, code: string, kind: PartnerKind, now: string, createdDaysAgo: number): PartnerApplication {
  return {
    id,
    code,
    kind,
    status: "draft",
    source: "web",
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
    resumeCode: code.replace(/\D/g, "").slice(-4) + "SFRA",
    checks: [],
    score: null,
    risk: null,
    assignee: null,
    slaDueAt: null,
    infoRequests: [],
    ticks: {},
    decision: null,
    pendingApproval: null,
    events: [{ at: addDays(now, -createdDaysAgo), by: "applicant", action: "application.created" }],
    partnerId: null,
    nudges: [],
    createdAt: addDays(now, -createdDaysAgo),
    updatedAt: addDays(now, -createdDaysAgo),
    submittedAt: null,
  };
}

export function seedPartners(now: string): PartnersState {
  const policy = defaultPolicy(now);
  const R = DEMO_RESTAURANT_ID;
  const P: PSeed[] = [
    { key: "delta-veg", kind: "supplier", name: "مزارع الدلتا للخضار والفاكهة", phone: "01001234501", gov: "qalyubia", tier: "gold", monthsAgo: 9, k: { jobs: 180, onTimePct: 98, cancelPct: 1, complaintsPer100: 0.6, rating: 4.8, ratingCount: 120 }, categories: ["vegetables"], bankN: 1 },
    { key: "nile-meat", kind: "supplier", name: "شركة النيل للحوم", phone: "01101234502", gov: "giza", tier: "approved", monthsAgo: 6, k: { jobs: 75, onTimePct: 93, cancelPct: 3, rating: 4.4 }, categories: ["meat", "poultry"], bankN: 2 },
    { key: "menoufia-dairy", kind: "supplier", name: "ألبان المنوفية", phone: "01201234503", gov: "monufia", tier: "probation", monthsAgo: 1, k: { jobs: 12, onTimePct: 92, cancelPct: 2, rating: 4.3, ratingCount: 8 }, categories: ["dairy"], bankN: 3 },
    { key: "obour-pack", kind: "supplier", name: "العبور للتعبئة والتغليف", phone: "01501234504", gov: "qalyubia", tier: "approved", monthsAgo: 5, k: { jobs: 60, onTimePct: 86, cancelPct: 6, rating: 4.0 }, categories: ["packaging"], bankN: 4, docPatch: { health_certificate: { expiresAt: addDays(now, 14) } } },
    { key: "hussein-bakery", kind: "supplier", name: "مخبز الحسين", phone: "01001234505", gov: "cairo", tier: "approved", monthsAgo: 4, k: { jobs: 52, rating: 4.6 }, categories: ["bakery"], bankN: 5, fingerprints: ["fp-shared-77"] },
    { key: "fast-freight", kind: "shipping_company", name: "النقل السريع للشحن", phone: "01001234506", gov: "cairo", tier: "approved", monthsAgo: 7, k: { jobs: 140, onTimePct: 95 }, vehicles: [V("van", "ن ب ص 4321", 1500), V("truck", "ق ر 778", 5000), V("chilled_van", "م ع 1122", 1200, true)], bankN: 6 },
    { key: "canal-cold", kind: "shipping_company", name: "مبرّدات القناة", phone: "01101234507", gov: "ismailia", tier: "probation", monthsAgo: 1, k: { jobs: 9, onTimePct: 91, ratingCount: 6 }, vehicles: [V("chilled_van", "س ع 9081", 1500, true), V("chilled_van", "س ع 9082", 1500, true)], bankN: 7 },
    { key: "masr-riders", kind: "delivery_company", name: "طيارين مصر", phone: "01201234508", gov: "cairo", tier: "gold", monthsAgo: 10, k: { jobs: 2400, onTimePct: 97.5, cancelPct: 1.2, complaintsPer100: 0.8, rating: 4.8, ratingCount: 900 }, vehicles: [V("motorbike", "ب ط 101", 20), V("motorbike", "ب ط 102", 20), V("motorbike", "ب ط 103", 20), V("motorbike", "ب ط 104", 20)], bankN: 8 },
    { key: "sekka", kind: "delivery_company", name: "سكة دليفري", phone: "01501234509", gov: "alexandria", tier: "approved", monthsAgo: 3, k: { jobs: 380, onTimePct: 88, cancelPct: 4, rating: 4.3 }, vehicles: [V("motorbike", "ر س 311", 20), V("motorbike", "ر س 312", 20), V("motorbike", "ر س 313", 20)], bankN: 9 },
    { key: "drv-ahmed", kind: "driver", name: "أحمد سعيد", phone: "01001234510", gov: "cairo", tier: "approved", monthsAgo: 4, k: { jobs: 320, onTimePct: 95 }, vehicles: [V("motorbike", "ل م ن 555", 20)], bankN: 10 },
    { key: "drv-mahmoud", kind: "driver", name: "محمود عبد الله", phone: "01101234511", gov: "giza", tier: "probation", monthsAgo: 0.6, k: { jobs: 25, onTimePct: 92, ratingCount: 12 }, vehicles: [V("motorbike", "ج ه 222", 20)], bankN: 11, docPatch: { criminal_record: { expiresAt: addDays(now, -9) } } },
    { key: "drv-karim", kind: "driver", name: "كريم حسن", phone: "01201234512", gov: "cairo", tier: "approved", status: "suspended", monthsAgo: 5, k: { jobs: 210, onTimePct: 78, cancelPct: 9, complaintsPer100: 5, rating: 3.6 }, vehicles: [V("motorbike", "ط ق 812", 20)], bankN: 12 },
    { key: "drv-mostafa", kind: "driver", name: "مصطفى علي", phone: "01501234513", gov: "alexandria", tier: "gold", monthsAgo: 8, k: { jobs: 900, onTimePct: 98, cancelPct: 1, complaintsPer100: 0.5, rating: 4.9, ratingCount: 400 }, vehicles: [V("car", "ع و 6060", 200)], bankN: 13 },
    { key: "drv-amr", kind: "driver", name: "عمرو فتحي", phone: "01001234514", gov: "giza", tier: "approved", monthsAgo: 3, k: { jobs: 140, jobsLast14: 2, jobsPrev14: 30, lastJobAt: addDays(now, -11) }, vehicles: [V("motorbike", "ف ص 4545", 20)], bankN: 1 },
    { key: "rest-demo", kind: "restaurant", refId: R, name: "مطعم سُفرة – الزمالك", phone: "01001234515", gov: "cairo", tier: "verified", monthsAgo: 4, k: { jobs: 64, paymentPunctualityPct: 96, rating: 4.6 }, branches: 1, credit: { monthsActive: 4, avgMonthlyPurchases: major(80_000), latePayments90d: 1, bounced90d: 0, disputesLost90d: 0, overdueDays: 0, outstanding: major(9_500) } },
    { key: "rest-koshary", kind: "restaurant", name: "كشري أبو طارق الجديد", phone: "01101234516", gov: "cairo", tier: "partner", monthsAgo: 8, k: { jobs: 220, paymentPunctualityPct: 99 }, branches: 2, credit: { monthsActive: 8, avgMonthlyPurchases: major(160_000), latePayments90d: 0, bounced90d: 0, disputesLost90d: 0, overdueDays: 0, outstanding: major(31_000) } },
    { key: "rest-grill", kind: "restaurant", name: "مشويات الإسكندرية", phone: "01201234517", gov: "alexandria", tier: "chain", monthsAgo: 12, k: { jobs: 800, paymentPunctualityPct: 97 }, branches: 5, credit: { monthsActive: 12, avgMonthlyPurchases: major(600_000), latePayments90d: 0, bounced90d: 0, disputesLost90d: 1, overdueDays: 0, outstanding: major(120_000) } },
    { key: "rest-cafe", kind: "restaurant", name: "كافيه الكورنيش", phone: "01001234505", gov: "cairo", tier: "trial", monthsAgo: 1, k: { jobs: 14, paymentPunctualityPct: 100 }, branches: 1, credit: { monthsActive: 1, avgMonthlyPurchases: major(20_000), latePayments90d: 0, bounced90d: 0, disputesLost90d: 0, overdueDays: 0, outstanding: 0 }, fingerprints: ["fp-shared-77"], docPatch: { tax_card: { status: "uploaded" } } },
  ];
  const partners = P.map((x) => partner(x, now));
  const byKey = (k: string) => partners.find((p) => p.id === sid(`p:${k}`))!;

  // karim: suspended after two warnings
  const karim = byKey("drv-karim");
  karim.warnings = [
    { id: sid("w1"), at: addDays(now, -20), reason: { ar: "نسبة الإلغاء 9%", en: "Cancellation rate 9%" }, kpi: "cancelPct", expiresAt: addDays(now, 70), acknowledgedAt: addDays(now, -19), severe: false },
    { id: sid("w2"), at: addDays(now, -8), reason: { ar: "شكاوى من التأخير", en: "Late-delivery complaints" }, kpi: "onTimePct", expiresAt: addDays(now, 82), acknowledgedAt: null, severe: false },
    { id: sid("w3"), at: addDays(now, -3), reason: { ar: "الالتزام بالمواعيد 78%", en: "On-time 78%" }, kpi: "onTimePct", expiresAt: addDays(now, 87), acknowledgedAt: null, severe: false },
  ];
  karim.suspensions = [{ at: addDays(now, -3), until: addDays(now, 4), reason: { ar: "تعدّى حد الإنذارات: الالتزام بالمواعيد 78%", en: "Warnings limit exceeded: on-time 78%" }, by: "system", liftedAt: null }];
  karim.appeals = [{ id: sid("ap1"), target: "suspension", targetId: "", message: "كان عندي عطل في الموتوسيكل الأسبوع ده ومعايا فاتورة الصيانة", at: addDays(now, -2), status: "open", decidedAt: null, decidedBy: null, decision: "" }];
  // obour: below approved thresholds (grace running)
  byKey("obour-pack").belowSince = addDays(now, -9);
  // the demo restaurant: tier history
  byKey("rest-demo").tierHistory.push({ at: addDays(now, -90), from: "trial", to: "verified", cause: "kpi", by: "system", note: "مستندات مقبولة وطلبات مدفوعة" });

  /* ───────── applications (the review queue) ───────── */
  const apps: PartnerApplication[] = [];
  const mk = (n: number, kind: PartnerKind, daysAgo: number, f: (a: PartnerApplication) => void) => {
    const a = blankApp(sid(`app:${n}`), `P-${String(900 + n).padStart(6, "0")}`, kind, now, daysAgo);
    f(a);
    apps.push(a);
  };
  const fullDocs = (a: PartnerApplication) => (a.docs = policy.kinds[a.kind].apply.requiredDocs.map((s) => ({ ...doc(s, a.id, now), status: "uploaded" as const, uploadedAt: a.updatedAt })));
  const submit = (a: PartnerApplication, hoursAgo: number) => {
    a.terms = { version: policy.apply.termsVersion, acceptedAt: addHours(now, -hoursAgo - 0.2), name: a.profile.contactName || a.profile.name, device: "Android", method: "checkbox+otp" };
    a.otpVerifiedAt = addHours(now, -hoursAgo - 0.3);
    a.submittedAt = addHours(now, -hoursAgo);
    a.updatedAt = a.submittedAt;
    a.status = "under_review";
    a.slaDueAt = addHours(a.submittedAt, policy.kinds[a.kind].review.slaHours);
    a.assignee = "فريق المراجعة";
    a.events.push({ at: a.submittedAt, by: "applicant", action: "application.submitted" });
  };
  const prof = (a: PartnerApplication, p: Partial<PartnerApplication["profile"]>) => (a.profile = { ...a.profile, ...p });

  mk(1, "supplier", 3, (a) => {
    prof(a, { name: "خضار الصعيد الطازة", legalName: "شركة خضار الصعيد الطازة", contactName: "حسن عبد الرحيم", phone: "01001112201", governorate: "asyut", base: { lat: 27.19, lng: 31.17 }, taxId: "512345678", yearsInBusiness: 6, references: "بنورّد لـ 12 مطعم في أسيوط وسوهاج" });
    a.categories = ["vegetables", "dry"];
    a.areas = [{ governorate: "asyut" }, { governorate: "sohag" }];
    a.bank = bank(31, "شركة خضار الصعيد الطازة");
    fullDocs(a);
    submit(a, 60); // overdue (48h SLA)
  });
  mk(2, "driver", 1, (a) => {
    prof(a, { name: "يوسف إبراهيم", legalName: "يوسف إبراهيم محمد", contactName: "يوسف إبراهيم", phone: "01101112202", governorate: "cairo", base: { lat: 30.06, lng: 31.25 }, nationalId: "29801150101234", yearsInBusiness: 4 });
    a.vehicles = [V("motorbike", "ي س 9090", 20)];
    a.areas = [{ governorate: "cairo", center: { lat: 30.06, lng: 31.25 }, radiusKm: 10 }];
    a.quiz = { answers: [1, 0, 1, 0, 0, 1, 1, 0], score: 100, passed: true, at: addHours(now, -20), attempts: 1 };
    a.bank = { ...bank(32, "يوسف إبراهيم محمد"), method: "wallet" };
    fullDocs(a);
    submit(a, 18); // due soon (24h SLA)
  });
  mk(3, "shipping_company", 5, (a) => {
    prof(a, { name: "الدلتا للنقل المبرّد", legalName: "الدلتا للنقل المبرد ش.م.م", contactName: "سامح نبيل", phone: "01201112203", governorate: "dakahlia", base: { lat: 31.04, lng: 31.38 }, taxId: "498765432", yearsInBusiness: 8, references: "عقود مع 3 موردين ألبان" });
    a.vehicles = [V("chilled_van", "د ن 3030", 1500, true), V("truck", "د ن 3031", 6000)];
    a.areas = [{ governorate: "dakahlia" }, { governorate: "gharbia" }, { governorate: "cairo" }];
    a.bank = bank(1, "الدلتا للنقل المبرد"); // SAME bank hash as a gold supplier → duplicate flag
    fullDocs(a);
    a.docs = a.docs.filter((d) => d.slot !== "insurance");
    submit(a, 70);
    a.status = "info_requested";
    a.infoRequests = [{ at: addHours(now, -30), by: "منى (المنصة)", items: ["insurance", "bank"], message: "محتاجين وثيقة التأمين، والحساب البنكي متسجّل لشريك تاني — وضّح العلاقة.", answeredAt: null }];
  });
  mk(4, "restaurant", 2, (a) => {
    prof(a, { name: "بيت المحشي", legalName: "مطعم بيت المحشي", contactName: "نادية سمير", phone: "01501112204", governorate: "giza", base: { lat: 30.01, lng: 31.21 }, taxId: "377788899", yearsInBusiness: 2, branches: 1, monthlyVolume: major(60_000) });
    a.areas = [{ governorate: "giza" }];
    fullDocs(a);
    submit(a, 30);
  });
  mk(5, "delivery_company", 0.5, (a) => {
    prof(a, { name: "وصّلها", legalName: "وصلها لخدمات التوصيل", contactName: "علاء رمضان", phone: "01001234510", governorate: "cairo", base: { lat: 30.05, lng: 31.24 }, taxId: "123", yearsInBusiness: 0 }); // phone of an existing driver + bad tax id
    a.vehicles = [V("motorbike", "ل م ن 555", 20)];
    a.areas = [{ governorate: "cairo" }];
    a.bank = bank(40, "شخص آخر");
    a.docs = [doc("commercial_registry", a.id, now, { status: "uploaded" })];
    submit(a, 2);
    a.createdAt = addHours(now, -2.05); // submitted in 3 minutes
  });
  mk(6, "supplier", 2, (a) => {
    prof(a, { name: "بحري للأسماك", contactName: "رضا", phone: "01101112206", governorate: "alexandria", taxId: "556677889" });
    a.categories = ["seafood"];
    a.step = 2;
    a.updatedAt = addHours(now, -30); // nudge due
  });
  mk(7, "driver", 9, (a) => {
    prof(a, { name: "شريف ممدوح", legalName: "شريف ممدوح", contactName: "شريف ممدوح", phone: "01201112207", governorate: "giza", nationalId: "30105012101235", yearsInBusiness: 2 });
    a.vehicles = [V("motorbike", "ش م 7070", 20)];
    a.areas = [{ governorate: "giza" }];
    fullDocs(a);
    submit(a, 200);
    a.status = "rejected";
    a.decision = { outcome: "rejected", reasons: ["criminal_record"], note: "الفيش والتشبيه فيه قضية", by: "منى (المنصة)", at: addHours(now, -180), secondBy: null };
  });
  mk(8, "supplier", 12, (a) => {
    prof(a, { name: "ألبان المنوفية", legalName: "ألبان المنوفية", contactName: "إيهاب", phone: "01201234503", governorate: "monufia", taxId: "611223344", yearsInBusiness: 5 });
    a.categories = ["dairy"];
    a.areas = [{ governorate: "monufia" }];
    a.bank = bank(3, "ألبان المنوفية");
    fullDocs(a);
    submit(a, 280);
    a.status = "active";
    a.partnerId = byKey("menoufia-dairy").id;
    a.decision = { outcome: "approved", reasons: [], note: "تمام", by: "منى (المنصة)", at: addHours(now, -250), secondBy: null };
  });

  const known = [...apps.map(partyOfApp), ...partners.map((p) => ({ id: p.id, status: p.status, phone: p.phone, taxId: "", nationalId: "", bankHash: p.bank?.hash ?? null, plates: p.vehicles.map((v) => v.plate.replace(/\s+/g, "").toUpperCase()) }))];
  for (const a of apps) {
    a.checks = runChecks(a, known, policy, now);
    a.score = acceptanceScore(a, a.checks, policy, now).total;
    a.risk = riskScore(a, a.checks, known, now).score;
  }

  /* ───────── trust: transactions, escrows, disputes, ratings ───────── */
  const rest = byKey("rest-demo").ref;
  const txns: TrustTxn[] = [];
  const escrows: Escrow[] = [];
  const disputes: TrustDispute[] = [];
  const ratings: TrustRating[] = [];
  const tx = (n: number, seller: PartnerRef, buyer: PartnerRef, egp: number, hoursAgo: number, st: TrustTxn["status"], carrier: PartnerRef | null = null) => {
    const t: TrustTxn = { id: sid(`t:${n}`), code: `TX-${String(5000 + n)}`, kind: "market_order", refId: sid(`mo:${n}`), buyer, seller, carrier, amount: major(egp), status: st, placedAt: addHours(now, -hoursAgo - 20), deliveredAt: st === "placed" || st === "in_transit" ? null : addHours(now, -hoursAgo), receipt: null, escrowId: null };
    let e = fund(createEscrow(sid(`e:${n}`), t.id, buyer, seller, t.amount, t.placedAt), "system", t.placedAt);
    if (st === "received" || st === "closed" || st === "disputed") t.receipt = { method: "otp", at: addHours(now, -hoursAgo + 0.5), by: "أمين المخزن", geo: null, photo: null, shortAmount: 0, auto: false };
    if (st === "closed") e = release(e, null, "system", addHours(now, -hoursAgo + 1));
    if (st === "received") e = scheduleRelease(e, addHours(now, 6), "system", addHours(now, -hoursAgo + 1));
    t.escrowId = e.id;
    txns.push(t);
    escrows.push(e);
    return {
      t,
      setE: (f: (e: Escrow) => Escrow) => {
        const i = escrows.findIndex((x) => x.id === e.id);
        escrows[i] = f(escrows[i]);
      },
    };
  };
  const veg = byKey("delta-veg").ref;
  const meat = byKey("nile-meat").ref;
  const dairy = byKey("menoufia-dairy").ref;
  const bakery = byKey("hussein-bakery").ref;
  const cafe = byKey("rest-cafe").ref;
  const fastF = byKey("fast-freight").ref;
  tx(1, veg, rest, 4_800, 2, "placed");
  tx(2, meat, rest, 12_500, 6, "in_transit", fastF);
  tx(3, dairy, rest, 3_200, 18, "received");
  for (let i = 4; i <= 9; i++) tx(i, veg, rest, 3_000 + i * 150, 24 * (i + 2), "closed");
  // open dispute (respond clock running) — short quantity on meat
  const d1 = tx(10, meat, rest, 9_600, 10, "disputed", fastF);
  d1.t.receipt = { ...d1.t.receipt!, shortAmount: major(1_200) };
  d1.setE((e) => freeze(e, major(1_200), "system", addHours(now, -9)));
  disputes.push({ id: sid("d1"), code: "DSP-000101", txnId: d1.t.id, openedBy: rest, against: meat, reason: "short_qty", claimed: major(1_200), description: "ناقص 4 كيلو لحمة كندوز من الطلب", status: "open", openedAt: addHours(now, -9), respondBy: addHours(now, 15), escalateAt: addHours(now, 39), decideBy: addHours(now, 63), timeline: [{ at: addHours(now, -9), by: rest.refId, action: "opened", note: "ناقص 4 كيلو لحمة كندوز من الطلب", amount: major(1_200) }], evidence: [{ id: sid("ev1"), by: rest.refId, kind: "photo", path: `${sid("d1")}/evidence/${sid("ev1")}.jpg`, note: "صورة الميزان عند الاستلام", at: addHours(now, -9) }], decision: null, settlement: null });
  // escalated dispute (decide clock) — quality on dairy
  const d2 = tx(11, dairy, rest, 2_400, 50, "disputed");
  d2.setE((e) => freeze(e, major(2_400), "system", addHours(now, -49)));
  disputes.push({ id: sid("d2"), code: "DSP-000102", txnId: d2.t.id, openedBy: rest, against: dairy, reason: "quality", claimed: major(2_400), description: "الجبنة وصلت ريحتها متغيرة", status: "escalated", openedAt: addHours(now, -49), respondBy: addHours(now, -25), escalateAt: addHours(now, -1), decideBy: addHours(now, 23), timeline: [{ at: addHours(now, -49), by: rest.refId, action: "opened", note: "الجبنة وصلت ريحتها متغيرة", amount: major(2_400) }, { at: addHours(now, -30), by: dairy.refId, action: "offer", note: "نعوّض نص المبلغ", amount: major(1_200) }, { at: addHours(now, -1), by: "system", action: "escalated", note: "not resolved before escalation time" }], evidence: [], decision: null, settlement: null });
  // decided dispute (history for the settlement suggestion)
  for (let i = 0; i < 3; i++) {
    const d = tx(12 + i, veg, rest, 1_500, 24 * (12 + i * 3), "closed");
    d.setE((e) => e);
    disputes.push({ id: sid(`dd${i}`), code: `DSP-00009${i}`, txnId: d.t.id, openedBy: rest, against: veg, reason: "quality", claimed: major(600), description: "طماطم مضروبة", status: "closed", openedAt: addHours(now, -24 * (12 + i * 3)), respondBy: addHours(now, -24 * (11 + i * 3)), escalateAt: addHours(now, -24 * (10 + i * 3)), decideBy: addHours(now, -24 * (9 + i * 3)), timeline: [], evidence: [], decision: { outcome: "split", award: major(300), penalty: 0, splitPct: 50, note: "تقسيم", by: "منى (المنصة)", at: addHours(now, -24 * (10 + i * 3)) }, settlement: null });
  }
  // collusion: the bakery sells nearly only to the café (they share a device fingerprint and a phone)
  for (let i = 0; i < 11; i++) {
    const c = tx(20 + i, bakery, cafe, 1_900, 24 * (i + 1), "closed");
    ratings.push({ id: sid(`rc${i}a`), txnId: c.t.id, from: cafe, to: bakery, stars: 5, tags: ["quality"], comment: "", at: addHours(now, -24 * (i + 1) + 2), revealedAt: addHours(now, -24 * (i + 1) + 3) });
    ratings.push({ id: sid(`rc${i}b`), txnId: c.t.id, from: bakery, to: cafe, stars: 5, tags: ["paid_fast"], comment: "", at: addHours(now, -24 * (i + 1) + 3), revealedAt: addHours(now, -24 * (i + 1) + 3) });
  }
  // a small settled split escrow for the money overview
  const sp = tx(40, dairy, cafe, 1_000, 200, "received");
  sp.t.status = "closed";
  sp.setE((e) => settleFrozen(freeze(e, major(1_000), "system", addHours(now, -190)), major(600), major(400), "منى (المنصة)", addHours(now, -150)));
  // normal ratings for the closed veg orders
  for (const t of txns.filter((x) => x.status === "closed" && x.seller.refId === veg.refId)) {
    ratings.push({ id: sid(`r:${t.id}:a`), txnId: t.id, from: rest, to: veg, stars: 5, tags: ["on_time", "quality"], comment: "", at: t.receipt?.at ?? now, revealedAt: t.receipt?.at ?? now });
    ratings.push({ id: sid(`r:${t.id}:b`), txnId: t.id, from: veg, to: rest, stars: 4, tags: ["easy_receiving"], comment: "", at: t.receipt?.at ?? now, revealedAt: t.receipt?.at ?? now });
  }

  const ledger = [
    { id: sid("l1"), party: byKey("drv-karim").ref, type: "penalty" as const, amount: -major(150), ref: "lgx:demo-sh-1:late", source: "logistics" as const, at: addDays(now, -6), note: "late delivery", reversedBy: null },
    { id: sid("l2"), party: cafe, type: "compensation" as const, amount: major(400), ref: "dispute:demo-split:comp", source: "dispute" as const, at: addHours(now, -150), note: "DSP-000080 تقسيم", reversedBy: null },
    { id: sid("l3"), party: byKey("masr-riders").ref, type: "bonus" as const, amount: major(1_000), ref: "kpi:masr-riders:gold", source: "kpi" as const, at: addDays(now, -15), note: "مكافأة المستوى الذهبي", reversedBy: null },
  ];

  const state: PartnersState = { version: 1, policy, applications: apps, partners, txns, escrows, disputes, ledger, ratings, flags: [], audit: [], seq: 1000 };
  state.flags = refreshFlags([], partners, txns, ratings, policy, now);
  return state;
}
