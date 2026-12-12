/**
 * الفاتورة المقفولة: تعديل طريقة الدفع، والإرجاع (كله أو أصناف) بطريقة دفع يختارها الكاشير أو المدير.
 * كل واحدة بصلاحية في الأدوار (pos.closedPay / pos.closedRefund)، ومن غيرها بموافقة مدير. من غير حذف.
 */
import { useMemo, useState } from "react";
import { RotateCcw, Wallet } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { Payment, PaymentMethod, Receipt } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { METHOD_LABEL } from "@/lib/receipt/model";
import { Button, Dialog, Select, useToast } from "@/ui";
import { activePayMethods, tenderOf } from "@/modules/cc/finance/payMethods";
import { returnable } from "../sale";

export type MethodOpt = { id: string; label: string; method: PaymentMethod; payMethodId: string | null };

/** the sales pay methods (الحسابات > طرق الدفع), or the basic tenders when none are set */
export function useMethodOpts(): MethodOpt[] {
  const fin = useLive("finSettings").data[0];
  const { lang } = useT();
  return useMemo(() => {
    const ms = activePayMethods(fin?.data, "sales").filter((m) => tenderOf(m) !== "employee" && tenderOf(m) !== "customer");
    if (ms.length) return ms.map((m) => ({ id: m.id, label: m.name, method: tenderOf(m), payMethodId: m.id }));
    return (["cash", "card", "wallet", "instapay"] as PaymentMethod[]).map((m) => ({ id: m, label: METHOD_LABEL[m][lang], method: m, payMethodId: null }));
  }, [fin, lang]);
}
const optOf = (opts: MethodOpt[], p: { method: PaymentMethod; payMethodId?: string | null }) => opts.find((o) => o.payMethodId && o.payMethodId === p.payMethodId) ?? opts.find((o) => o.method === p.method) ?? opts[0];

