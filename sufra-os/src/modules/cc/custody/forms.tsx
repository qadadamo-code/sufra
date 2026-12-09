/** The custody dialogs: give a custody, file receipts, return cash, settle, petty voucher, open a box. */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import { Button, Dialog, Input, Select, useToast } from "@/ui";
import { fmt, fromText, toText } from "../finance/ui";
import { custodyProgress, dataOf, spendTotal, type CustodyData, type FundData, type SpendLine } from "./model";
import { addVoucher, issueCustody, openFund, requestCustody, returnCash, settleCustody, submitClaim } from "./ops";
import { fmtDay, MemberSelect, MoneySelect, PhotoField, todayCairo, type CustodyCtx } from "./bits";

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Row { accountId: string; amount: string; memo: string; vendor: string; invoiceNo: string }
const blank = (): Row => ({ accountId: "", amount: "", memo: "", vendor: "", invoiceNo: "" });
const toLines = (rows: Row[]): SpendLine[] => rows.map((r) => ({ accountId: r.accountId, amount: fromText(r.amount), memo: r.memo.trim(), ...(r.vendor.trim() ? { vendor: r.vendor.trim() } : {}), ...(r.invoiceNo.trim() ? { invoiceNo: r.invoiceNo.trim() } : {}) }));

/** بنود المصروف: account, amount, what for, the shop and the invoice number */
function SpendRows({ ctx, rows, onChange }: { ctx: CustodyCtx; rows: Row[]; onChange: (r: Row[]) => void }) {
  const set = (i: number, p: Partial<Row>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const options = [{ value: "", label: "حساب المصروف" }, ...ctx.expenseAccounts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name.ar}` }))];
  return (
    <div className="grid gap-2">
      {rows.map((r, i) => (
        <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1.4fr_0.8fr_auto]">
          <Select aria-label={`حساب البند ${i + 1}`} value={r.accountId} onChange={(e) => set(i, { accountId: e.target.value })} options={options} />
          <Input aria-label={`مبلغ البند ${i + 1}`} placeholder="المبلغ" inputMode="decimal" dir="ltr" className="num" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} />
          <Button type="button" variant="ghost" size="sm" aria-label="شيل البند" icon={<Trash2 className="size-4" />} disabled={rows.length === 1} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
          <Input aria-label={`بيان البند ${i + 1}`} placeholder="البيان (اشتريت إيه)" value={r.memo} onChange={(e) => set(i, { memo: e.target.value })} wrapClassName="sm:col-span-1" />
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <Input aria-label={`المحل ${i + 1}`} placeholder="المحل / المورد" value={r.vendor} onChange={(e) => set(i, { vendor: e.target.value })} />
            <Input aria-label={`رقم الفاتورة ${i + 1}`} placeholder="رقم الفاتورة" dir="ltr" value={r.invoiceNo} onChange={(e) => set(i, { invoiceNo: e.target.value })} />
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between">
        <Button type="button" size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => onChange([...rows, blank()])}>بند تاني</Button>
        <span className="text-[13.5px]">الإجمالي: <b className="num">{fmt(spendTotal(toLines(rows)))}</b></span>
      </div>
    </div>
  );
}

export function IssueDialog({ ctx, open, onClose, memberId: fixed }: { ctx: CustodyCtx; open: boolean; onClose: () => void; memberId?: string }) {
  const db = useDb();
  const { toast } = useToast();
  const [v, setV] = useState({ memberId: fixed ?? "", amount: "", purpose: "", dueDate: "", moneyId: "" });
  const [busy, setBusy] = useState(false);
  const holding = ctx.ledger.get(v.memberId) ?? 0;
  const save = async () => {
    setBusy(true);
    try {
      const d = await requestCustody(db, { memberId: v.memberId, amount: fromText(v.amount), purpose: v.purpose, date: todayCairo(), dueDate: v.dueDate || null, moneyId: v.moneyId || null }, ctx.actor);
      toast({ tone: "success", title: d.status === "issued" ? "اتصرفت العهدة واتقيدت" : "الطلب اتبعت للاعتماد" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} size="md" title="عهدة نقدية جديدة" description={`فوق ${fmt(ctx.rules.approveAbove ?? 0)} بتستنى اعتماد. أقصى عهدة للموظف ${ctx.rules.maxPerMember != null ? fmt(ctx.rules.maxPerMember) : "من غير حد"}.`}
      footer={<Button size="lg" block loading={busy} onClick={() => void save()}>{ctx.canApprove ? "صرف العهدة" : "اطلب العهدة"}</Button>}>
      <div className="grid gap-3">
        {fixed ? null : <MemberSelect ctx={ctx} value={v.memberId} onChange={(memberId) => setV({ ...v, memberId })} />}
        {v.memberId ? <p className="text-[13px] text-muted">معاه دلوقتي: <b className="num text-ink">{fmt(holding)}</b></p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="المبلغ" inputMode="decimal" dir="ltr" className="num" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          <Input label="يتسوّى قبل" type="date" dir="ltr" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} hint={`فاضي = بعد ${ctx.rules.settleDays} أيام`} />
        </div>
        <Input label="الغرض" placeholder="مثلاً: شراء خضار من السوق" value={v.purpose} onChange={(e) => setV({ ...v, purpose: e.target.value })} />
        <MoneySelect ctx={ctx} value={v.moneyId} onChange={(moneyId) => setV({ ...v, moneyId })} label="تتصرف من" />
      </div>
    </Dialog>
  );
}

export function ApproveIssueDialog({ ctx, doc, onClose }: { ctx: CustodyCtx; doc: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [moneyId, setMoneyId] = useState("");
  const [busy, setBusy] = useState(false);
  if (!doc) return null;
  const d = dataOf<CustodyData>(doc);
  const go = async () => {
    setBusy(true);
    try { await issueCustody(db, doc.id, { moneyId: moneyId || d.moneyId || "" }, ctx.actor); toast({ tone: "success", title: "اتصرفت العهدة" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر الصرف", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="sm" title={`اعتماد عهدة ${doc.code}: ${doc.name}`} description={`${fmt(doc.amount)} — ${d.purpose}`} footer={<Button size="lg" block loading={busy} onClick={() => void go()}>اعتماد وصرف</Button>}>
      <MoneySelect ctx={ctx} value={moneyId || d.moneyId || ""} onChange={setMoneyId} label="تتصرف من" />
    </Dialog>
  );
}

/** تسوية بفواتير: the member (or the cashier for them) files what was spent with the receipt photos */
export function ClaimDialog({ ctx, open, onClose, memberId: fixed, custody }: { ctx: CustodyCtx; open: boolean; onClose: () => void; memberId?: string; custody?: CcDoc | null }) {
  const db = useDb();
  const { toast } = useToast();
  const [memberId, setMemberId] = useState(fixed ?? custody?.memberId ?? "");
  const [custodyId, setCustodyId] = useState(custody?.id ?? "");
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const open_ = ctx.of("custody").filter((d) => d.memberId === memberId && d.status === "issued");
  const save = async () => {
    setBusy(true);
    try {
      const d = await submitClaim(db, { memberId, custodyId: custodyId || null, date: todayCairo(), lines: toLines(rows), photos }, ctx.actor);
      toast({ tone: "success", title: d.status === "posted" ? "اتقيدت التسوية" : "الفواتير اتبعتت للاعتماد" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} size="lg" title="تسوية عهدة بفواتير" description={ctx.rules.photoAbove != null ? `البند اللي أكبر من ${fmt(ctx.rules.photoAbove)} لازم صورة فاتورته.` : undefined}
      footer={<Button size="lg" block loading={busy} onClick={() => void save()}>{ctx.canApprove ? "اعتماد وقيد" : "ابعت للاعتماد"}</Button>}>
      <div className="grid gap-3">
        {fixed || custody ? null : <MemberSelect ctx={ctx} value={memberId} onChange={(m) => { setMemberId(m); setCustodyId(""); }} />}
        {memberId ? <p className="text-[13px] text-muted">رصيد العهدة: <b className="num text-ink">{fmt(ctx.ledger.get(memberId) ?? 0)}</b></p> : null}
        {open_.length && !custody ? <Select label="من عهدة" value={custodyId} onChange={(e) => setCustodyId(e.target.value)} options={[{ value: "", label: "من الرصيد عموماً" }, ...open_.map((d) => ({ value: d.id, label: `${d.code} · ${dataOf<CustodyData>(d).purpose} (${fmt(custodyProgress(d, ctx.docs).left)} باقي)` }))]} /> : null}
        <SpendRows ctx={ctx} rows={rows} onChange={setRows} />
        <PhotoField photos={photos} onChange={setPhotos} />
      </div>
    </Dialog>
  );
}

export function ReturnDialog({ ctx, open, onClose, memberId: fixed, settle }: { ctx: CustodyCtx; open: boolean; onClose: () => void; memberId?: string; settle?: CcDoc | null }) {
  const db = useDb();
  const { toast } = useToast();
  const left = settle ? custodyProgress(settle, ctx.docs).left : 0;
  const [memberId, setMemberId] = useState(fixed ?? settle?.memberId ?? "");
  const [amount, setAmount] = useState(settle ? toText(left) : "");
  const [moneyId, setMoneyId] = useState(settle ? dataOf<CustodyData>(settle).moneyId ?? "" : "");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      if (settle) await settleCustody(db, settle.id, { moneyId, date: todayCairo() }, ctx.actor);
      else await returnCash(db, { memberId, amount: fromText(amount), moneyId, date: todayCairo() }, ctx.actor);
      toast({ tone: "success", title: settle ? "اتسوّت العهدة" : "اتسجل رد النقدية" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={settle ? `تسوية نهائية للعهدة ${settle.code}` : "رد نقدية من عهدة"}
      description={settle ? `اتصرف ${fmt(custodyProgress(settle, ctx.docs).spent)}، واترد ${fmt(custodyProgress(settle, ctx.docs).returned)}. الباقي ${fmt(left)} بيرجع الخزينة والعهدة تتقفل.` : undefined}
      footer={<Button size="lg" block loading={busy} onClick={() => void go()}>{settle ? "سوّي واقفل العهدة" : "سجّل الاستلام"}</Button>}>
      <div className="grid gap-3">
        {fixed || settle ? null : <MemberSelect ctx={ctx} value={memberId} onChange={setMemberId} />}
        {!settle ? <Input label="المبلغ" inputMode="decimal" dir="ltr" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} hint={memberId ? `رصيد العهدة ${fmt(ctx.ledger.get(memberId) ?? 0)}` : undefined} /> : null}
        {settle && left <= 0 ? null : <MoneySelect ctx={ctx} value={moneyId} onChange={setMoneyId} label="تتسلم في" />}
      </div>
    </Dialog>
  );
}

export function VoucherDialog({ ctx, fund, onClose }: { ctx: CustodyCtx; fund: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [payee, setPayee] = useState("");
  const [busy, setBusy] = useState(false);
  if (!fund) return null;
  const save = async () => {
    setBusy(true);
    try { const d = await addVoucher(db, { fundId: fund.id, date: todayCairo(), lines: toLines(rows), photos, payee }, ctx.actor); toast({ tone: "success", title: d.status === "posted" ? "اتصرف السند واتقيد" : "السند مستني الاعتماد" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={`سند صرف من ${fund.name}`} description={`فوق ${fmt(ctx.rules.pettyApproveAbove ?? 0)} السند بيستنى الاعتماد.`} footer={<Button size="lg" block loading={busy} onClick={() => void save()}>صرف</Button>}>
      <div className="grid gap-3">
        <Input label="اتصرف لمين" placeholder="الاسم أو المحل" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <SpendRows ctx={ctx} rows={rows} onChange={setRows} />
        <PhotoField photos={photos} onChange={setPhotos} />
      </div>
    </Dialog>
  );
}

export function FundDialog({ ctx, open, onClose }: { ctx: CustodyCtx; open: boolean; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [v, setV] = useState({ name: "صندوق نثرية", branchId: ctx.branchId ?? "", ceiling: "2000", minBalance: "300", custodianId: "", fromMoneyId: "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await openFund(db, { name: v.name, branchId: v.branchId || null, ceiling: fromText(v.ceiling), minBalance: fromText(v.minBalance), custodianId: v.custodianId || null, fromMoneyId: v.fromMoneyId, date: todayCairo() }, ctx.actor); toast({ tone: "success", title: "اتفتح الصندوق واتمول" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} size="md" title="صندوق نثرية جديد" description="صندوق مستديم: بيتمول بسقفه، والمصروف منه بيتعوّض من الخزينة لحد ما يرجع لسقفه." footer={<Button size="lg" block loading={busy} onClick={() => void save()}>افتح الصندوق</Button>}>
      <div className="grid gap-3">
        <Input label="اسم الصندوق" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <Select label="الفرع" value={v.branchId} onChange={(e) => setV({ ...v, branchId: e.target.value })} options={ctx.fin.branches.map((b) => ({ value: b.id, label: b.name.ar }))} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="السقف" inputMode="decimal" dir="ltr" className="num" value={v.ceiling} onChange={(e) => setV({ ...v, ceiling: e.target.value })} />
          <Input label="نبّه لو قل عن" inputMode="decimal" dir="ltr" className="num" value={v.minBalance} onChange={(e) => setV({ ...v, minBalance: e.target.value })} />
        </div>
        <MemberSelect ctx={ctx} value={v.custodianId} onChange={(custodianId) => setV({ ...v, custodianId })} label="أمين الصندوق" />
        <MoneySelect ctx={ctx} value={v.fromMoneyId} onChange={(fromMoneyId) => setV({ ...v, fromMoneyId })} label="يتمول من" />
      </div>
    </Dialog>
  );
}

export function FundCard({ fund }: { fund: CcDoc }) {
  const f = dataOf<FundData>(fund);
  return <span>{fund.name} · سقف <b className="num">{fmt(f.ceiling)}</b>{f.custodianName ? ` · أمين: ${f.custodianName}` : ""} · من <span className="num">{fmtDay(fund.date)}</span></span>;
}
