/** H4.4–H4.6 dispute arbitration desk + H3.9 appeals desk. */
import { useMemo, useState } from "react";
import { Gavel, MessageSquareWarning, Scale } from "lucide-react";
import type { DisputeDecision, TrustDispute } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, Input, Sheet, Textarea } from "@/ui";
import { major } from "@/lib/money";
import { usePartnersState } from "../store";
import { award, decisionOverdue, disputeMoney, isOpen, REASON_LABEL, suggestSplit } from "../disputes";
import { appealOverdue } from "../tiers";
import { closeDisputeCase, decideAppeal, decideDispute, escalateDispute, openAppeals, partnerByRef } from "../service";
import { KIND_LABEL } from "../policy";
import { useActor, useNow, useRun } from "../hooks";
import { Countdown, Empty, fmtDateTime, KV, Pill, useMoney } from "../ui";

export default function Desk() {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const money = useMoney();
  const actor = useActor();
  const run = useRun();
  const [showAll, setShowAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Record<string, string>>({});
  const disputes = useMemo(() => {
    const xs = showAll ? s.disputes : s.disputes.filter(isOpen);
    return [...xs].sort((a, b) => Number(decisionOverdue(b, nowIso)) - Number(decisionOverdue(a, nowIso)) || (a.status === "escalated" ? -1 : 0) - (b.status === "escalated" ? -1 : 0) || a.openedAt.localeCompare(b.openedAt));
  }, [s.disputes, showAll, nowIso]);
  const appeals = openAppeals(s);
  const nameOf = (r: TrustDispute["openedBy"]) => partnerByRef(s, r)?.name ?? `${loc(KIND_LABEL[r.kind])} ${r.refId.slice(0, 6)}`;
  const open = openId ? s.disputes.find((d) => d.id === openId) ?? null : null;
  return (
    <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
      <div className="grid content-start gap-3">
        <div className="flex gap-2">
          <Pill active={!showAll} onClick={() => setShowAll(false)}>{L("المفتوحة", "Open")}</Pill>
          <Pill active={showAll} onClick={() => setShowAll(true)}>{L("الكل", "All")}</Pill>
        </div>
        {disputes.length === 0 ? <Empty icon={<Scale />} title={L("مفيش نزاعات", "No disputes")} /> : (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-line">
              {disputes.map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => setOpenId(d.id)} className="grid w-full gap-1 px-4 py-3 text-start hover:bg-surface-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="num font-semibold">{d.code}</span>
                      <Badge size="sm" tone={d.status === "escalated" ? "danger" : isOpen(d) ? "warn" : "neutral"}>{d.status}</Badge>
                      <Badge size="sm" tone="neutral">{loc(REASON_LABEL[d.reason])}</Badge>
                      <span className="num ms-auto font-semibold">{money(d.claimed)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                      {nameOf(d.openedBy)} ← {nameOf(d.against)}
                      {d.status === "open" ? <Countdown deadline={d.respondBy} now={nowIso} /> : null}
                      {d.status === "escalated" && d.decideBy ? <Countdown deadline={d.decideBy} now={nowIso} /> : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <Card className="h-fit">
        <CardHeader icon={<MessageSquareWarning />} title={L("التظلمات", "Appeals")} subtitle={L(`الرد خلال ${s.policy.tiers.appealSlaHours} ساعة`, `Answer within ${s.policy.tiers.appealSlaHours} h`)} />
        <ul className="grid gap-2 px-5 pb-5">
          {appeals.length === 0 ? <li className="text-[13px] text-muted">{L("مفيش تظلمات مفتوحة", "No open appeals")}</li> : null}
          {appeals.map(({ partner, appeal }) => (
            <li key={appeal.id} className="grid gap-2 rounded-xl border border-line p-3 text-[13.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <b>{partner.name}</b>
                <Badge size="sm" tone="neutral">{appeal.target}</Badge>
                {appealOverdue(appeal, s.policy, nowIso) ? <Badge size="sm" tone="danger">{L("متأخر", "Overdue")}</Badge> : null}
              </div>
              <p className="text-muted">“{appeal.message}” · {fmtDateTime(appeal.at, lang)}</p>
              <Input placeholder={L("الرد (بيتبعت للشريك)", "Answer (sent to the partner)")} value={answer[appeal.id] ?? ""} onChange={(e) => setAnswer((x) => ({ ...x, [appeal.id]: e.target.value }))} />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => run(() => decideAppeal(partner.id, appeal.id, true, answer[appeal.id] || L("مقبول", "Accepted"), actor), L("اتقبل التظلم", "Appeal accepted"))}>{L("اقبل", "Accept")}</Button>
                <Button size="sm" variant="danger-soft" onClick={() => run(() => decideAppeal(partner.id, appeal.id, false, answer[appeal.id] || L("مرفوض", "Rejected"), actor), L("اترفض التظلم", "Appeal rejected"))}>{L("ارفض", "Reject")}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <DisputeSheet d={open} onClose={() => setOpenId(null)} nameOf={nameOf} />
    </div>
  );
}

function DisputeSheet({ d, onClose, nameOf }: { d: TrustDispute | null; onClose: () => void; nameOf: (r: TrustDispute["openedBy"]) => string }) {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const money = useMoney();
  const actor = useActor();
  const run = useRun();
  const [outcome, setOutcome] = useState<DisputeDecision["outcome"]>("split");
  const [split, setSplit] = useState<number | null>(null);
  const [penalty, setPenalty] = useState("0");
  const [note, setNote] = useState("");
  if (!d) return <Sheet open={false} onClose={onClose} title="" />;
  const txn = s.txns.find((t) => t.id === d.txnId);
  const esc = txn?.escrowId ? s.escrows.find((e) => e.id === txn.escrowId) : null;
  const suggested = s.policy.smart.settlementSuggest ? suggestSplit(d.reason, s.disputes) : null;
  const pct = split ?? suggested ?? 50;
  const preview = txn ? award(d.claimed, txn.amount, { outcome, splitPct: pct }, s.policy) : 0;
  const moneyPlan = txn && d.decision ? disputeMoney(d, txn, esc?.frozen ?? 0) : null;
  const decidable = isOpen(d) && d.status !== "resolved";
  return (
    <Sheet open onClose={onClose} size="lg" title={<span className="num">{d.code}</span>} description={`${loc(REASON_LABEL[d.reason])} · ${nameOf(d.openedBy)} ← ${nameOf(d.against)}`}>
      <div className="grid gap-5">
        <KV
          rows={[
            [L("المطلوب", "Claimed"), money(d.claimed)],
            [L("قيمة العملية", "Transaction"), txn ? money(txn.amount) : "—"],
            [L("في الضمان (مجمّد)", "Escrow frozen"), esc ? money(esc.frozen) : "—"],
            [L("الرد قبل", "Respond by"), fmtDateTime(d.respondBy, lang)],
            [L("التصعيد", "Escalates"), fmtDateTime(d.escalateAt, lang)],
            [L("القرار قبل", "Decide by"), fmtDateTime(d.decideBy, lang)],
            ...(d.settlement !== null ? ([[L("اتفاق الطرفين", "Agreed settlement"), money(d.settlement)]] as [string, string][]) : []),
          ]}
        />
        <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]">{d.description}</p>
        <section>
          <div className="mb-2 font-semibold">{L("الأدلة", "Evidence")}</div>
          <ul className="grid gap-1.5 text-[13px]">
            {d.evidence.length === 0 ? <li className="text-muted">{L("مفيش", "None")}</li> : null}
            {d.evidence.map((e) => <li key={e.id} className="rounded-xl bg-surface-2 px-3 py-2">{e.kind} · {e.note} <span className="text-[12px] text-muted">· {e.by} · {fmtDateTime(e.at, lang)}</span></li>)}
          </ul>
        </section>
        <section>
          <div className="mb-2 font-semibold">{L("الخط الزمني", "Timeline")}</div>
          <ol className="grid gap-1 border-s border-line ps-3 text-[12.5px]">
            {d.timeline.map((t, i) => <li key={i}>{fmtDateTime(t.at, lang)} · <b>{t.by}</b> · {t.action}{t.amount ? ` · ${money(t.amount)}` : ""}{t.note ? ` — ${t.note}` : ""}</li>)}
          </ol>
        </section>
        {d.decision ? (
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 font-semibold"><Gavel className="size-4" /> {L("القرار", "Decision")}</div>
            <KV rows={[[L("لصالح", "In favour of"), d.decision.outcome], [L("التعويض", "Award"), money(d.decision.award)], [L("الغرامة", "Penalty"), money(d.decision.penalty)], [L("ملاحظة", "Note"), d.decision.note]]} />
            {moneyPlan ? <p className="mt-2 text-[12.5px] text-muted">{L("من الضمان", "From escrow")}: {L("للمشتري", "to buyer")} {money(moneyPlan.toPayer)} · {L("للبايع", "to seller")} {money(moneyPlan.toPayee)}</p> : null}
            {d.status === "decided" ? <Button className="mt-3" size="sm" variant="secondary" onClick={() => run(() => closeDisputeCase(d.id, actor), L("اتقفل", "Closed"))}>{L("اقفل النزاع", "Close dispute")}</Button> : null}
          </Card>
        ) : null}
        {decidable ? (
          <Card className="grid gap-3 p-4">
            <div className="font-semibold">{L("التحكيم", "Arbitration")}</div>
            <div className="flex flex-wrap gap-2">
              {(["claimant", "split", "respondent"] as const).map((o) => <Pill key={o} active={outcome === o} onClick={() => setOutcome(o)}>{o === "claimant" ? L("لصالح الشاكي", "Claimant") : o === "split" ? L("تقسيم", "Split") : L("لصالح المشكو", "Respondent")}</Pill>)}
            </div>
            {outcome === "split" ? (
              <label className="grid gap-1 text-[13.5px]">
                <span>{L("نسبة التعويض", "Award share")} <span className="num font-semibold">{pct}%</span> {suggested !== null ? <span className="text-muted">({L("مقترح من القضايا المشابهة", "suggested from similar cases")}: {suggested}%)</span> : null}</span>
                <input type="range" min={0} max={100} step={5} value={pct} onChange={(e) => setSplit(Number(e.target.value))} />
              </label>
            ) : null}
            <Input label={L("غرامة على المشكو (جنيه)", "Penalty on the respondent (EGP)")} inputMode="decimal" value={penalty} onChange={(e) => setPenalty(e.target.value)} />
            <Textarea label={L("سبب القرار (الطرفين بيشوفوه)", "Reason (both parties see it)")} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="text-[12.5px] text-muted">{L("التعويض", "Award")}: <b className="num">{money(preview)}</b> · {L(`السقف ${s.policy.trust.compensationCapBp / 100}% من قيمة العملية`, `cap ${s.policy.trust.compensationCapBp / 100}% of the transaction`)}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => run(() => decideDispute(d.id, { outcome, splitPct: pct, penalty: major(Number(penalty) || 0), note }, actor), L("اتسجل القرار والدفتر", "Decision and ledger posted"))}>{L("سجّل القرار", "Record decision")}</Button>
              {d.status !== "escalated" ? <Button variant="ghost" onClick={() => run(() => escalateDispute(d.id, actor, "escalated by platform"), L("اتصعّد", "Escalated"))}>{L("صعّد", "Escalate")}</Button> : null}
            </div>
          </Card>
        ) : null}
        {d.status === "decided" || d.status === "closed" ? null : nowIso > (d.decideBy ?? "9") ? <Badge tone="danger">{L("القرار متأخر", "Decision overdue")}</Badge> : null}
      </div>
    </Sheet>
  );
}