/** تعديل طريقة الدفع: each captured payment of the bill and the receipt's tenders take the new method */
export function EditPayDialog({ open, onClose, sale, payments, onDone }: { open: boolean; onClose: () => void; sale: Receipt; payments: Payment[]; onDone: (r: Receipt) => void }) {
  const db = useDb();
  const { toast } = useToast();
  const { lang } = useT();
  const opts = useMethodOpts();
  const captured = payments.filter((p) => p.status === "captured" && p.method !== "employee" && p.method !== "customer");
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const chosen = (p: Payment) => opts.find((o) => o.id === pick[p.id]) ?? optOf(opts, p);
  const save = async () => {
    setBusy(true);
    try {
      const changes: { from: string; to: string; amount: number }[] = [];
      const moves: { amount: number; from: { method: PaymentMethod; payMethodId?: string | null }; to: { method: PaymentMethod; payMethodId?: string | null } }[] = [];
      for (const p of captured) {
        const o = chosen(p);
        if (o.method === p.method && (o.payMethodId ?? null) === (p.payMethodId ?? null)) continue;
        await db.update("payments", p.id, { method: o.method, payMethodId: o.payMethodId, ...(o.method !== "cash" ? { tendered: null, change: null } : {}) });
        changes.push({ from: optOf(opts, p).label, to: o.label, amount: p.amount });
        moves.push({ amount: p.amount, from: { method: p.method, payMethodId: p.payMethodId ?? null }, to: { method: o.method, payMethodId: o.payMethodId } });
      }
      // the receipt's tenders (the shift, the X/Z report and the accounts read them): the same order as the payments
      const tenders = sale.payments.map((t, i) => {
        const p = captured[i] && captured[i].amount === t.amount ? captured[i] : captured.find((x) => x.amount === t.amount);
        if (!p) return t;
        const o = chosen(p);
        return { ...t, method: o.method, payMethodId: o.payMethodId, label: o.label };
      });
      const r = changes.length ? await db.update("receipts", sale.id, { payments: tenders }) : sale;
      if (changes.length) void db.audit("payment.method_change", "receipts", sale.id, { receipt: sale.receiptNo, changes }).catch(() => undefined);
      // الحسابات: قيد تصحيح لو الوردية اترحّلت خلاص
      let acc = "";
      if (moves.length) {
        try {
          const { postPayMethodChange } = await import("@/modules/cc/finance/posSync");
          const res = await postPayMethodChange(db, sale, moves as never);
          acc = res === "posted" ? "واتعمل قيد التصحيح في الحسابات." : res === "later" ? "الحسابات هتاخد الطريقة الجديدة مع ترحيل الوردية." : "";
        } catch (e) {
          acc = `تعذر قيد التصحيح في الحسابات: ${e instanceof Error ? e.message : String(e)}`;
          void db.audit("ledger.error", "receipts", sale.id, { error: acc }).catch(() => undefined);
        }
      }
      toast({ tone: "success", title: changes.length ? "طريقة الدفع اتعدلت" : "مفيش تغيير", description: acc || undefined });
      onDone(r);
    } catch (e) {
      toast({ tone: "error", title: "تعذر التعديل", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={`تعديل طريقة الدفع · ${sale.receiptNo}`}
      footer={<Button block size="lg" icon={<Wallet className="size-5" />} loading={busy} disabled={!captured.length} onClick={() => void save()}>احفظ</Button>}>
      {captured.length ? (
        <div className="grid gap-3">
          {captured.map((p) => (
            <div key={p.id} className="grid gap-1">
              <span className="num text-[13.5px] font-semibold">{formatMoney(p.amount, { lang })}{p.splitLabel ? ` · ${p.splitLabel}` : ""}</span>
              <Select aria-label="طريقة الدفع" value={chosen(p).id} onChange={(e) => setPick((x) => ({ ...x, [p.id]: e.target.value }))} options={opts.map((o) => ({ value: o.id, label: o.label }))} />
            </div>
          ))}
          <p className="text-[12.5px] text-muted">الوردية وتقرير X/Z بيتعدلوا. لو الوردية اتقفلت واتسجلت في الحسابات، عدّل القيد من الحسابات كمان.</p>
        </div>
      ) : <p className="text-[14px] text-muted">مفيش دفعات تتعدل على الفاتورة دي.</p>}
    </Dialog>
  );
}

/** الإرجاع: the lines (all or some) and the method the money goes back by, not necessarily the one it was paid with */
export function RefundBillDialog({ open, onClose, sale, returns, payments, shiftOpen, onRefund }: {
  open: boolean;
  onClose: () => void;
  sale: Receipt;
  returns: Receipt[];
  payments: Payment[];
  shiftOpen: boolean;
  onRefund: (picks: { lineId: string; qty: number }[], opt: MethodOpt, reason: string, delivery: boolean) => void;
}) {
  const { L, lang, loc } = useT();
  // رسوم التوصيل (Saqr 2026-12-11 21:47): بترجع مع الأصناف علشان الزبون ياخد فلوسه كلها، ومرة واحدة بس
  const feeLeft = sale.bill.deliveryFee > 0 && !returns.some((r) => r.bill.deliveryFee > 0);
  const [fee, setFee] = useState(true);
  const opts = useMethodOpts();
  const left = useMemo(() => returnable(sale, returns), [sale, returns]);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const first = payments.find((p) => p.status === "captured");
  const [optId, setOptId] = useState("");
  const opt = opts.find((o) => o.id === optId) ?? (first ? optOf(opts, first) : opts[0]);
  const [reason, setReason] = useState("");
  const chosen = Object.entries(picks).filter(([, q]) => q > 0).map(([lineId, qty]) => ({ lineId, qty }));
  const estimate = chosen.reduce((a, p) => {
    const l = sale.bill.lines.find((x) => x.id === p.lineId)!;
    return a + Math.round((l.total * p.qty) / l.qty);
  }, 0) + (feeLeft && fee && chosen.length ? sale.bill.deliveryFee + sale.bill.deliveryVat : 0);
  return (
    <Dialog open={open} onClose={onClose} size="lg" title={`إرجاع · ${sale.receiptNo}`} description="بيطلع إيصال مرتجع مربوط بالفاتورة الأصلية، والفاتورة الأصلية بتفضل في السجل"
      footer={<Button variant="danger" size="lg" disabled={!chosen.length || !reason.trim() || !shiftOpen || !opt} onClick={() => opt && onRefund(chosen, opt, reason.trim(), feeLeft && fee)} icon={<RotateCcw className="size-5" />}>رجّع ≈ {formatMoney(estimate, { lang })}</Button>}>
      <div className="grid gap-4">
        {!shiftOpen ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13.5px] font-medium text-warn">لازم وردية مفتوحة على الجهاز ده عشان المرتجع يتسجل في الدرج.</p> : null}
        <div className="flex justify-end">
          <button type="button" className="text-[13px] font-semibold text-primary" onClick={() => setPicks(Object.fromEntries(sale.bill.lines.map((l) => [l.id, left.get(l.id) ?? 0])))}>رجّع الكل</button>
        </div>
        <ul className="grid gap-1.5">
          {sale.bill.lines.map((l) => {
            const max = left.get(l.id) ?? 0;
            const q = picks[l.id] ?? 0;
            return (
              <li key={l.id} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2", q ? "border-danger/40 bg-danger-soft/40" : "border-line", !max && "opacity-50")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{loc(l.name)}</span>
                  <span className="num block text-[12px] text-muted">{l.qty} × {formatMoney(l.unitPrice, { lang })} {max < l.qty ? `· ${L("اترجع", "returned")} ${l.qty - max}` : ""}</span>
                </span>
                <span className="num flex items-center gap-1">
                  <button type="button" className="size-9 rounded-lg border border-line disabled:opacity-40" disabled={!q} onClick={() => setPicks((p) => ({ ...p, [l.id]: q - 1 }))} aria-label="-">−</button>
                  <span className="w-10 text-center">{q}/{max}</span>
                  <button type="button" className="size-9 rounded-lg border border-line disabled:opacity-40" disabled={q >= max} onClick={() => setPicks((p) => ({ ...p, [l.id]: q + 1 }))} aria-label="+">+</button>
                </span>
              </li>
            );
          })}
        </ul>
        {feeLeft ? (
          <label className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5">
            <span className="font-semibold">رجّع رسوم التوصيل كمان <span className="num text-muted">({formatMoney(sale.bill.deliveryFee + sale.bill.deliveryVat, { lang })})</span></span>
            <input type="checkbox" className="size-5 accent-[var(--sf-primary)]" checked={fee} onChange={(e) => setFee(e.target.checked)} />
          </label>
        ) : null}
        <Select label="طريقة دفع المرتجع" value={opt?.id ?? ""} onChange={(e) => setOptId(e.target.value)} options={opts.map((o) => ({ value: o.id, label: o.label }))} />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب المرتجع" aria-label="السبب" className="h-11 rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-primary focus:shadow-[var(--sf-glow)]" />
      </div>
    </Dialog>
  );
}
