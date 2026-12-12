import { useMemo, useState } from "react";
import { Building2, Download, Gift, Landmark, MessageCircle, Send } from "lucide-react";
import { useSession } from "@/auth/session";
import type { GiftSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney, major } from "@/lib/money";
import { Badge, Button, Input, Segmented, Switch, Textarea, useToast } from "@/ui";
import { BarList, MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { corporateCsv, corporateQuote, eGiftText, GiftError, issueCard, issueCorporate, liabilityReport, scheduleEGift } from "../gifts";
import { missingSetup } from "../settings";
import { Kv, ReadOnlyNote, SetupChip } from "../bits";

const CONFIGURED: ReadonlySet<string> = new Set();

const ERR: Record<string, { ar: string; en: string }> = {
  amount_range: { ar: "المبلغ برّه الحدود", en: "Amount out of range" },
  velocity: { ar: "اتعدّى الحد اليومي للمشتري", en: "Daily purchase limit reached" },
  bad_phone: { ar: "رقم الموبايل مش صحيح", en: "Invalid mobile number" },
  schedule_range: { ar: "الميعاد بعيد قوي", en: "Schedule too far ahead" },
  bulk_range: { ar: "الكمية برّه الحدود", en: "Quantity out of range" },
};

export default function GiftsPage() {
  const { L, lang, loc } = useT();
  const { can, restaurant } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const editable = can("marketing.manage");
  const g = state.settings.gifts;
  const money = (u: number) => formatMoney(u, { lang, whole: true });
  const set = (x: Partial<GiftSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, gifts: { ...s.settings.gifts, ...x } } }), { actor: "manager", action: "gifts.settings", detail: Object.keys(x).join(",") });
  const nowIso = useMemo(() => new Date().toISOString(), [state]);
  const report = useMemo(() => liabilityReport(state.giftCards, state.giftLedger, nowIso, g), [state.giftCards, state.giftLedger, nowIso, g]);
  const wa = missingSetup("whatsapp", CONFIGURED);
  const fail = (e: unknown) => toast({ title: e instanceof GiftError ? L(ERR[e.code]?.ar ?? e.code, ERR[e.code]?.en ?? e.code) : String(e), tone: "error" });
  const restName = restaurant ? loc(restaurant.name) : L("سُفرة", "Sufra");

  // e-gift
  const [amount, setAmount] = useState(g.denominations[1] ?? major(250));
  const [fromName, setFromName] = useState("");
  const [toName, setToName] = useState("");
  const [toPhone, setToPhone] = useState("");
  const [msg, setMsg] = useState("");
  const [when, setWhen] = useState("");
  const [lastLink, setLastLink] = useState<string | null>(null);
  const sendEGift = () => {
    try {
      const at = new Date().toISOString();
      const { card, ledger } = issueCard({ restaurantId: state.restaurantId, amount, at, source: "egift", purchaserPhone: null }, g);
      const text = eGiftText(lang, { fromName: fromName || L("صاحبك", "A friend"), toName: toName || L("حبيبنا", "friend"), restaurant: restName, amountLabel: money(amount), code: card.code, message: msg, link: `https://sufra.app/g/${card.code}` });
      const eg = scheduleEGift({ id: `eg-${card.code}`, code: card.code, from: { name: fromName, phone: "" }, to: { name: toName, phone: toPhone }, message: msg, deliverAt: when ? new Date(when).toISOString() : null, now: at, text }, g);
      growthStore.update((s) => ({ ...s, giftCards: [...s.giftCards, card], giftLedger: [...s.giftLedger, ledger], eGifts: [...s.eGifts, eg] }), { actor: "manager", action: "gift.egift", detail: card.code });
      setLastLink(eg.link);
      toast({ title: eg.status === "scheduled" ? L("الهدية اتجدولت", "Gift scheduled") : L("الهدية جاهزة — افتح واتساب", "Gift ready — open WhatsApp"), tone: "success" });
    } catch (e) {
      fail(e);
    }
  };

  // corporate
  const [company, setCompany] = useState("");
  const [taxId, setTaxId] = useState("");
  const [qty, setQty] = useState(60);
  const [face, setFace] = useState(g.denominations[0] ?? major(100));
  const quote = useMemo(() => {
    try {
      return corporateQuote(qty, face, g);
    } catch {
      return null;
    }
  }, [qty, face, g]);
  const issueBulk = () => {
    try {
      const at = new Date().toISOString();
      const r = issueCorporate({ id: `co-${Date.now().toString(36)}`, restaurantId: state.restaurantId, company: company || L("شركة", "Company"), taxId, qty, faceValue: face, invoiceNo: null, at }, g);
      growthStore.update((s) => ({ ...s, corporate: [...s.corporate, r.order], giftCards: [...s.giftCards, ...r.cards], giftLedger: [...s.giftLedger, ...r.ledger] }), { actor: "manager", action: "gift.corporate", detail: `${r.order.id} x${qty}` });
      const blob = new Blob([corporateCsv(r.cards)], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${r.order.id}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast({ title: L(`اتعمل ${qty} كود`, `${qty} codes issued`), tone: "success" });
    } catch (e) {
      fail(e);
    }
  };

  const recent = [...state.giftLedger].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <Section title={L("التزامات كروت الهدايا", "Gift-card liability")} subtitle={L("حساب 2204 — أمانات وكروت هدايا", "Account 2204 — deposits & gift cards")} icon={<Landmark />}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <Kv k={L("رصيد مستحق للضيوف", "Outstanding")} v={money(report.outstanding)} />
            <Kv k={L("كروت مفتوحة", "Open cards")} v={report.cards} />
            <Kv k={L("بيخلص خلال ٣٠ يوم", "Expiring in 30 days")} v={money(report.expiring30)} />
            <Kv k={L("نسبة الكسر التاريخية", "Historic breakage")} v={`${(report.breakageRate * 100).toFixed(1)}%`} />
            <Kv k={L("كسر متوقع", "Breakage estimate")} v={money(report.breakageEstimate)} />
            <Kv k={L("مباع / مستخدم", "Sold / redeemed")} v={`${money(report.sold)} / ${money(report.redeemed)}`} />
          </div>
          <div className="grid gap-4">
            <BarList rows={report.aging.map((a) => ({ key: a.bucket, label: L(`${a.bucket} يوم`, `${a.bucket} days`), value: a.amount / 100_000, tone: a.bucket === "365+" ? "warn" : "primary" }))} />
            <table className="w-full text-[12.5px]">
              <thead><tr className="text-muted"><th className="text-start font-medium">{L("حساب", "Account")}</th><th className="text-end font-medium">{L("مدين", "Debit")}</th><th className="text-end font-medium">{L("دائن", "Credit")}</th></tr></thead>
              <tbody>
                {report.journal.map((j) => (
                  <tr key={j.account} className="border-t border-line"><td className="py-1"><span className="num font-mono">{j.account}</span> {j.name}</td><td className="num text-end">{money(j.debit)}</td><td className="num text-end">{money(j.credit)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("هدية إلكترونية على واتساب", "E-gift on WhatsApp")} icon={<MessageCircle />} action={<SetupChip env={wa} />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <Segmented<string> label={L("القيمة", "Amount")} value={String(amount)} onChange={(v) => setAmount(Number(v))} options={g.denominations.map((d) => ({ value: String(d), label: money(d) }))} />
            <div className="grid grid-cols-2 gap-3">
              <Input label={L("من", "From")} value={fromName} onChange={(e) => setFromName(e.target.value)} />
              <Input label={L("إلى", "To")} value={toName} onChange={(e) => setToName(e.target.value)} />
              <Input label={L("موبايل المستلم", "Recipient mobile")} value={toPhone} onChange={(e) => setToPhone(e.target.value)} dir="ltr" placeholder="01xxxxxxxxx" />
              <Input label={L("ميعاد التسليم (اختياري)", "Deliver at (optional)")} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </div>
            <Textarea label={L("رسالة", "Message")} value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={280} />
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={<Send className="size-4" />} onClick={sendEGift}>{L("ابعت الهدية", "Send gift")}</Button>
              {lastLink ? <a className="text-[13px] font-semibold text-primary underline" href={lastLink} target="_blank" rel="noreferrer">{L("افتح واتساب", "Open WhatsApp")}</a> : null}
            </div>
            {wa ? <p className="text-[12.5px] text-muted">{L("لحد ما يتضاف مفتاح واتساب، الهدية بتتبعت بلينك wa.me من موبايلك.", "Until the WhatsApp key is added, gifts go out as a wa.me link from your phone.")}</p> : null}
          </fieldset>
        </Section>

        <Section title={L("كروت للشركات بالجملة", "Corporate bulk codes")} icon={<Building2 />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Input label={L("اسم الشركة", "Company")} value={company} onChange={(e) => setCompany(e.target.value)} />
              <Input label={L("الرقم الضريبي", "Tax ID")} value={taxId} onChange={(e) => setTaxId(e.target.value)} dir="ltr" />
              <NumberInput label={L("العدد", "Quantity")} value={qty} onChange={(n) => setQty(Math.round(n))} min={1} />
              <MoneyInput label={L("قيمة الكارت", "Face value")} value={face} onChange={setFace} />
            </div>
            {quote ? (
              <div className="rounded-2xl bg-surface-2 p-3">
                <Kv k={L("الإجمالي", "Gross")} v={money(quote.gross)} />
                <Kv k={L(`خصم ${quote.discountBp / 100}%`, `Discount ${quote.discountBp / 100}%`)} v={`− ${money(quote.discount)}`} />
                <Kv k={L("السعر", "Price")} v={money(quote.price)} />
              </div>
            ) : <Badge tone="warn">{L("الكمية أو القيمة برّه الحدود", "Quantity or value out of range")}</Badge>}
            <Button icon={<Download className="size-4" />} onClick={issueBulk} disabled={!quote}>{L("اعمل الأكواد ونزّل CSV", "Issue codes & download CSV")}</Button>
            <p className="text-[12.5px] text-muted">{L(`${state.corporate.length} طلب شركات`, `${state.corporate.length} corporate orders`)}</p>
          </fieldset>
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("إعدادات الهدايا", "Gift settings")} icon={<Gift />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <MoneyInput label={L("أقل مبلغ حر", "Custom min")} value={g.customMin} onChange={(u) => set({ customMin: u })} />
              <MoneyInput label={L("أعلى مبلغ حر", "Custom max")} value={g.customMax} onChange={(u) => set({ customMax: u })} />
              <NumberInput label={L("صلاحية", "Validity")} suffix={L("شهر", "months")} value={g.expiryMonths} onChange={(n) => set({ expiryMonths: Math.max(0, Math.round(n)) })} hint={L("القانون: ٣ سنين على الأقل مستحسن", "≥ 36 months recommended")} />
              <MoneyInput label={L("PIN فوق", "PIN above")} value={g.pinAbove} onChange={(u) => set({ pinAbove: u })} />
              <MoneyInput label={L("هدية المرشَّح", "Referee gift")} value={g.referralRefereeGift} onChange={(u) => set({ referralRefereeGift: u })} />
              <NumberInput label={L("أقصى شراء/يوم", "Max buys/day")} value={g.maxPerPurchaserPerDay} onChange={(n) => set({ maxPerPurchaserPerDay: Math.max(1, Math.round(n)) })} />
            </div>
            <Segmented<GiftSettings["breakage"]> label={L("الاعتراف بالكسر", "Breakage recognition")} value={g.breakage} onChange={(v) => set({ breakage: v })} options={[{ value: "on_expiry", label: L("عند الانتهاء", "On expiry") }, { value: "proportional", label: L("نسبي", "Proportional") }]} />
            <Switch checked={g.allowPartial} onChange={(v) => set({ allowPartial: v })} label={L("استخدام جزئي", "Partial redemption")} />
            <Switch checked={g.allowTopUp} onChange={(v) => set({ allowTopUp: v })} label={L("شحن رصيد", "Top-up")} />
            <Switch checked={g.networkRedeemable} onChange={(v) => set({ networkRedeemable: v })} label={L("تتصرف في مطاعم الشبكة", "Redeemable across the network")} />
          </fieldset>
        </Section>
        <Section title={L("دفتر الحركات", "Redemption ledger")} icon={<Landmark />}>
          <ul className="grid gap-1 text-[13px]">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 border-b border-line py-1.5 last:border-0">
                <span className="num font-mono" dir="ltr">{r.code}</span>
                <Badge size="sm" tone={r.kind === "redeem" ? "info" : r.kind === "expire" || r.kind === "void" ? "warn" : "ok"}>{r.kind}</Badge>
                <span className="num">{money(r.amount)}</span>
                <span className="num text-muted">{r.at.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
