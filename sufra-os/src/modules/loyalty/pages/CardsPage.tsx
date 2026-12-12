import { useEffect, useMemo, useState } from "react";
import { Ban, CreditCard, Search, Stamp, Wallet } from "lucide-react";
import { useSession } from "@/auth/session";
import type { CardSettings, StampCardDef } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Input, Segmented, Switch, useToast } from "@/ui";
import { NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { blockCard, formatCardNumber, qrPayload, replaceCard } from "../cards";
import { DEV_QR_SECRET, posLookup, type LookupResult } from "../posBridge";
import { missingSetup } from "../settings";
import { Kv, Qr, ReadOnlyNote, SetupChip, TierChip } from "../bits";

/** Keys the server reports as configured. The browser never holds secrets; in the demo nothing is configured. */
const CONFIGURED: ReadonlySet<string> = new Set();

const REASON: Record<string, { ar: string; en: string }> = {
  not_found: { ar: "مفيش عضو بالرقم ده", en: "No member found" },
  bad_phone: { ar: "رقم موبايل مش صحيح", en: "Invalid mobile number" },
  qr_expired: { ar: "الكود انتهى — اطلب من الضيف يفتح الكارت تاني", en: "QR expired — ask the guest to refresh" },
  qr_invalid: { ar: "كود مش سليم", en: "Invalid code" },
  card_blocked: { ar: "الكارت موقوف", en: "Card blocked" },
};

export default function CardsPage() {
  const { L, loc } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const editable = can("marketing.manage");
  const c = state.settings.cards;
  const set = (x: Partial<CardSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, cards: { ...s.settings.cards, ...x } } }), { actor: "manager", action: "cards.settings", detail: Object.keys(x).join(",") });
  const setStamp = (id: string, x: Partial<StampCardDef>) => set({ stampCards: c.stampCards.map((s) => (s.id === id ? { ...s, ...x } : s)) });

  // rotating QR preview for the first active card
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const [cardIdx, setCardIdx] = useState(0);
  const activeCards = state.cards.filter((x) => x.status === "active");
  const card = activeCards[cardIdx % Math.max(1, activeCards.length)];
  const holder = card ? state.members.find((m) => m.id === card.customerId) : undefined;
  const qr = card ? qrPayload(card.number, now, DEV_QR_SECRET, c.qrRotationSeconds) : "";
  const secondsLeft = c.qrRotationSeconds > 0 ? c.qrRotationSeconds - (Math.floor(now.getTime() / 1000) % c.qrRotationSeconds) : null;

  // POS lookup
  const [q, setQ] = useState("");
  const [res, setRes] = useState<LookupResult | null>(null);
  const lookup = (query: string) => setRes(posLookup(state, query, new Date()));

  const apple = missingSetup("appleWallet", CONFIGURED);
  const google = missingSetup("googleWallet", CONFIGURED);
  const qrKey = missingSetup("qr", CONFIGURED);

  const counts = useMemo(() => ({
    active: state.cards.filter((x) => x.status === "active").length,
    blocked: state.cards.filter((x) => x.status === "blocked").length,
    apple: state.cards.filter((x) => x.walletApple === "installed").length,
    google: state.cards.filter((x) => x.walletGoogle === "installed").length,
  }), [state.cards]);

  const block = (id: string) => {
    growthStore.update((s) => ({ ...s, cards: s.cards.map((x) => (x.id === id ? blockCard(x) : x)) }), { actor: "manager", action: "card.block", detail: id });
    toast({ title: L("الكارت اتوقف", "Card blocked"), tone: "success" });
  };
  const replace = (id: string) => {
    growthStore.update((s) => {
      const old = s.cards.find((x) => x.id === id);
      if (!old) return s;
      const r = replaceCard(old, `card-${Date.now().toString(36)}`, new Date().toISOString(), s.settings.cards.numberPrefix);
      return { ...s, cards: [...s.cards.map((x) => (x.id === id ? r.old : x)), r.fresh] };
    }, { actor: "manager", action: "card.replace", detail: id });
    toast({ title: L("اتعمل كارت جديد والقديم اتلغى", "New card issued, old one retired"), tone: "success" });
  };

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Section title={L("كارت الولاء", "Loyalty card")} icon={<CreditCard />} action={<SetupChip env={qrKey} />}>
          {card && holder ? (
            <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
              <div className="grid justify-items-center gap-2">
                <Qr text={qr} label={L("كود الكارت المتغير", "Rotating card QR")} />
                {secondsLeft !== null ? <span className="num text-[12px] text-muted">{L(`يتغير بعد ${secondsLeft} ث`, `refreshes in ${secondsLeft}s`)}</span> : null}
              </div>
              <div className="rounded-[20px] p-4 text-white" style={{ background: c.cardColor }}>
                <p className="text-[12px] opacity-80">{L("كارت سُفرة", "Sufra card")}</p>
                <p className="mt-1 text-[18px] font-bold">{holder.name}</p>
                <p className="num mt-3 font-mono text-[15px] tracking-wider" dir="ltr">{formatCardNumber(card.number)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="soft" onClick={() => setCardIdx((i) => i + 1)}>{L("الكارت اللي بعده", "Next card")}</Button>
                  <Button size="sm" variant="soft" onClick={() => { setQ(qr); lookup(qr); }}>{L("جرّب المسح", "Try scan")}</Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-muted">{L("مفيش كروت لسه", "No cards yet")}</p>
          )}
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-line p-3"><span className="flex items-center gap-2 font-semibold"><Wallet className="size-4" />Apple Wallet</span><SetupChip env={apple} /></div>
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-line p-3"><span className="flex items-center gap-2 font-semibold"><Wallet className="size-4" />Google Wallet</span><SetupChip env={google} /></div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-6">
            <Kv k={L("كروت شغالة", "Active cards")} v={counts.active} />
            <Kv k={L("موقوفة", "Blocked")} v={counts.blocked} />
            <Kv k={L("في Apple Wallet", "In Apple Wallet")} v={counts.apple} />
            <Kv k={L("في Google Wallet", "In Google Wallet")} v={counts.google} />
          </div>
        </Section>

        <Section title={L("بحث الكاشير (POS)", "POS lookup")} subtitle={L("بالموبايل أو رقم الكارت أو مسح الكود", "By phone, card number or QR scan")} icon={<Search />}>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); lookup(q); }}>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("01xxxxxxxxx أو SUF…", "01xxxxxxxxx or SUF…")} aria-label={L("بحث عن عضو", "Find member")} dir="ltr" wrapClassName="flex-1" />
            <Button type="submit" icon={<Search className="size-4" />}>{L("دوّر", "Find")}</Button>
          </form>
          {res && !res.ok ? <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]" role="status">{loc(REASON[res.reason])}</p> : null}
          {res && res.ok ? (
            <div className="mt-3 grid gap-3" role="status">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[17px] font-bold">{res.member.member.name}</p>
                <TierChip tier={res.member.tier} size="sm" />
                <span className="num text-muted" dir="ltr">{res.member.maskedPhone}</span>
                {res.member.blocked ? <Badge tone="danger" size="sm">{L("موقوف", "Blocked")}</Badge> : null}
              </div>
              <div className="grid grid-cols-2 gap-x-6">
                <Kv k={L("نقاط المطعم المتاحة", "Restaurant pts available")} v={res.member.restaurant.available.toLocaleString()} />
                <Kv k={L("نقاط معلّقة", "Pending")} v={res.member.restaurant.pending.toLocaleString()} />
                {res.member.network ? <Kv k={L("نقاط الشبكة", "Network pts")} v={res.member.network.available.toLocaleString()} /> : null}
                <Kv k={L("للمستوى الجاي", "To next tier")} v={res.member.progress.next ? `${res.member.progress.missing}` : "—"} />
              </div>
              <div className="flex flex-wrap gap-2">
                {res.member.stamps.map((st) => (
                  <span key={st.cardId} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[12.5px]">
                    <Stamp className="size-3.5" aria-hidden /> {loc(st.name)} <span className="num">{st.stamps}/{st.required}</span>
                    {st.open > 0 ? <Badge tone="ok" size="sm">{L(`${st.open} مجاني`, `${st.open} free`)}</Badge> : null}
                  </span>
                ))}
              </div>
              {res.member.suggestion ? (
                <p className="text-[13px] text-muted">{L("اقتراح للضيف:", "Suggest:")} <b>{loc(state.rewards.find((r) => r.id === res.member.suggestion)?.name ?? { ar: "", en: "" })}</b></p>
              ) : null}
              {editable && res.member.card && res.member.card.status === "active" ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="soft" icon={<Ban className="size-4" />} onClick={() => { block(res.member.card!.id); lookup(q); }}>{L("إيقاف الكارت", "Block card")}</Button>
                  <Button size="sm" variant="soft" onClick={() => { replace(res.member.card!.id); setRes(null); }}>{L("بدل فاقد", "Replace")}</Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={L("إعدادات الكارت", "Card settings")} icon={<CreditCard />}>
          <fieldset disabled={!editable} className="grid gap-3">
            <Segmented<CardSettings["codeFormat"]> label={L("نوع الكود", "Code format")} value={c.codeFormat} onChange={(v) => set({ codeFormat: v })} options={[{ value: "qr", label: "QR" }, { value: "code128", label: "Code 128" }, { value: "pdf417", label: "PDF417" }]} />
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={L("تغيير الكود كل", "Rotate QR every")} suffix={L("ث", "s")} value={c.qrRotationSeconds} onChange={(n) => set({ qrRotationSeconds: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("سماحية (نوافذ)", "Tolerance (windows)")} value={c.qrTolerance} onChange={(n) => set({ qrTolerance: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("كود تأكيد فوق", "OTP above")} suffix={L("نقطة", "pts")} value={c.otpAbove} onChange={(n) => set({ otpAbove: Math.max(0, Math.round(n)) })} />
              <NumberInput label={L("أرقام ظاهرة", "Visible digits")} value={c.maskDigits} onChange={(n) => set({ maskDigits: Math.max(2, Math.round(n)) })} />
            </div>
            <label className="grid gap-1 text-[13px] font-semibold">{L("لون الكارت", "Card colour")}<input type="color" value={c.cardColor} onChange={(e) => set({ cardColor: e.target.value })} className="h-10 w-20 rounded-lg border border-line" /></label>
            <Switch checked={c.lookupByPhone} onChange={(v) => set({ lookupByPhone: v })} label={L("بحث بالموبايل في الكاشير", "Phone lookup at POS")} />
            <Switch checked={c.appleWallet} onChange={(v) => set({ appleWallet: v })} label="Apple Wallet" description={apple ? L(`محتاج ${apple}`, `needs ${apple}`) : undefined} />
            <Switch checked={c.googleWallet} onChange={(v) => set({ googleWallet: v })} label="Google Wallet" description={google ? L(`محتاج ${google}`, `needs ${google}`) : undefined} />
            <Switch checked={c.walletPush} onChange={(v) => set({ walletPush: v })} label={L("تحديث الرصيد على الكارت تلقائي", "Push balance updates to passes")} />
            <Switch checked={c.physicalCards} onChange={(v) => set({ physicalCards: v })} label={L("كروت مطبوعة", "Physical cards")} />
          </fieldset>
        </Section>

        <Section title={L("كروت الأختام", "Stamp cards")} icon={<Stamp />}>
          <fieldset disabled={!editable} className="grid gap-3">
            {c.stampCards.map((s) => (
              <div key={s.id} className="grid gap-3 rounded-2xl border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{loc(s.name)}</p>
                  <Switch checked={s.active} onChange={(v) => setStamp(s.id, { active: v })} label={L("شغال", "Active")} />
                </div>
                <div className="flex gap-1" aria-hidden>
                  {Array.from({ length: s.required + 1 }, (_, i) => <span key={i} className={`grid size-6 place-items-center rounded-full border text-[10px] ${i === s.required ? "border-brass bg-brass/15" : "border-line"}`}>{i === s.required ? "🎁" : ""}</span>)}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <NumberInput label={L("عدد الأختام", "Stamps")} value={s.required} onChange={(n) => setStamp(s.id, { required: Math.max(2, Math.round(n)) })} />
                  <NumberInput label={L("أقصى/زيارة", "Max/visit")} value={s.maxPerVisit} onChange={(n) => setStamp(s.id, { maxPerVisit: Math.max(1, Math.round(n)) })} />
                  <NumberInput label={L("تنتهي بعد", "Expires after")} suffix={L("يوم", "days")} value={s.expiryDays} onChange={(n) => setStamp(s.id, { expiryDays: Math.max(0, Math.round(n)) })} />
                </div>
                <p className="text-[12.5px] text-muted">{L(`${state.members.filter((m) => m.stamps.some((x) => x.cardId === s.id && x.stamps > 0)).length} ضيف بيجمّع`, `${state.members.filter((m) => m.stamps.some((x) => x.cardId === s.id && x.stamps > 0)).length} guests collecting`)}</p>
              </div>
            ))}
          </fieldset>
        </Section>
      </div>
    </div>
  );
}
