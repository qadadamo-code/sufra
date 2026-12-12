/**
 * الولاء على الكاشير: دوّر على العضو بالموبايل أو كارت الولاء أو QR، شوف نقطه ومستواه ومكافآته،
 * استبدل نقط أو مكافأة كخصم على الفاتورة، أو سجّل عضو جديد في ثانية. النقط نفسها بتتسجل لما الفاتورة تتدفع (posCommit).
 */
import { useEffect, useMemo, useState } from "react";
import { Award, Gift, QrCode, Search, UserPlus, X } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, type Units } from "@/lib/money";
import { Badge, Button, Dialog, Input, Switch } from "@/ui";
import { posEnroll, posLookup, posQuote, type PosMember } from "@/modules/loyalty/posBridge";
import { rewardValue, type EarnLine, type OrderChannel } from "@/modules/loyalty/points";
import { growthStore, useGrowth } from "@/modules/loyalty/store";
import type { LoyaltyAttach } from "../loyaltyTill";

const REWARD_WHY: Record<string, [string, string]> = {
  insufficient: ["النقط مش كفاية", "Not enough points"],
  reward_tier: ["لمستوى أعلى", "Higher tier only"],
  reward_stock: ["خلصت", "Out of stock"],
  reward_limit: ["استخدم الحد بتاعه", "Limit reached"],
  reward_inactive: ["موقوفة", "Paused"],
};
const REASONS: Record<string, [string, string]> = {
  not_found: ["مفيش عضو بالرقم ده", "No member with this number"],
  bad_phone: ["رقم الموبايل مش صحيح", "Invalid phone number"],
  qr_expired: ["الكود انتهى — اطلب من العميل يفتحه تاني", "QR expired — ask the guest to refresh it"],
  qr_invalid: ["الكود مش صحيح", "Invalid QR"],
  card_blocked: ["الكارت ده موقوف", "This card is blocked"],
};

