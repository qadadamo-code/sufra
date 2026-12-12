/**
 * H5 (restaurant side) — /trust inside the restaurant app: level (تجريبي/موثّق/شريك/سلسلة), automatic credit limit
 * and how to raise it, proof of receipt for supplier deliveries (releases escrow), disputes with the 24/48/72 h clock,
 * and two-way ratings after real transactions. Spec: docs/spec/partners-trust.md §H4, §H5.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CreditCard, PackageCheck, Scale, ShieldCheck, Star } from "lucide-react";
import type { DisputeReason, ReceiptMethod, TrustTxn } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { useSession } from "@/auth/session";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, Dialog, Input, Select, StatTile, Textarea } from "@/ui";
import { major } from "@/lib/money";
import { usePartnersState } from "./store";
import { isRestaurantLevel, TIER_LABEL } from "./policy";
import { creditLimit, creditWhatIf } from "./credit";
import { KPI_LABEL, tierProgress } from "./tiers";
import { canRate, RATING_TAGS, summarize } from "./ratings";
import { isOpen, REASON_LABEL, sameRef } from "./disputes";
import { confirmReceipt, openDispute, partnerByRef, rateTxn } from "./service";
import { useActor, useNow, useRun } from "./hooks";
import { usePartnersSync } from "./sync";
import { EvidenceBox } from "./EvidenceBox";
import { SyncGate } from "./ui";
import { Countdown, EscrowBadge, fmtDateTime, KV, Pill, ProgressRow, StatusBadge, TierBadge, useMoney } from "./ui";

const REASONS: DisputeReason[] = ["missing", "short_qty", "quality", "damaged", "late", "wrong_item", "price", "other"];

export default function TrustPage() {
  const { L, loc, lang } = useT();
  const session = useSession();
  const rid = session.restaurant?.id ?? "";
  const sync = usePartnersSync();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const money = useMoney();
  const actor = useActor();
  const run = useRun();
  const ref = useMemo(() => ({ kind: "restaurant" as const, refId: rid }), [rid]);
  const me = partnerByRef(s, ref);
  const [receipt, setReceipt] = useState<TrustTxn | null>(null);
  const [dispute, setDispute] = useState<TrustTxn | null>(null);
  const [rate, setRate] = useState<TrustTxn | null>(null);
  const [method, setMethod] = useState<ReceiptMethod>("otp");
  const [short, setShort] = useState("");
  const [grn, setGrn] = useState("");
  const [reason, setReason] = useState<DisputeReason>("short_qty");
  const [claimed, setClaimed] = useState("");
  const [desc, setDesc] = useState("");
  const [stars, setStars] = useState(5);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");

  if (sync.cloud && !sync.ready) return <SyncGate sync={sync} />;
  if (!me) {
    return (
      <div className="grid gap-5">
        <PageHeader icon={<ShieldCheck />} title={L("الثقة والائتمان", "Trust & credit")} />
        <Card className="grid gap-3 p-6">
          <p>{L("مطعمك لسه مش موثّق على سُفرة. وثّقه علشان تشتري آجل من الموردين وتاخد ضمان على كل طلب.", "Your restaurant is not verified yet. Verify it to buy on credit from suppliers with escrow on every order.")}</p>
          <Link to="/join/restaurant" className="inline-flex h-11 w-fit items-center rounded-xl bg-primary px-5 font-semibold text-primary-ink">{L("وثّق المطعم", "Verify the restaurant")}</Link>
        </Card>
      </div>
    );
  }
  const level = isRestaurantLevel(me.tier) ? me.tier : "trial";
  const credit = me.credit ? creditLimit(level, me.credit, me.kpis.paymentPunctualityPct, s.policy) : null;
  const whatIf = me.credit ? creditWhatIf(level, me.credit, me.kpis.paymentPunctualityPct, s.policy) : [];
  const tp = tierProgress(me, s.policy, nowIso);
  const mine = s.txns.filter((t) => sameRef(t.buyer, ref)).sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  const disputes = s.disputes.filter((d) => sameRef(d.openedBy, ref) || sameRef(d.against, ref));
  const rs = summarize(s.ratings, ref, s.policy);
  const methods = (t: TrustTxn) => s.policy.kinds[t.seller.kind].trust.receiptMethods;
  const nameOf = (r: TrustTxn["seller"]) => partnerByRef(s, r)?.name ?? r.refId.slice(0, 8);
  const reset = () => { setGrn(""); setReceipt(null); setDispute(null); setRate(null); setShort(""); setClaimed(""); setDesc(""); setTags([]); setComment(""); setStars(5); };
  return (
    <div className="grid gap-5">
      <PageHeader icon={<ShieldCheck />} title={L("الثقة والائتمان", "Trust & credit")} subtitle={L("مستواك، حد الشراء الآجل، استلام الطلبات والنزاعات", "Your level, credit limit, receipts and disputes")} actions={<span className="flex items-center gap-2"><TierBadge tier={me.tier} /><StatusBadge status={me.status} /></span>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label={L("حد الائتمان", "Credit limit")} value={credit ? money(credit.limit) : "—"} sub={credit?.frozen ? L("متجمّد", "Frozen") : credit ? L(`سداد ${credit.termsDays} يوم`, `${credit.termsDays}-day terms`) : undefined} icon={<CreditCard />} tone={credit?.frozen ? "danger" : "brass"} />
        <StatTile index={1} label={L("المتاح", "Available")} value={credit ? money(credit.available) : "—"} icon={<CreditCard />} tone="ok" />
        <StatTile index={2} label={loc(KPI_LABEL.punctuality)} value={<span className="num">{me.kpis.paymentPunctualityPct}%</span>} icon={<ShieldCheck />} tone="primary" />
        <StatTile index={3} label={L("تقييم الموردين ليك", "Suppliers rate you")} value={<span className="num">{rs.average !== null ? rs.average.toFixed(1) : "—"}</span>} sub={L(`${rs.count} تقييم`, `${rs.count} ratings`)} icon={<Star />} tone="brass" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="grid gap-3 p-5">
          <div className="font-semibold">{tp.next ? L(`الطريق إلى «${TIER_LABEL[tp.next].ar}»`, `Path to “${TIER_LABEL[tp.next].en}”`) : L("أعلى مستوى — سلسلة", "Top level — chain")}</div>
          {tp.items.map((it) => <ProgressRow key={it.key} label={loc(KPI_LABEL[it.key])} have={it.have} need={it.need} pct={it.pct} ok={it.ok} />)}
        </Card>
        {credit ? (
          <Card className="grid gap-2 p-5">
            <div className="font-semibold">{L("إزاي اتحسب الحد", "How the limit is computed")}</div>
            <KV rows={credit.factors.map((f) => [loc(f.label), <span key={f.key} className="num">{f.key === "base" || f.key === "cap" ? money(f.value) : `×${f.value}`}</span>])} />
            {credit.reason ? <p className="text-[13px] text-danger">{loc(credit.reason)}</p> : null}
            {whatIf.length ? <ul className="grid gap-1 text-[13px] text-muted">{whatIf.map((w, i) => <li key={i}>↑ {loc(w.tip)} <b className="num text-ok">+{money(w.gain)}</b></li>)}</ul> : null}
          </Card>
        ) : null}
      </div>

      <Card>
        <CardHeader icon={<PackageCheck />} title={L("طلبات الموردين", "Supplier orders")} subtitle={L("أكّد الاستلام علشان الضمان يتصرف — أو افتح نزاع", "Confirm receipt to release escrow — or open a dispute")} />
        <ul className="divide-y divide-line">
          {mine.length === 0 ? <li className="px-5 pb-5 text-[13px] text-muted">{L("مفيش عمليات لسه", "No transactions yet")}</li> : null}
          {mine.map((t) => {
            const esc = t.escrowId ? s.escrows.find((e) => e.id === t.escrowId) : null;
            const ratable = canRate(t, ref, t.seller, s.ratings, s.policy, nowIso).ok;
            return (
              <li key={t.id} className="grid gap-2 px-5 py-3 text-[13.5px] sm:grid-cols-[1fr_auto] sm:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2"><b className="num">{t.code}</b> {nameOf(t.seller)} <Badge size="sm" tone="neutral">{t.status}</Badge> {esc ? <EscrowBadge state={esc.state} /> : null}</div>
                  <div className="text-[12.5px] text-muted"><span className="num">{money(t.amount)}</span> · {fmtDateTime(t.placedAt, lang)}{t.receipt ? ` · ${L("استلام", "received")} ${t.receipt.method}${t.receipt.auto ? L(" (تلقائي)", " (auto)") : ""}` : ""}</div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["placed", "in_transit", "delivered"].includes(t.status) ? <Button size="sm" onClick={() => { setMethod(methods(t)[0] ?? "otp"); setReceipt(t); }}>{L("أكّد الاستلام", "Confirm receipt")}</Button> : null}
                  {["delivered", "received"].includes(t.status) ? <Button size="sm" variant="danger-soft" onClick={() => setDispute(t)}>{L("مشكلة", "Problem")}</Button> : null}
                  {ratable ? <Button size="sm" variant="ghost" icon={<Star />} onClick={() => setRate(t)}>{L("قيّم", "Rate")}</Button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <CardHeader icon={<Scale />} title={L("النزاعات", "Disputes")} subtitle={L(`الرد خلال ${s.policy.trust.dispute.respondHours} س · التصعيد ${s.policy.trust.dispute.escalateHours} س · القرار ${s.policy.trust.dispute.decideHours} س`, `Answer ${s.policy.trust.dispute.respondHours}h · escalate ${s.policy.trust.dispute.escalateHours}h · decide ${s.policy.trust.dispute.decideHours}h`)} />
        <ul className="grid gap-2 px-5 pb-5 text-[13.5px]">
          {disputes.length === 0 ? <li className="text-muted">{L("مفيش", "None")}</li> : null}
          {disputes.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
              <b className="num">{d.code}</b> <Badge size="sm" tone={isOpen(d) ? "warn" : "neutral"}>{d.status}</Badge> {loc(REASON_LABEL[d.reason])} <span className="num">{money(d.claimed)}</span>
              {d.status === "open" ? <Countdown deadline={d.respondBy} now={nowIso} /> : null}
              {d.decision ? <span className="text-muted">→ {money(d.decision.award)} · {d.decision.note}</span> : null}
              {isOpen(d) ? <div className="basis-full"><EvidenceBox d={d} by={actor} /></div> : null}
            </li>
          ))}
        </ul>
      </Card>

      <Dialog open={!!receipt} onClose={reset} title={L("إثبات الاستلام", "Proof of receipt")} description={receipt ? `${receipt.code} · ${money(receipt.amount)}` : undefined} footer={<><Button variant="ghost" onClick={reset}>{L("رجوع", "Back")}</Button><Button onClick={() => { if (receipt && run(() => confirmReceipt(receipt.id, { method, by: actor, geo: null, photo: null, shortAmount: major(Number(short) || 0), ...(method === "grn" ? { grnRef: grn.trim() || null } : {}) }), L("اتأكد الاستلام", "Receipt confirmed")) !== undefined) reset(); }}>{L("تأكيد", "Confirm")}</Button></>}>
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">{receipt ? methods(receipt).map((m) => <Pill key={m} active={method === m} onClick={() => setMethod(m)}>{m === "otp" ? L("كود من المورد", "Supplier code") : m === "qr" ? "QR" : m === "signature" ? L("توقيع", "Signature") : m === "grn" ? L("إذن استلام", "GRN") : L("صورة", "Photo")}</Pill>) : null}</div>
          {method === "grn" ? <Input label={L("رقم إذن الاستلام", "GRN number")} value={grn} onChange={(e) => setGrn(e.target.value)} dir="ltr" /> : null}
          <Input label={L("قيمة الناقص أو المرفوض (جنيه)", "Value short or refused (EGP)")} inputMode="decimal" value={short} onChange={(e) => setShort(e.target.value)} hint={L("لو فيه ناقص بيتفتح نزاع تلقائي والمبلغ بيتجمّد", "A shortage opens a dispute and freezes that amount")} />
        </div>
      </Dialog>

      <Dialog open={!!dispute} onClose={reset} title={L("افتح نزاع", "Open a dispute")} description={dispute ? `${dispute.code} · ${nameOf(dispute.seller)}` : undefined} footer={<><Button variant="ghost" onClick={reset}>{L("رجوع", "Back")}</Button><Button variant="danger" onClick={() => { if (dispute && run(() => openDispute({ txnId: dispute.id, openedBy: ref, against: dispute.seller, reason, claimed: major(Number(claimed) || 0), description: desc }, actor), L("اتفتح النزاع", "Dispute opened")) !== undefined) reset(); }}>{L("افتح", "Open")}</Button></>}>
        <div className="grid gap-3">
          <Select label={L("السبب", "Reason")} value={reason} onChange={(e) => setReason(e.target.value as DisputeReason)} options={REASONS.map((r) => ({ value: r, label: loc(REASON_LABEL[r]) }))} />
          <Input label={L("المبلغ المطلوب (جنيه)", "Amount claimed (EGP)")} inputMode="decimal" value={claimed} onChange={(e) => setClaimed(e.target.value)} />
          <Textarea label={L("اشرح اللي حصل", "Describe what happened")} rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>
      </Dialog>

      <Dialog open={!!rate} onClose={reset} title={L("قيّم المورد", "Rate the supplier")} description={L("التقييم بيظهر للطرفين مع بعض (أعمى)", "Ratings are revealed together (blind)")} footer={<><Button variant="ghost" onClick={reset}>{L("رجوع", "Back")}</Button><Button onClick={() => { if (rate && run(() => rateTxn(rate.id, ref, rate.seller, stars, tags, comment), L("شكراً", "Thanks")) !== undefined) reset(); }}>{L("ابعت", "Send")}</Button></>}>
        <div className="grid gap-3">
          <div className="flex gap-1" role="radiogroup" aria-label={L("النجوم", "Stars")}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={stars === n} onClick={() => setStars(n)} className={n <= stars ? "text-brass" : "text-faint"}><Star className="size-8" fill="currentColor" /></button>)}</div>
          <div className="flex flex-wrap gap-1.5">{Object.entries(RATING_TAGS).map(([k, v]) => <Pill key={k} active={tags.includes(k)} onClick={() => setTags((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))}>{loc(v)}</Pill>)}</div>
          <Textarea label={L("تعليق (اختياري)", "Comment (optional)")} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
        </div>
      </Dialog>
    </div>
  );
}
