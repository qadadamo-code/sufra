/** Tenders: cash (quick notes, change), card, wallet, InstaPay, pay link; split tender and shares; tips on non-cash. */
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Banknote, Check as CheckIcon, CreditCard, Gift, Link2, QrCode, Smartphone, UserRound, X } from "lucide-react";
import type { Check, Payment, PaymentMethod } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, major, type Units } from "@/lib/money";
import { METHOD_LABEL } from "@/lib/receipt/model";
import { AnimatedMoney, Badge, Button, Dialog, IconButton, spring, useHotkeys, useReduced } from "@/ui";
import { changeDue, quickTenders, remaining, toPiastre, TENDERS } from "../math";
import { MoneyKeypad } from "./bits";
import { PayLinkPanel } from "@/modules/payments/PayLinkPanel";
import { useLive } from "@/data/hooks";
import { activePayMethods, onChannel, tenderOf } from "@/modules/cc/finance/payMethods";
import { useSession } from "@/auth/session";
import { onInBranch } from "@/data/channels";
import { normalizeGiftCode, usable } from "@/lib/promo/giftcards";
import { useProfile } from "@/modules/onboarding/useProfile";
import { cashRound, fxNeeded, fxTender, roundingStepFor } from "../tillRules";

const ICON: Record<PaymentMethod, typeof Banknote> = { cash: Banknote, card: CreditCard, wallet: Smartphone, instapay: QrCode, online: Link2, gift_card: Gift, employee: UserRound, customer: UserRound };

export interface TenderInput {
  method: PaymentMethod;
  amount: Units;
  tip: Units;
  tendered: Units | null;
  reference: string | null;
  splitLabel: string | null;
  /** طريقة الدفع المعرفة في الحسابات > المبيعات > طرق الدفع */
  payMethodId?: string | null;
  /** تقريب الكاش: المدفوع − المستحق (ملف المطعم > الكاشير > التقريب) */
  rounding?: Units;
  /** كاش بعملة أجنبية: tendered = قيمتها بالجنيه، والباقي بالجنيه */
  currency?: string | null;
  fxAmount?: number | null;
  fxRate?: number | null;
}

/** a tender on the dialog: a payment method defined in الحسابات (each with its till / bank), else the plain ones */
interface TenderOpt { key: string; label: string; method: PaymentMethod; payMethodId: string | null; isDefault?: boolean }
function useTenderOpts(plain: PaymentMethod[], channelId: string | null): TenderOpt[] {
  const { lang } = useT();
  const fs = useLive("finSettings").data[0];
  const { branchId } = useSession();
  return useMemo(() => {
    // كل فرع له طرق دفع خاصة بيه
    // وكل قناة بيع ليها طرق الدفع بتاعتها والطريقة الافتراضية
    // a channel some methods are set for (طلبات) shows only those methods
    const here = activePayMethods(fs?.data, "sales").filter((m) => onInBranch(m, branchId));
    const own = channelId ? here.filter((m) => m.channelIds?.includes(channelId)) : [];
    const defined = own.length ? own : here.filter((m) => onChannel(m, channelId));
    return defined.length ? defined.map((m) => ({ key: m.id, label: m.name, method: tenderOf(m), payMethodId: m.id, isDefault: !!channelId && !!m.defaultFor?.includes(channelId) })) : plain.map((m) => ({ key: m, label: METHOD_LABEL[m][lang], method: m, payMethodId: null }));
  }, [fs, lang, plain, branchId, channelId]);
}

/** رسوم التوصيل على الفاتورة ولصالح مين */
export interface PayDelivery { fee: Units; party: Units; pct: number; to: "restaurant" | "driver" | "company" | "employees"; who: string; provider: string; mode: "daily" | "monthly" | "outside" }

