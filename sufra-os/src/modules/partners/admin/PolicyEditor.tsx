/**
 * H6.5 policy settings per partner type + platform-wide settings. Every field is validated by policyProblems before
 * save; a save bumps the policy version and is audited (before/after).
 */
import { useState, type ReactNode } from "react";
import { Save, SlidersHorizontal } from "lucide-react";
import type { DocSlot, KindPolicy, PartnerKind, PlatformPolicy, ReceiptMethod, RestaurantLevel } from "@/data/partnerTypes";
import { PARTNER_KINDS, RESTAURANT_LEVELS } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Button, Card, CardHeader, Input, Select, Switch } from "@/ui";
import { usePartnersState } from "../store";
import { KIND_LABEL, policyProblems, SLOT_LABEL, TIER_LABEL, tiersOf } from "../policy";
import { savePolicy } from "../service";
import { useActor, useRun } from "../hooks";
import { Pill } from "../ui";

const ALL_SLOTS = Object.keys(SLOT_LABEL) as DocSlot[];
const RECEIPTS: ReceiptMethod[] = ["otp", "qr", "signature", "photo", "grn"];

function Num({ label, value, onChange, hint, step = 1 }: { label: ReactNode; value: number; onChange: (n: number) => void; hint?: ReactNode; step?: number }) {
  return <Input label={label} hint={hint} type="number" inputMode="decimal" step={step} value={String(value)} onChange={(e) => onChange(Number(e.target.value))} />;
}

