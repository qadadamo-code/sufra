/** H4.7 compensation/penalty ledger + H4.8 escrow board (force release/refund with a reason). */
import { useMemo, useState } from "react";
import { BookOpen, Lock, Wallet } from "lucide-react";
import type { EscrowState, LedgerEntry, PartnerRef } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, Dialog, Input, Select, StatTile } from "@/ui";
import { major } from "@/lib/money";
import { cn } from "@/lib/cn";
import { usePartnersState } from "../store";
import { remaining, ESCROW_LABEL } from "../escrow";
import { totalsByType } from "../disputes";
import { forceEscrow, partnerByRef, postLedger } from "../service";
import { useActor, useRun } from "../hooks";
import { EscrowBadge, fmtDateTime, Pill, useMoney } from "../ui";

const LEDGER_LABEL: Record<LedgerEntry["type"], { ar: string; en: string }> = {
  compensation: { ar: "تعويض", en: "Compensation" },
  penalty: { ar: "غرامة", en: "Penalty" },
  waiver: { ar: "إعفاء", en: "Waiver" },
  bonus: { ar: "مكافأة", en: "Bonus" },
  escrow_hold: { ar: "حجز ضمان", en: "Escrow hold" },
  escrow_release: { ar: "صرف ضمان", en: "Escrow release" },
  escrow_refund: { ar: "رد ضمان", en: "Escrow refund" },
  adjustment: { ar: "تسوية", en: "Adjustment" },
};