export function PaymentDialog({ open, onClose, check, payments, shares, tipsEnabled, delivery, busy, onTender, onVoid, onComplete, onLinkPaid, staff, credit, staffOff, channelId = null }: {
  /** قناة البيع: طرق الدفع بتاعتها بس، والافتراضية متحددة */
  channelId?: string | null;
  delivery?: PayDelivery | null;
  /** الزبون موظف: «على حساب موظف» بيبعت للموظف يوافق من جهازه */
  staff?: { name: string; onAsk: (amount: Units) => void } | null;
  /** الزبون يقبل حساب آجل: «آجل على حساب الزبون» بموافقة المدير */
  credit?: { name: string; onAsk: (amount: Units) => void } | null;
  /** خصم الموظف على الدفع بأي طريقة: on = متطبق على الفاتورة */
  staffOff?: { name: string; pct: number; meal: Units; amount: Units; on: boolean; onToggle: () => void } | null;
  open: boolean;
  onClose: () => void;
  check: Check | null;
  payments: Payment[];
  shares: { amounts: Units[]; labels: string[] } | null;
  tipsEnabled: boolean;
  busy: boolean;
  onTender: (t: TenderInput) => Promise<void>;
  onVoid: (p: Payment) => void;
  onComplete: () => void;
  /** pay-by-link confirmed by the gateway (payment already recorded server-side / by the demo webhook) */
  onLinkPaid?: () => void;
}) {
  const { L, lang } = useT();
  const reduced = useReduced();
  const total = check?.total ?? 0;
  const captured = payments.filter((p) => p.status === "captured");
  const due = remaining(total, captured);
  const shareIdx = shares ? Math.min(captured.filter((p) => p.splitLabel).length, shares.amounts.length - 1) : -1;
  const shareDue = shares && shareIdx >= 0 ? Math.min(due, shares.amounts[shareIdx]) : due;
  const tenderOpts = useTenderOpts(TENDERS, channelId);
  const opts = useMemo(() => [...tenderOpts, ...(staff ? [{ key: "employee", label: `على حساب ${staff.name}`, method: "employee" as PaymentMethod, payMethodId: null }] : []), ...(credit ? [{ key: "customer", label: `آجل على ${credit.name}`, method: "customer" as PaymentMethod, payMethodId: null }] : [])], [tenderOpts, staff, credit]);
  const [sel, setSel] = useState<string>("cash");
  const opt = opts.find((o) => o.key === sel) ?? opts[0];
  const method: PaymentMethod = opt?.method ?? "cash";
  const [amount, setAmount] = useState<Units>(0);
  const [tip, setTip] = useState<Units>(0);
  const [ref, setRef] = useState("");

  useEffect(() => {
    if (open) setSel(tenderOpts.find((o) => o.isDefault)?.key ?? tenderOpts[0]?.key ?? "cash");
  }, [open, tenderOpts]);
  useEffect(() => {
    if (!open) return;
    setAmount(shareDue);
    setTip(0);
    setRef("");
  }, [open, shareDue]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setTip(0), [method]);

  const isCash = method === "cash";
  // تقريب الكاش وعملات أجنبية (ملف المطعم)
  const profile = useProfile();
  const rd = useMemo(() => cashRound(due, roundingStepFor(profile.pos, "cash"), profile.pos.roundingMode), [due, profile.pos]);
  const currencies = profile.pos.multiCurrency.on ? profile.pos.multiCurrency.currencies.filter((c) => c.rate > 0) : [];
  const [cur, setCur] = useState("");
  const [fxAmt, setFxAmt] = useState("");
  useEffect(() => {
    if (!open) return;
    setCur("");
    setFxAmt("");
  }, [open]);
  const fx = isCash && cur ? currencies.find((c) => c.code === cur) ?? null : null;
  const fxVal = useMemo(() => {
    if (!fx || !(Number(fxAmt) > 0)) return null;
    try {
      return fxTender(due, Number(fxAmt), fx);
    } catch {
      return null;
    }
  }, [fx, fxAmt, due]);
  // the tender closes the check once the guest hands the rounded amount
  const rounded = isCash && !fx && rd.rounding !== 0 && toPiastre(amount) >= rd.pay;
  useEffect(() => {
    // the full due typed or pre-filled: what the guest actually hands is the rounded amount
    if (open && isCash && rd.rounding && amount === due && shareDue === due) setAmount(rd.pay);
  }, [open, isCash, rd, due, amount, shareDue]);
  // gift card tender: the code goes in `ref`; the amount is capped at the card's balance (marketing/ops redeemGiftCard)
  const gc = useLive("giftCards", { where: { code: normalizeGiftCode(ref) } }, { enabled: method === "gift_card" && ref.trim().length >= 6 }).data[0] ?? null;
  const gcUsable = method === "gift_card" && gc ? usable(gc, due) : 0;
  const isLink = method === "online";
  const apply = fx ? (fxVal?.applied ?? 0) : rounded ? due : Math.min(toPiastre(amount), due);
  const change = fx ? (fxVal?.change ?? 0) : rounded ? Math.max(0, toPiastre(amount) - rd.pay) : isCash ? changeDue(apply, amount) : 0;
  const quickBase = isCash && rd.rounding && shareDue === due ? rd.pay : shareDue;
  const quick = useMemo(() => quickTenders(quickBase as Units), [quickBase]);
  const canTake = fx ? !busy && due > 0 && !!fxVal && fxVal.applied > 0 : !busy && due > 0 && amount > 0 && (isCash || amount <= due) && method !== "online" && (method !== "gift_card" || (gcUsable > 0 && amount <= gcUsable));

  const driverNet = isCash && delivery && delivery.mode === "daily" && delivery.party > 0 && apply >= due ? (Math.max(0, apply - delivery.party) as Units) : null;
  const take = async () => {
    if (!canTake) return;
    const splitLabel = shares ? shares.labels[shareIdx] : null;
    if (fx && fxVal) {
      await onTender({ method: "cash", amount: fxVal.applied, tip: 0, tendered: fxVal.egp, reference: null, splitLabel, payMethodId: opt?.payMethodId ?? null, currency: fx.code, fxAmount: Number(fxAmt), fxRate: fx.rate });
      return;
    }
    await onTender({ method, amount: apply, tip: isCash ? 0 : tip, tendered: isCash ? toPiastre(amount) : null, reference: ref.trim() || null, splitLabel, payMethodId: opt?.payMethodId ?? null, ...(rounded ? { rounding: rd.rounding } : {}) });
  };
  useHotkeys({ "mod+enter": take }, { enabled: open, inInputs: true });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={L("الدفع", "Payment")}
      description={shares ? L(`مقسوم على ${shares.amounts.length} — الجزء ${shareIdx + 1}`, `Split ${shares.amounts.length} ways — share ${shareIdx + 1}`) : undefined}
    >
      <div className="grid gap-5 md:grid-cols-[1fr_1.15fr]">
        <div className="grid content-start gap-4">
          <div className="rounded-[22px] bg-ink p-5 text-bg shadow-sf-lg">
            <div className="flex items-center justify-between text-[13.5px] opacity-75">
              <span>{L("الإجمالي", "Total")}</span>
              <span className="num">{formatMoney(total, { lang })}</span>
            </div>
            {captured.length ? (
              <div className="mt-1 flex items-center justify-between text-[13.5px] opacity-75">
                <span>{L("اتدفع", "Paid")}</span>
                <span className="num">{formatMoney(total - due, { lang })}</span>
              </div>
            ) : null}
            <div className="mt-3 text-[13px] font-semibold opacity-80">{due ? L("الباقي", "Remaining") : L("اتدفع بالكامل", "Fully paid")}</div>
            <AnimatedMoney value={due} className="text-[40px] font-semibold leading-tight tracking-tight" />
          </div>

          {staffOff ? (
            <div className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13.5px] font-semibold ${staffOff.on ? "bg-ok-soft text-ok" : "bg-surface-2 text-muted"}`}>
              <span>{staffOff.on ? `خصم الموظف ${staffOff.pct}%${staffOff.meal ? " + وجبة الوردية" : ""} متطبق (− ${formatMoney(staffOff.amount, { lang })})` : `خصم الموظف ${staffOff.pct}% مش متطبق`} · {staffOff.name}</span>
              <Button size="sm" variant="secondary" disabled={busy} onClick={staffOff.onToggle}>{staffOff.on ? "شيل الخصم" : "طبّق الخصم"}</Button>
            </div>
          ) : null}

          {delivery ? <DeliveryShare d={delivery} cash={isCash} due={due} /> : null}

          {due > 0 && !shares ? <SplitTender due={due} busy={busy} onTender={onTender} channelId={channelId} account={staff ? { label: `على حساب ${staff.name}`, onAsk: staff.onAsk } : credit ? { label: `آجل على ${credit.name}`, onAsk: credit.onAsk } : null} /> : null}

          {shares ? (
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {shares.amounts.map((s, i) => {
                const paid = i < captured.filter((p) => p.splitLabel).length;
                return (
                  <li key={i} className={cn("rounded-2xl border px-3 py-2", paid ? "border-ok/40 bg-ok-soft" : i === shareIdx ? "border-primary bg-primary-soft" : "border-line bg-surface-2")}>
                    <div className="flex items-center justify-between text-[12px] font-semibold text-muted">
                      {shares.labels[i]}
                      {paid ? <CheckIcon className="size-4 text-ok" /> : null}
                    </div>
                    <div className="num text-[15px] font-semibold">{formatMoney(s, { lang })}</div>
                  </li>
                );
              })}
            </ol>
          ) : null}

          {payments.length ? (
            <ul className="grid gap-1.5" aria-label={L("المدفوعات", "Payments")}>
              <AnimatePresence initial={false}>
                {payments.map((p) => {
                  const Icon = ICON[p.method];
                  return (
                    <motion.li key={p.id} layout={!reduced} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.snappy} className={cn("flex items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2", p.status !== "captured" && "opacity-50 line-through")}>
                      <span className="grid size-9 place-items-center rounded-xl bg-surface-3">
                        <Icon className="size-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">
                          {METHOD_LABEL[p.method][lang]} {p.splitLabel ? <span className="num text-[12px] text-muted">· {p.splitLabel}</span> : null}
                        </span>
                        <span className="block text-[12.5px] text-muted">
                          {p.tip ? `${L("إكرامية", "tip")} ${formatMoney(p.tip, { lang })}` : p.change ? `${L("باقي", "change")} ${formatMoney(p.change, { lang })}` : p.reference ?? ""}
                        </span>
                      </span>
                      <span className="num font-semibold">{formatMoney(p.amount, { lang })}</span>
                      {p.status === "captured" ? (
                        <IconButton label={L("إلغاء الدفعة", "Void payment")} size="sm" onClick={() => onVoid(p)}>
                          <X />
                        </IconButton>
                      ) : null}
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          ) : null}
        </div>

        <div className="grid content-start gap-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="radiogroup" aria-label={L("طريقة الدفع", "Tender")}>
            {opts.map((o) => {
              const Icon = ICON[o.method];
              const on = o.key === opt?.key;
              return (
                <button key={o.key} type="button" role="radio" aria-checked={on} onClick={() => setSel(o.key)} className={cn("flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-2xl border-2 px-1 text-[12.5px] font-semibold transition-colors", on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink-2 hover:border-line-strong")}>
                  <Icon className="size-6" />
                  <span className="line-clamp-2 text-center">{o.label}</span>
                </button>
              );
            })}
          </div>

          {isCash && currencies.length ? (
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={L("العملة", "Currency")}>
              {[{ code: "", name: L("جنيه", "EGP") }, ...currencies].map((c) => (
                <button key={c.code || "base"} type="button" role="radio" aria-checked={cur === c.code} onClick={() => { setCur(c.code); setFxAmt(""); }} className={cn("h-10 rounded-full border px-3.5 text-[13.5px] font-semibold", cur === c.code ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:bg-surface-2")}>
                  {c.code || c.name}
                </button>
              ))}
            </div>
          ) : null}
          {isCash && !fx && rd.rounding ? (
            <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] font-semibold text-muted">
              {L("المطلوب بعد تقريب الكاش", "Due after cash rounding")} <span className="num text-ink">{formatMoney(rd.pay, { lang })}</span> ({rd.rounding > 0 ? "+" : "−"}{formatMoney(Math.abs(rd.rounding) as Units, { lang, bare: true })})
            </p>
          ) : null}
          <div className={cn("flex items-end justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3", (method === "employee" || method === "customer" || fx) && "hidden")}>
            <div>
              <div className="text-[12.5px] font-semibold text-muted">{isCash ? L("العميل دفع", "Tendered") : L("المبلغ", "Amount")}</div>
              <div className="num text-[30px] font-semibold leading-tight" dir="ltr">
                {formatMoney(amount, { lang, bare: true })}
              </div>
            </div>
            {isCash ? (
              <div className="text-end">
                <div className="text-[12.5px] font-semibold text-muted">{L("الباقي للعميل", "Change")}</div>
                <AnimatedMoney value={change} className={cn("text-[24px] font-semibold", change ? "text-ok" : "text-faint")} />
              </div>
            ) : amount > due ? (
              <Badge tone="danger">{L("أكتر من المطلوب", "More than due")}</Badge>
            ) : null}
          </div>

          {fx ? (
            <div className="grid gap-2 rounded-2xl border border-line bg-surface-2 p-4">
              <div className="flex items-center justify-between text-[13px] font-semibold text-muted">
                <span>{L("السعر", "Rate")}: 1 {fx.code} = <span className="num">{fx.rate}</span> {L("جنيه", "EGP")}</span>
                <button type="button" className="num underline" onClick={() => setFxAmt(String(fxNeeded(due, fx)))}>{L("المطلوب", "Needed")} {fxNeeded(due, fx).toFixed(2)} {fx.code}</button>
              </div>
              <label className="grid gap-1 text-[12.5px] font-semibold text-muted">
                {L(`العميل دفع (${fx.code})`, `Tendered (${fx.code})`)}
                <input inputMode="decimal" dir="ltr" value={fxAmt} onChange={(e) => setFxAmt(e.target.value.replace(/[^0-9.]/g, ""))} className="num h-12 rounded-xl border border-line bg-surface px-3.5 text-[22px] font-semibold text-ink outline-none focus:border-primary" />
              </label>
              {fxVal ? (
                <div className="flex items-center justify-between text-[13.5px] font-semibold">
                  <span>{L("بالجنيه", "In EGP")} <span className="num">{formatMoney(fxVal.egp, { lang })}</span></span>
                  <span className={fxVal.change ? "text-ok" : "text-faint"}>{L("الباقي بالجنيه", "Change in EGP")} <span className="num">{formatMoney(fxVal.change, { lang })}</span></span>
                </div>
              ) : null}
            </div>
          ) : isCash ? (
            <div className="flex flex-wrap gap-2">
              {quick.map((q, i) => (
                <button key={q} type="button" onClick={() => setAmount(q)} className={cn("num h-11 rounded-xl border px-3.5 text-[15px] font-semibold", amount === q ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface hover:bg-surface-2")}>
                  {i === 0 ? L("مظبوط", "Exact") : formatMoney(q, { lang, compact: true, bare: true })}
                </button>
              ))}
            </div>
          ) : method === "employee" || method === "customer" ? null : (
            <>
              {tipsEnabled && !isLink && method !== "gift_card" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-muted">{L("إكرامية", "Tip")}</span>
                  {[0, 500, 1000, 1500].map((bp) => {
                    const v = toPiastre(Math.round((apply * bp) / 10_000));
                    return (
                      <button key={bp} type="button" onClick={() => setTip(v)} className={cn("num h-10 rounded-full border px-3 text-[13.5px] font-semibold", tip === v ? "border-brass bg-brass-soft text-brass-text" : "border-line hover:bg-surface-2")}>
                        {bp ? `${bp / 100}%` : L("لا", "None")}
                      </button>
                    );
                  })}
                  {[major(20), major(50)].map((v) => (
                    <button key={v} type="button" onClick={() => setTip(v)} className={cn("num h-10 rounded-full border px-3 text-[13.5px] font-semibold", tip === v ? "border-brass bg-brass-soft text-brass-text" : "border-line hover:bg-surface-2")}>
                      +{formatMoney(v, { lang, compact: true, bare: true })}
                    </button>
                  ))}
                </div>
              ) : null}
              {isLink && check ? (
                <PayLinkPanel check={check} amount={apply} onPaid={() => onLinkPaid?.()} />
              ) : (
                <>
                {method === "gift_card" ? (
                  <p className={cn("rounded-xl px-3 py-2 text-[13px] font-semibold", gc ? (gcUsable ? "bg-ok-soft text-ok" : "bg-danger-soft text-danger") : "bg-surface-2 text-muted")}>
                    {gc ? (gcUsable ? `${L("رصيد الكارت", "Card balance")} ${formatMoney(gc.balance, { lang })}` : L("الكارت منتهي أو رصيده صفر", "Card expired or empty")) : L("اكتب أو امسح كود الكارت (GC-XXXX-XXXX-X)", "Type or scan the card code (GC-XXXX-XXXX-X)")}
                    {gc && gcUsable && amount > gcUsable ? <button type="button" className="ms-2 underline" onClick={() => setAmount(gcUsable)}>{L("خد الرصيد", "Use balance")}</button> : null}
                  </p>
                ) : null}
                <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={method === "gift_card" ? L("كود كارت الهدية", "Gift card code") : method === "card" ? L("رقم الموافقة / آخر ٤ أرقام (اختياري)", "Auth code / last 4 (optional)") : L("رقم المرجع (اختياري)", "Reference (optional)")} aria-label={L("رقم المرجع", "Reference")} className="h-11 rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-primary focus:shadow-[var(--sf-glow)]" />
                </>
              )}
            </>
          )}

          {method === "customer" && credit ? (
            <div className="grid gap-3">
              {/* جزء على الحساب والباقي بطريقة تانية */}
              <p className="rounded-xl bg-primary-soft px-3 py-2 text-[13.5px] font-semibold text-primary">المبلغ ده بيتسجل آجل على حساب {credit.name} في الحسابات بعد موافقة المدير، والباقي (لو فيه) تدفعه بطريقة تانية.</p>
              <MoneyKeypad value={amount} onChange={setAmount} />
              <Button size="xl" variant="brass" block icon={<UserRound />} disabled={!due || busy || apply <= 0 || amount > due} onClick={() => credit.onAsk(apply as Units)}>آجل {formatMoney(apply, { lang })} · اطلب موافقة المدير</Button>
            </div>
          ) : method === "employee" && staff ? (
            <div className="grid gap-3">
              <p className="rounded-xl bg-primary-soft px-3 py-2 text-[13.5px] font-semibold text-primary">المبلغ ده بيروح على حساب {staff.name} ويتخصم من مرتبه بعد موافقته، والباقي (لو فيه) تدفعه بطريقة تانية.</p>
              <MoneyKeypad value={amount} onChange={setAmount} />
              <Button size="xl" variant="brass" block icon={<UserRound />} disabled={!due || busy || apply <= 0 || amount > due} onClick={() => staff.onAsk(apply as Units)}>على حسابه {formatMoney(apply, { lang })} · اطلب موافقة {staff.name}</Button>
            </div>
          ) : (
          <>
          {fx ? null : <MoneyKeypad value={amount} onChange={setAmount} />}
          <Button size="xl" variant="brass" block disabled={!canTake || isLink} loading={busy} onClick={take} className={isLink ? "hidden" : undefined}>
            {due ? (
              driverNet != null ? (
                <>
                  {/* تحصيل يومي كاش: الصافي اللي بيتحصل من المندوب بعد خدمته؛ الفاتورة بتتسجل كاملة والخدمة بتتخصم من كاش الوردية */}
                  {L("خد من المندوب", "Take from the driver")} {formatMoney(driverNet, { lang })}
                </>
              ) : (
                <>
                  {L("خد", "Take")} {formatMoney(fx && fxVal ? fxVal.egp : rounded ? rd.pay : apply + (isCash ? 0 : tip), { lang })}{fx && fxVal ? ` (${Number(fxAmt).toFixed(2)} ${fx.code})` : ""}
                </>
              )
            ) : (
              L("اتدفع", "Paid")
            )}
          </Button>
          </>
          )}
          {!due && check && check.status !== "paid" ? (
            <Button size="lg" variant="primary" block onClick={onComplete} loading={busy}>
              {L("اقفل الشيك واطبع", "Close & print")}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * توزيع الدفع: the guest pays the bill with more than one method at once, e.g. 790 = 500 cash + 290 card.
 * Each part is taken as its own payment, so the receipt lists every method and its amount.
 */
const SPLIT_METHODS: PaymentMethod[] = ["cash", "card", "wallet", "instapay"];
function SplitTender({ due, busy, onTender, channelId, account = null }: { due: Units; busy: boolean; onTender: (t: TenderInput) => Promise<void>; channelId: string | null; /** على حساب الموظف / آجل الزبون: takes what the other methods leave */ account?: { label: string; onAsk: (amount: Units) => void } | null }) {
  const { L, lang } = useT();
  const opts = useTenderOpts(SPLIT_METHODS, channelId);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, string>>({});
  const amt = (x: Record<string, string>, k: string) => toPiastre(major(Number(x[k] || 0)));
  const parts = opts.map((o) => ({ o, amount: amt(v, o.key) })).filter((p) => p.amount > 0);
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  const onAccount = account ? Math.max(0, due - sum) : 0;
  const left = due - sum - onAccount;
  const exact = Math.abs(left) < major(0.01);
  const fill = (k: string) => setV((x) => ({ ...x, [k]: String(Math.max(0, due - opts.filter((o) => o.key !== k).reduce((a, o) => a + amt(x, o.key), 0)) / major(1)) }));
  const go = async () => {
    // a fraction of a piastre left over goes on the last part
    if (parts.length && !onAccount) parts[parts.length - 1].amount += left;
    for (const p of parts) await onTender({ method: p.o.method, amount: p.amount, tip: 0, tendered: p.o.method === "cash" ? p.amount : null, reference: null, splitLabel: null, payMethodId: p.o.payMethodId });
    setV({});
    setOpen(false);
    // the rest on the account, after its approval
    if (account && onAccount > 0) account.onAsk(onAccount as Units);
  };
  if (!open)
    return (
      <Button variant="soft" block onClick={() => setOpen(true)}>
        {L("توزيع الدفع (كاش + فيزا + محفظة…)", "Split the payment across methods")}
      </Button>
    );
  return (
    <div className="grid gap-2 rounded-2xl border border-primary/40 bg-surface p-3">
      <p className="text-[13.5px] font-semibold">{L("توزيع الدفع", "Split payment")}</p>
      {opts.map((o) => {
        const Icon = ICON[o.method];
        return (
          <div key={o.key} className="flex items-center gap-2">
            <Icon className="size-5 shrink-0 text-muted" />
            <span className="w-24 shrink-0 truncate text-[14px] font-semibold">{o.label}</span>
            <input value={v[o.key] ?? ""} onChange={(e) => setV((x) => ({ ...x, [o.key]: e.target.value.replace(/[^\d.]/g, "") }))} inputMode="decimal" dir="ltr" aria-label={o.label} placeholder="0" className="num h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 outline-none focus:border-primary" />
            <button type="button" onClick={() => fill(o.key)} className="h-10 shrink-0 rounded-xl border border-line px-2.5 text-[12.5px] font-semibold text-muted hover:bg-surface-2">{L("الباقي", "Rest")}</button>
          </div>
        );
      })}
      {account ? (
        <div className="flex items-center gap-2 rounded-xl bg-primary-soft px-2 py-2">
          <UserRound className="size-5 shrink-0 text-primary" />
          <span className="flex-1 truncate text-[14px] font-semibold text-primary">{account.label} (الباقي)</span>
          <span className="num text-[15px] font-bold text-primary">{formatMoney(onAccount, { lang })}</span>
        </div>
      ) : null}
      <p className={cn("text-[13px] font-semibold", exact ? "text-ok" : left < 0 ? "text-danger" : "text-muted")}>
        {exact ? L("المبلغ متوزع بالظبط", "Fully split") : left > 0 ? `${L("فاضل", "Left")} ${formatMoney(left, { lang })}` : `${L("زيادة", "Over by")} ${formatMoney(-left, { lang })}`}
      </p>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>{L("إلغاء", "Cancel")}</Button>
        <Button variant="brass" className="flex-1" disabled={busy || !exact || (parts.length < 1 && !onAccount)} loading={busy} onClick={() => void go()}>
          {L("خد الدفع الموزع", "Take split payment")} {formatMoney(sum, { lang })}{onAccount ? ` + ${formatMoney(onAccount, { lang })} على الحساب` : ""}
        </Button>
      </div>
    </div>
  );
}

/** رسوم التوصيل لصالح مين، والمندوب بيحاسب على كام حسب طريقة التحصيل */
function DeliveryShare({ d, cash, due }: { d: PayDelivery; cash: boolean; due: Units }) {
  const { L, lang } = useT();
  const f = (u: number) => formatMoney(u as Units, { lang });
  const driver = d.to === "driver" || d.to === "employees";
  const who = driver ? `${L("المندوب", "the driver")}${d.who ? ` ${d.who}` : ""}` : d.to === "company" ? d.who : L("المطعم", "the restaurant");
  const note = (t: string) => <p className="mt-1 rounded-xl bg-surface px-3 py-2 font-semibold text-ink">{t}</p>;
  if (d.mode === "outside")
    return (
      <div className="grid gap-1.5 rounded-2xl border border-brass/50 bg-brass-soft px-4 py-3 text-[13.5px]">
        <div className="font-semibold">{L("رسوم التوصيل", "Delivery fee")} · {d.provider}</div>
        {note(L(`الرسوم خارج الفاتورة: مش متسجلة ولا مطبوعة. المندوب بيحاسب على الفاتورة بس ${f(due)}`, `Fee outside the bill: the driver settles ${f(due)}`))}
      </div>
    );
  return (
    <div className="grid gap-1.5 rounded-2xl border border-brass/50 bg-brass-soft px-4 py-3 text-[13.5px]">
      <div className="flex items-center justify-between font-semibold">
        <span>{L("رسوم التوصيل", "Delivery fee")} · {d.provider}</span>
        <span className="num">{f(d.fee)}</span>
      </div>
      {d.party ? (
        <>
          <div className="flex items-center justify-between text-ink-2">
            <span>{L(`لصالح ${who} (${d.pct}%)`, `To ${who} (${d.pct}%)`)}</span>
            <span className="num">{f(d.party)}</span>
          </div>
          {d.fee - d.party ? (
            <div className="flex items-center justify-between text-ink-2">
              <span>{L("للمطعم", "Restaurant")}</span>
              <span className="num">{f(d.fee - d.party)}</span>
            </div>
          ) : null}
          {d.mode === "monthly"
            ? note(L(`رسوم شهرية: المندوب بيحاسب على الفاتورة كاملة ${f(due)} من غير ما ياخد رسوم. نصيب ${who} بيتجمع في «رسوم التوصيل الشهرية» في المبيعات ويتصرف آخر الشهر`, `Monthly: the driver settles the whole bill ${f(due)}`))
            : cash
              ? note(L(`تحصيل يومي: المندوب بيحاسب بالصافي ${f(Math.max(0, due - d.party))} وبياخد رسوم الخدمة ${f(d.party)}`, `Daily: the driver settles ${f(Math.max(0, due - d.party))} and keeps ${f(d.party)}`))
              : note(L(`تحصيل يومي والدفع مش كاش: الزبون دفع الفاتورة كلها، فالمندوب بياخد رسوم الخدمة ${f(d.party)} من الدرج دلوقتي، وبتتخصم من الكاش المتوقع في الوردية`, `Daily, not cash: give the driver ${f(d.party)} from the drawer now`))}
        </>
      ) : (
        <p className="text-ink-2">{L("الرسوم كلها للمطعم", "The whole fee is the restaurant's")}</p>
      )}
    </div>
  );
}