export default function PolicyEditor() {
  const { L, loc } = useT();
  const stored = usePartnersState((s) => s.policy);
  const actor = useActor();
  const run = useRun();
  const [p, setP] = useState<PlatformPolicy>(stored);
  const [kind, setKind] = useState<PartnerKind>("driver");
  const k = p.kinds[kind];
  const setK = (f: (x: KindPolicy) => KindPolicy) => setP((x) => ({ ...x, kinds: { ...x.kinds, [kind]: f(x.kinds[kind]) } }));
  const problems = policyProblems(p);
  const dirty = JSON.stringify(p) !== JSON.stringify(stored);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2 overflow-x-auto pb-1">{PARTNER_KINDS.map((x) => <Pill key={x} active={kind === x} onClick={() => setKind(x)}>{loc(KIND_LABEL[x])}</Pill>)}</div>
        <div className="flex items-center gap-2 text-[12.5px] text-muted">
          {L("النسخة", "Version")} <span className="num">{stored.version}</span>
          <Button icon={<Save />} disabled={!dirty || problems.length > 0} onClick={() => run(() => savePolicy(p, actor), L("اتحفظت السياسة", "Policy saved"))}>{L("احفظ", "Save")}</Button>
        </div>
      </div>
      {problems.length ? <ul className="rounded-xl bg-danger-soft px-4 py-2 text-[13px] text-danger">{problems.map((x, i) => <li key={i}>{loc(x)}</li>)}</ul> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<SlidersHorizontal />} title={L("التقديم", "Applications")} />
          <div className="grid gap-3 px-5 pb-5">
            <Switch label={L("التقديم مفتوح", "Applications open")} checked={k.apply.enabled} onChange={(v) => setK((x) => ({ ...x, apply: { ...x.apply, enabled: v } }))} />
            <Switch label={L("تأكيد الموبايل بكود", "Phone OTP required")} checked={k.apply.requireOtp} onChange={(v) => setK((x) => ({ ...x, apply: { ...x.apply, requireOtp: v } }))} />
            <Switch label={L("الحساب البنكي إجباري", "Payout account required")} checked={k.apply.bankRequired} onChange={(v) => setK((x) => ({ ...x, apply: { ...x.apply, bankRequired: v } }))} />
            <Switch label={L("المحافظ الإلكترونية مسموحة", "Mobile wallets allowed")} checked={k.apply.walletAllowed} onChange={(v) => setK((x) => ({ ...x, apply: { ...x.apply, walletAllowed: v } }))} />
            {kind === "driver" ? <Switch label={L("الاختبار إجباري", "Quiz required")} checked={k.apply.quizRequired} onChange={(v) => setK((x) => ({ ...x, apply: { ...x.apply, quizRequired: v } }))} /> : null}
            <div className="grid grid-cols-2 gap-3">
              <Num label={L("أقصى نطاق (كم)", "Max radius (km)")} value={k.apply.maxServiceRadiusKm} onChange={(n) => setK((x) => ({ ...x, apply: { ...x.apply, maxServiceRadiusKm: n } }))} />
              <Num label={L("أقل عدد مركبات", "Min vehicles")} value={k.apply.minVehicles} onChange={(n) => setK((x) => ({ ...x, apply: { ...x.apply, minVehicles: n } }))} />
              {kind === "driver" ? <Num label={L("نسبة النجاح %", "Quiz pass %")} value={k.apply.quizPassPct} onChange={(n) => setK((x) => ({ ...x, apply: { ...x.apply, quizPassPct: n } }))} /> : null}
              <Select label={L("نوع مناطق الخدمة", "Service area mode")} value={k.apply.serviceAreaMode} onChange={(e) => setK((x) => ({ ...x, apply: { ...x.apply, serviceAreaMode: e.target.value as KindPolicy["apply"]["serviceAreaMode"] } }))} options={[{ value: "governorates", label: L("محافظات", "Governorates") }, { value: "radius", label: L("نطاق", "Radius") }, { value: "both", label: L("الاتنين", "Both") }]} />
            </div>
            <div>
              <div className="mb-1.5 text-[13px] font-semibold">{L("المستندات المطلوبة", "Required documents")}</div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_SLOTS.map((sl) => <Pill key={sl} active={k.apply.requiredDocs.includes(sl)} onClick={() => setK((x) => ({ ...x, apply: { ...x.apply, requiredDocs: x.apply.requiredDocs.includes(sl) ? x.apply.requiredDocs.filter((y) => y !== sl) : [...x.apply.requiredDocs, sl] } }))}>{loc(SLOT_LABEL[sl])}</Pill>)}
              </div>
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader icon={<SlidersHorizontal />} title={L("المراجعة", "Review")} />
          <div className="grid gap-3 px-5 pb-5">
            <Switch label={L("قبول تلقائي للطلبات القليلة المخاطرة", "Auto-approve low-risk applications")} checked={k.review.autoApprove} onChange={(v) => setK((x) => ({ ...x, review: { ...x.review, autoApprove: v } }))} />
            <div className="grid grid-cols-2 gap-3">
              <Num label={L("SLA المراجعة (ساعة)", "Review SLA (h)")} value={k.review.slaHours} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, slaHours: n } }))} />
              <Num label={L("أقل درجة للقبول", "Min score to approve")} value={k.review.minScoreToApprove} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, minScoreToApprove: n } }))} />
              <Num label={L("درجة القبول التلقائي", "Auto-approve min score")} value={k.review.autoApproveMinScore} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, autoApproveMinScore: n } }))} />
              <Num label={L("أقصى مخاطرة للتلقائي", "Auto-approve max risk")} value={k.review.autoApproveMaxRisk} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, autoApproveMaxRisk: n } }))} />
              <Num label={L("انتظار بعد الرفض (يوم)", "Cooldown after reject (d)")} value={k.review.rejectCooldownDays} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, rejectCooldownDays: n } }))} />
            </div>
            <div className="text-[13px] font-semibold">{L("أوزان الدرجة (مجموعها 100)", "Score weights (sum 100)")}</div>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(k.review.rubricWeights) as (keyof KindPolicy["review"]["rubricWeights"])[]).map((w) => <Num key={w} label={w} value={k.review.rubricWeights[w]} onChange={(n) => setK((x) => ({ ...x, review: { ...x.review, rubricWeights: { ...x.review.rubricWeights, [w]: n } } }))} />)}
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader icon={<SlidersHorizontal />} title={L("المستويات", "Tiers")} />
          <div className="grid gap-3 px-5 pb-5">
            <div className="grid grid-cols-2 gap-3">
              <Num label={L("أيام التجربة", "Probation days")} value={k.tiers.probationDays} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, probationDays: n } }))} />
              <Num label={L("أقل شغل في التجربة", "Probation min jobs")} value={k.tiers.probationMinJobs} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, probationMinJobs: n } }))} />
              <Num label={L("أقصى قيمة طلب في التجربة (جنيه، 0 = بلا حد)", "Probation max order value (EGP, 0 = no cap)")} value={k.tiers.probationCaps.maxOrderValue === null ? 0 : k.tiers.probationCaps.maxOrderValue / 100_000} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, probationCaps: { ...x.tiers.probationCaps, maxOrderValue: n > 0 ? Math.round(n * 100_000) : null } } }))} />
              <Num label={L("أقصى طلبات مفتوحة في التجربة (0 = بلا حد)", "Probation max open orders (0 = no cap)")} value={k.tiers.probationCaps.maxOpenOrders ?? 0} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, probationCaps: { ...x.tiers.probationCaps, maxOpenOrders: n > 0 ? Math.floor(n) : null } } }))} />
              <Num label={L("إنذارات قبل الإيقاف", "Warnings before suspension")} value={k.tiers.warningsBeforeSuspend} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, warningsBeforeSuspend: n } }))} />
              <Num label={L("مدة الإيقاف (يوم)", "Suspension days")} value={k.tiers.suspendDays} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, suspendDays: n } }))} />
              <Select label={L("مستند منتهي", "Expired document")} value={k.tiers.expiredDocAction} onChange={(e) => setK((x) => ({ ...x, tiers: { ...x.tiers, expiredDocAction: e.target.value as "warn" | "suspend" } }))} options={[{ value: "warn", label: L("إنذار", "Warn") }, { value: "suspend", label: L("إيقاف", "Suspend") }]} />
            </div>
            {kind !== "restaurant" ? (
              <>
                <div className="text-[13px] font-semibold">{L("شروط «ذهبي»", "“Gold” thresholds")}</div>
                <div className="grid grid-cols-3 gap-2">
                  <Num label={L("في الميعاد %", "On time %")} value={k.tiers.goldMin.onTimePct} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, onTimePct: n } } }))} />
                  <Num label={L("إلغاء ≤ %", "Cancel ≤ %")} value={k.tiers.goldMin.cancelPct} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, cancelPct: n } } }))} />
                  <Num label={L("تقييم", "Rating")} step={0.1} value={k.tiers.goldMin.rating} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, rating: n } } }))} />
                  <Num label={L("شكاوى/100 ≤", "Complaints/100 ≤")} step={0.1} value={k.tiers.goldMin.complaintsPer100} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, complaintsPer100: n } } }))} />
                  <Num label={L("عدد الشغل", "Jobs")} value={k.tiers.goldMin.jobs} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, jobs: n } } }))} />
                  <Num label={L("شهور", "Months")} value={k.tiers.goldMin.months} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, goldMin: { ...x.tiers.goldMin, months: n } } }))} />
                </div>
                <div className="text-[13px] font-semibold">{L("شروط «معتمد»", "“Approved” thresholds")}</div>
                <div className="grid grid-cols-3 gap-2">
                  <Num label={L("في الميعاد %", "On time %")} value={k.tiers.approvedMin.onTimePct} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, approvedMin: { ...x.tiers.approvedMin, onTimePct: n } } }))} />
                  <Num label={L("إلغاء ≤ %", "Cancel ≤ %")} value={k.tiers.approvedMin.cancelPct} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, approvedMin: { ...x.tiers.approvedMin, cancelPct: n } } }))} />
                  <Num label={L("تقييم", "Rating")} step={0.1} value={k.tiers.approvedMin.rating} onChange={(n) => setK((x) => ({ ...x, tiers: { ...x.tiers, approvedMin: { ...x.tiers.approvedMin, rating: n } } }))} />
                </div>
              </>
            ) : null}
          </div>
        </Card>
        <Card>
          <CardHeader icon={<SlidersHorizontal />} title={L("الثقة والضمان", "Trust & escrow")} />
          <div className="grid gap-3 px-5 pb-5">
            <Switch label={L("الضمان مفعّل", "Escrow enabled")} checked={k.trust.escrowEnabled} onChange={(v) => setK((x) => ({ ...x, trust: { ...x.trust, escrowEnabled: v } }))} />
            <div>
              <div className="mb-1.5 text-[13px] font-semibold">{L("طرق إثبات الاستلام", "Proof-of-receipt methods")}</div>
              <div className="flex flex-wrap gap-1.5">{RECEIPTS.map((r) => <Pill key={r} active={k.trust.receiptMethods.includes(r)} onClick={() => setK((x) => ({ ...x, trust: { ...x.trust, receiptMethods: x.trust.receiptMethods.includes(r) ? x.trust.receiptMethods.filter((y) => y !== r) : [...x.trust.receiptMethods, r] } }))}>{r}</Pill>)}</div>
            </div>
            <div className="text-[13px] font-semibold">{L("مهلة صرف الضمان بعد الاستلام (ساعة)", "Escrow release delay after receipt (h)")}</div>
            <div className="grid grid-cols-3 gap-2">
              {tiersOf(kind).map((t) => <Num key={t} label={loc(TIER_LABEL[t])} value={k.trust.releaseDelayHours[t] ?? 0} onChange={(n) => setK((x) => ({ ...x, trust: { ...x.trust, releaseDelayHours: { ...x.trust.releaseDelayHours, [t]: n } } }))} />)}
            </div>
            <Select label={L("مواعيد صرف المستحقات", "Payout schedule")} value={k.portal.payoutSchedule} onChange={(e) => setK((x) => ({ ...x, portal: { ...x.portal, payoutSchedule: e.target.value as KindPolicy["portal"]["payoutSchedule"] } }))} options={[{ value: "daily", label: L("يومي", "Daily") }, { value: "weekly", label: L("أسبوعي", "Weekly") }, { value: "biweekly", label: L("كل أسبوعين", "Every two weeks") }]} />
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader icon={<SlidersHorizontal />} title={L("إعدادات المنصة", "Platform-wide")} />
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
          <Num label={L("موافقتين فوق مخاطرة", "Four eyes above risk")} value={p.review.fourEyesAboveRisk} onChange={(n) => setP({ ...p, review: { ...p.review, fourEyesAboveRisk: n } })} />
          <Num label={L("أقصى جولات طلب بيانات", "Max info rounds")} value={p.review.maxInfoRounds} onChange={(n) => setP({ ...p, review: { ...p.review, maxInfoRounds: n } })} />
          <Select label={L("التكرار", "Duplicates")} value={p.review.duplicateAction} onChange={(e) => setP({ ...p, review: { ...p.review, duplicateAction: e.target.value as "flag" | "block" } })} options={[{ value: "flag", label: L("علامة", "Flag") }, { value: "block", label: L("منع", "Block") }]} />
          <Num label={L("عمر الطلب غير المكتمل (يوم)", "Draft TTL (d)")} value={p.apply.draftTtlDays} onChange={(n) => setP({ ...p, apply: { ...p.apply, draftTtlDays: n } })} />
          <Num label={L("رد النزاع (ساعة)", "Dispute: respond (h)")} value={p.trust.dispute.respondHours} onChange={(n) => setP({ ...p, trust: { ...p.trust, dispute: { ...p.trust.dispute, respondHours: n } } })} />
          <Num label={L("تصعيد النزاع (ساعة)", "Dispute: escalate (h)")} value={p.trust.dispute.escalateHours} onChange={(n) => setP({ ...p, trust: { ...p.trust, dispute: { ...p.trust.dispute, escalateHours: n } } })} />
          <Num label={L("قرار النزاع (ساعة)", "Dispute: decide (h)")} value={p.trust.dispute.decideHours} onChange={(n) => setP({ ...p, trust: { ...p.trust, dispute: { ...p.trust.dispute, decideHours: n } } })} />
          <Num label={L("سقف التعويض %", "Compensation cap %")} value={p.trust.compensationCapBp / 100} onChange={(n) => setP({ ...p, trust: { ...p.trust, compensationCapBp: Math.round(n * 100) } })} />
          <Num label={L("استلام تلقائي بعد (ساعة)", "Auto-confirm receipt (h)")} value={p.trust.autoConfirmReceiptHours} onChange={(n) => setP({ ...p, trust: { ...p.trust, autoConfirmReceiptHours: n } })} />
          <Num label={L("مدة التقييم (يوم)", "Rating window (d)")} value={p.trust.ratingWindowDays} onChange={(n) => setP({ ...p, trust: { ...p.trust, ratingWindowDays: n } })} />
          <Num label={L("أقل تقييمات للعرض", "Min ratings to show")} value={p.trust.minRatingsToShow} onChange={(n) => setP({ ...p, trust: { ...p.trust, minRatingsToShow: n } })} />
          <Num label={L("مدة التظلم (يوم)", "Appeal window (d)")} value={p.tiers.appealWindowDays} onChange={(n) => setP({ ...p, tiers: { ...p.tiers, appealWindowDays: n } })} />
          <Num label={L("حظر بعد إيقافات", "Ban after suspensions")} value={p.tiers.banAfterSuspensions} onChange={(n) => setP({ ...p, tiers: { ...p.tiers, banAfterSuspensions: n } })} />
          <Num label={L("مهلة التنزيل (يوم)", "Demotion grace (d)")} value={p.tiers.demoteGraceDays} onChange={(n) => setP({ ...p, tiers: { ...p.tiers, demoteGraceDays: n } })} />
          <Switch label={L("تقييمات عمياء", "Blind ratings")} checked={p.trust.blindRatings} onChange={(v) => setP({ ...p, trust: { ...p.trust, blindRatings: v } })} />
          <Switch label={L("تذكيرات ذكية", "Smart nudges")} checked={p.smart.nudgesEnabled} onChange={(v) => setP({ ...p, smart: { ...p.smart, nudgesEnabled: v } })} />
        </div>
      </Card>

      <Card>
        <CardHeader icon={<SlidersHorizontal />} title={L("ائتمان المطاعم", "Restaurant credit")} />
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
          <Switch label={L("الشراء الآجل مفعّل", "Credit enabled")} checked={p.trust.credit.enabled} onChange={(v) => setP({ ...p, trust: { ...p.trust, credit: { ...p.trust.credit, enabled: v } } })} />
          {RESTAURANT_LEVELS.map((lv: RestaurantLevel) => <Num key={lv} label={L(`سقف «${TIER_LABEL[lv].ar}» (جنيه)`, `“${TIER_LABEL[lv].en}” cap (EGP)`)} value={p.trust.credit.maxByLevel[lv]} onChange={(n) => setP({ ...p, trust: { ...p.trust, credit: { ...p.trust.credit, maxByLevel: { ...p.trust.credit.maxByLevel, [lv]: n } } } })} />)}
          {RESTAURANT_LEVELS.map((lv: RestaurantLevel) => <Num key={`t-${lv}`} label={L(`أيام سداد «${TIER_LABEL[lv].ar}»`, `“${TIER_LABEL[lv].en}” terms (d)`)} value={p.trust.credit.termsDays[lv]} onChange={(n) => setP({ ...p, trust: { ...p.trust, credit: { ...p.trust.credit, termsDays: { ...p.trust.credit.termsDays, [lv]: n } } } })} />)}
        </div>
      </Card>
    </div>
  );
}