export default function Money() {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const money = useMoney();
  const actor = useActor();
  const run = useRun();
  const [state, setState] = useState<EscrowState | "all">("all");
  const [force, setForce] = useState<{ id: string; action: "release" | "refund" } | null>(null);
  const [reason, setReason] = useState("");
  const [manual, setManual] = useState(false);
  const [m, setM] = useState({ partnerId: s.partners[0]?.id ?? "", type: "bonus" as LedgerEntry["type"], amount: "", note: "" });
  const escrows = useMemo(() => (state === "all" ? s.escrows : s.escrows.filter((e) => e.state === state)), [s.escrows, state]);
  const totals = useMemo(() => totalsByType(s.ledger), [s.ledger]);
  const nameOf = (r: PartnerRef) => partnerByRef(s, r)?.name ?? r.refId.slice(0, 8);
  const held = s.escrows.reduce((a, e) => a + Math.max(0, remaining(e)), 0);
  const frozen = s.escrows.reduce((a, e) => a + e.frozen, 0);
  const postManual = () => {
    const p = s.partners.find((x) => x.id === m.partnerId);
    if (!p) return;
    const amt = major(Number(m.amount) || 0);
    const signed = m.type === "penalty" ? -Math.abs(amt) : Math.abs(amt);
    if (run(() => postLedger({ party: p.ref, type: m.type, amount: signed, ref: `manual:${Date.now()}`, source: "manual", note: m.note }, actor), L("اتسجل في الدفتر", "Posted")) !== undefined) setManual(false);
  };
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label={L("محجوز", "Held")} value={money(held)} icon={<Lock />} tone="info" />
        <StatTile index={1} label={L("مجمّد لنزاع", "Frozen (disputes)")} value={money(frozen)} icon={<Lock />} tone="warn" />
        <StatTile index={2} label={L("تعويضات", "Compensation")} value={money(totals.compensation)} icon={<Wallet />} tone="ok" />
        <StatTile index={3} label={L("غرامات", "Penalties")} value={money(Math.abs(totals.penalty))} icon={<Wallet />} tone="danger" />
      </div>
      <Card>
        <CardHeader icon={<Lock />} title={L("الضمان", "Escrow")} subtitle={L("بيتصرف بعد تأكيد الاستلام + مهلة حسب المستوى", "Released after proof of receipt + a delay by tier")} />
        <div className="flex gap-2 overflow-x-auto px-5 pb-3">
          {(["all", "held", "release_scheduled", "frozen", "released", "refunded", "split"] as const).map((x) => <Pill key={x} active={state === x} onClick={() => setState(x)}>{x === "all" ? L("الكل", "All") : loc(ESCROW_LABEL[x])}</Pill>)}
        </div>
        <div className="overflow-x-auto px-5 pb-5">
          <table className="w-full min-w-[40rem] text-[13px]">
            <thead className="text-muted"><tr><th className="py-2 text-start font-medium">{L("العملية", "Txn")}</th><th className="text-start font-medium">{L("الدافع ← المستفيد", "Payer → payee")}</th><th className="text-end font-medium">{L("المبلغ", "Amount")}</th><th className="text-end font-medium">{L("الباقي", "Left")}</th><th className="text-start font-medium">{L("الحالة", "State")}</th><th /></tr></thead>
            <tbody>
              {escrows.map((e) => {
                const t = s.txns.find((x) => x.id === e.txnId);
                const live = ["held", "release_scheduled", "frozen"].includes(e.state);
                return (
                  <tr key={e.id} className="border-t border-line">
                    <td className="num py-2">{t?.code ?? "—"}</td>
                    <td>{nameOf(e.payer)} → {nameOf(e.payee)}</td>
                    <td className="num text-end">{money(e.amount)}</td>
                    <td className="num text-end">{money(remaining(e))}</td>
                    <td><EscrowBadge state={e.state} /> {e.releaseAt && live ? <span className="text-[11.5px] text-muted">{fmtDateTime(e.releaseAt, lang)}</span> : null}</td>
                    <td className="text-end">
                      {live ? (
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="soft" onClick={() => setForce({ id: e.id, action: "release" })}>{L("اصرف", "Release")}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setForce({ id: e.id, action: "refund" })}>{L("رجّع", "Refund")}</Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader icon={<BookOpen />} title={L("دفتر التعويضات والغرامات", "Compensation & penalty ledger")} subtitle={L("مفيش قيد بيتسجل مرتين (مفتاح المرجع)", "No entry posts twice (reference key)")} action={<Button size="sm" variant="soft" onClick={() => setManual(true)}>{L("قيد يدوي", "Manual entry")}</Button>} />
        <ul className="grid gap-1.5 px-5 pb-5 text-[13px]">
          {[...s.ledger].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60).map((l) => (
            <li key={l.id} className={cn("grid grid-cols-[1fr_auto] gap-2 rounded-xl bg-surface-2 px-3 py-2", l.reversedBy && "opacity-60 line-through")}>
              <span><Badge size="sm" tone={l.amount < 0 ? "danger" : "ok"}>{loc(LEDGER_LABEL[l.type])}</Badge> {nameOf(l.party)} · <span className="text-muted">{l.source}</span>{l.note ? ` · ${l.note}` : ""} <span className="text-[11.5px] text-faint">{fmtDateTime(l.at, lang)}</span></span>
              <span className={cn("num font-semibold", l.amount < 0 ? "text-danger" : "text-ok")}>{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Dialog open={!!force} onClose={() => setForce(null)} title={force?.action === "release" ? L("صرف الضمان يدوياً", "Release escrow manually") : L("رد الضمان للدافع", "Refund escrow to the payer")} description={L("بيتسجل في السجل باسمك والسبب.", "Recorded in the audit with your name and reason.")} footer={<><Button variant="ghost" onClick={() => setForce(null)}>{L("رجوع", "Back")}</Button><Button onClick={() => { if (force && run(() => forceEscrow(force.id, force.action, actor, reason), L("تم", "Done")) !== undefined) { setForce(null); setReason(""); } }}>{L("تأكيد", "Confirm")}</Button></>}>
        <Input label={L("السبب", "Reason")} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Dialog>
      <Dialog open={manual} onClose={() => setManual(false)} title={L("قيد يدوي", "Manual ledger entry")} footer={<><Button variant="ghost" onClick={() => setManual(false)}>{L("رجوع", "Back")}</Button><Button onClick={postManual}>{L("سجّل", "Post")}</Button></>}>
        <div className="grid gap-3">
          <Select label={L("الشريك", "Partner")} value={m.partnerId} onChange={(e) => setM({ ...m, partnerId: e.target.value })} options={s.partners.map((p) => ({ value: p.id, label: p.name }))} />
          <Select label={L("النوع", "Type")} value={m.type} onChange={(e) => setM({ ...m, type: e.target.value as LedgerEntry["type"] })} options={(["bonus", "penalty", "compensation", "waiver", "adjustment"] as const).map((t) => ({ value: t, label: loc(LEDGER_LABEL[t]) }))} />
          <Input label={L("المبلغ (جنيه)", "Amount (EGP)")} inputMode="decimal" value={m.amount} onChange={(e) => setM({ ...m, amount: e.target.value })} />
          <Input label={L("ملاحظة", "Note")} value={m.note} onChange={(e) => setM({ ...m, note: e.target.value })} />
        </div>
      </Dialog>
    </div>
  );
}