export function LoyaltyDialog({ open, onClose, checkId, lines, due, channel, branchId, attached, onAttach, onDetach }: {
  open: boolean;
  onClose: () => void;
  checkId: string;
  lines: (EarnLine & { categoryId: string | null })[];
  /** bill total before any loyalty discount */
  due: Units;
  channel: OrderChannel;
  branchId: string | null;
  attached: LoyaltyAttach | null;
  onAttach: (a: LoyaltyAttach) => void;
  onDetach: () => void;
}) {
  const { L, lang } = useT();
  const state = useGrowth();
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [member, setMember] = useState<PosMember | null>(null);
  const [enroll, setEnroll] = useState(false);
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(true);
  const [otp, setOtp] = useState(false);
  const at = new Date().toISOString();

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setEnroll(false);
    setOtp(attached?.otpVerified ?? false);
    if (attached) {
      const m = state.members.find((x) => x.id === attached.customerId);
      const r = m ? posLookup(state, m.phone, new Date()) : null;
      setMember(r && r.ok ? r.member : null);
    } else {
      setMember(null);
      setQ("");
    }
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const quote = useMemo(() => {
    if (!member) return null;
    try {
      return posQuote(state, { customerId: member.member.id, checkId, lines, due, channel, at, branchId });
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member, state, checkId, due, channel, branchId, lines.length]);

  const find = () => {
    const r = posLookup(state, q.trim(), new Date());
    if (r.ok) {
      setMember(r.member);
      setErr(null);
      if (r.member.blocked) setErr(L("العضو ده موقوف — مش هيكسب أو يستبدل", "Member is blocked"));
    } else {
      setMember(null);
      setErr(L(...REASONS[r.reason]));
      if (r.reason === "not_found" && /\d{8,}/.test(q.replace(/\D/g, ""))) setEnroll(true);
    }
  };

  const doEnroll = () => {
    try {
      let created: string | null = null;
      growthStore.update((s) => {
        const r = posEnroll(s, { phone: q.trim(), name: name.trim() || L("عميل", "Guest"), at, consentWhatsapp: consent });
        created = r.member.id;
        return r.state;
      }, { actor: "pos", action: "member.enroll", detail: q.trim() });
      const m = growthStore.get().members.find((x) => x.id === created);
      const r = m ? posLookup(growthStore.get(), m.phone, new Date()) : null;
      if (r && r.ok) setMember(r.member);
      setEnroll(false);
      setErr(null);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e) === "bad_phone" ? L(...REASONS.bad_phone) : String((e as Error)?.message ?? e));
    }
  };

  const base = (m: PosMember): LoyaltyAttach => ({ checkId, customerId: m.member.id, name: m.member.name, burnPoints: 0, burnValue: 0 as Units, rewardId: null, rewardName: null, otpVerified: otp, at });
  // the engine's next-best-offer is a reward id: show its name
  const sRaw = member?.suggestion ?? null;
  const sRew = sRaw ? state.rewards.find((r) => r.id === sRaw) : null;
  const suggestion = sRew ? sRew.name[lang] || sRew.name.ar : sRaw;
  const needsOtp = (pts: number) => !!quote && pts > quote.otpRequiredAbove;
  const money = (u: number) => formatMoney(u as Units, { lang });

  return (
    <Dialog open={open} onClose={onClose} size="md" title={L("الولاء والنقاط", "Loyalty & points")} description={L("دوّر بالموبايل أو رقم الكارت أو امسح QR العميل.", "Search by phone, card number or scan the guest QR.")}>
      <div className="grid gap-3">
        {!member ? (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} inputMode="tel" aria-label={L("موبايل أو كارت أو QR", "Phone, card or QR")} placeholder={L("01xxxxxxxxx أو رقم الكارت", "01xxxxxxxxx or card number")} icon={<QrCode className="size-4" />} wrapClassName="flex-1" />
            <Button type="submit" variant="brass"><Search className="size-4" />{L("دوّر", "Find")}</Button>
          </form>
        ) : null}
        {err ? <p role="alert" className="text-[13px] font-medium text-danger">{err}</p> : null}
        {enroll && !member ? (
          <div className="grid gap-2 rounded-2xl border border-line p-3">
            <p className="text-[13.5px] font-semibold">{L("تسجيل عضو جديد بالرقم ده", "Enroll this number")}</p>
            <Input label={L("الاسم", "Name")} value={name} onChange={(e) => setName(e.target.value)} />
            <Switch label={L("موافق على رسايل واتساب", "Agrees to WhatsApp messages")} checked={consent} onChange={setConsent} />
            <Button variant="brass" onClick={doEnroll}><UserPlus className="size-4" />{L("سجّل واربط بالشيك", "Enroll & attach")}</Button>
          </div>
        ) : null}

        {member ? (
          <div className="grid gap-3">
            <div className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-surface-2 p-3">
              <div className="grid gap-0.5">
                <span className="text-[15px] font-bold">{member.member.name}</span>
                <span className="text-[12.5px] text-muted" dir="ltr">{member.maskedPhone}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Badge size="sm" tone="brass" icon={<Award className="size-3.5" />}>{member.tier.name[lang] || member.tier.name.ar}</Badge>
                  {member.progress.next ? <span className="text-[12px] text-muted">{L(`فاضل ${member.progress.missing} للمستوى الجاي`, `${member.progress.missing} to next tier`)}</span> : null}
                </span>
              </div>
              <div className="text-end">
                <div className="text-[22px] font-bold tabular-nums">{member.restaurant.available}</div>
                <div className="text-[12px] text-muted">{L("نقطة متاحة", "points available")}{member.restaurant.pending ? L(` · ${member.restaurant.pending} معلّقة`, ` · ${member.restaurant.pending} pending`) : ""}</div>
                {member.network ? <div className="text-[12px] text-muted">{L(`شبكة سفرة: ${member.network.available}`, `Sufra network: ${member.network.available}`)}</div> : null}
              </div>
            </div>
            {suggestion ? <p className="rounded-xl bg-brass-soft px-3 py-2 text-[13px] text-brass-text">{L(`اقتراح: ${suggestion}`, `Suggest: ${suggestion}`)}</p> : null}
            {quote ? (
              <>
                <p className="text-[13px] text-muted">{L(`الفاتورة دي هتكسبه ${quote.earn.restaurant} نقطة`, `This bill earns ${quote.earn.restaurant} points`)}{quote.earn.network ? L(` + ${quote.earn.network} شبكة`, ` + ${quote.earn.network} network`) : ""}.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button variant="ghost" onClick={() => onAttach(base(member))} disabled={member.blocked}>{L("اربط من غير استبدال", "Attach, earn only")}</Button>
                  {quote.burn.maxPoints > 0 ? <Button variant="brass" disabled={member.blocked || (needsOtp(quote.burn.maxPoints) && !otp)}
                    onClick={() => onAttach({ ...base(member), burnPoints: quote.burn.maxPoints, burnValue: quote.burn.maxValue })}>
                    {L(`استبدل ${quote.burn.maxPoints} نقطة = ${money(quote.burn.maxValue)}`, `Redeem ${quote.burn.maxPoints} pts = ${money(quote.burn.maxValue)}`)}
                  </Button> : <p className="self-center text-[12.5px] text-muted">{L("مفيش نقط كفاية للاستبدال لسه", "Not enough points to redeem yet")}</p>}
                </div>
                {quote.rewards.length ? (
                  <div className="grid gap-1.5">
                    <span className="text-[13px] font-semibold">{L("المكافآت", "Rewards")}</span>
                    {quote.rewards.map((r) => {
                      const def = state.rewards.find((x) => x.id === r.id);
                      const v = def && def.kind !== "free_item" ? rewardValue(def, due) : null;
                      return (
                        <button key={r.id} type="button" disabled={!r.ok || !def || def.kind === "free_item" || (needsOtp(r.cost) && !otp)}
                          onClick={() => def && onAttach({ ...base(member), burnPoints: 0, burnValue: rewardValue(def, due), rewardId: r.id, rewardName: r.name[lang] || r.name.ar })}
                          className={cn("flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 text-start text-[13.5px]", r.ok ? "border-line hover:bg-surface-2" : "border-line/60 text-faint")}>
                          <span className="flex items-center gap-2"><Gift className="size-4" />{r.name[lang] || r.name.ar}</span>
                          <span className="text-[12.5px] text-muted">{r.cost} {L("نقطة", "pts")}{v ? ` · ${money(v)}` : ""}{def?.kind === "free_item" ? L(" · أضف الصنف وخصمه من المنيو", " · add the item from the menu") : ""}{r.reason ? ` · ${REWARD_WHY[r.reason] ? L(...REWARD_WHY[r.reason]) : r.reason}` : ""}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {quote.burn.maxPoints > quote.otpRequiredAbove ? <Switch label={L(`العميل أكد بكود OTP (فوق ${quote.otpRequiredAbove} نقطة)`, `Guest confirmed with OTP (above ${quote.otpRequiredAbove} pts)`)} checked={otp} onChange={setOtp} /> : null}
              </>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => { setMember(null); setQ(""); }}><Search className="size-4" />{L("عضو تاني", "Another member")}</Button>
              {attached ? <Button variant="ghost" onClick={onDetach}><X className="size-4" />{L("فك الربط وإلغاء الاستبدال", "Detach & cancel redemption")}</Button> : null}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
