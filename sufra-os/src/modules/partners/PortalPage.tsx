/**
 * H5 — partner portal (/partner, guest layout): suppliers, shipping & delivery companies, drivers. Sign in with the
 * mobile + access code (production: OTP — needs owner setup: SMS_PROVIDER_KEY). Shows standing, what to do next,
 * tier progress, KPIs, ratings, payouts/escrow, documents (re-upload), warnings, disputes and appeals.
 * Spec: docs/spec/partners-trust.md §H5.
 */
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, FileUp, Gauge, LogOut, Scale, Star, Wallet } from "lucide-react";
import type { AppealTarget, DocSlot, Partner } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, Input, StatTile, Tabs, Textarea, useToast } from "@/ui";
import { Mark } from "@/shell/Logo";
import { GuestToggles } from "@/modules/guest/ui/bits";
import { major } from "@/lib/money";
import { cn } from "@/lib/cn";
import { usePartnersState } from "./store";
import { normPhone } from "./checks";
import { KIND_LABEL, SLOT_LABEL, TIER_LABEL } from "./policy";
import { expiryState, KPI_LABEL, tierProgress, appealDeadline } from "./tiers";
import { nextActions, payoutSummary, type NextAction } from "./smart";
import { summarize, RATING_TAGS } from "./ratings";
import { REASON_LABEL, isOpen, sameRef } from "./disputes";
import { ackWarning, acceptOffer, addEvidence, openAppeal, putDocument, respondDispute } from "./service";
import { standingOf } from "./api";
import { DOC_ACCEPT, uploadDoc } from "./docs";
import { useNow, useRun } from "./hooks";
import { Countdown, EscrowBadge, fmtDate, fmtDateTime, KIND_ICON, KV, ProgressRow, StatusBadge, TierBadge, useMoney } from "./ui";

const SESSION = "sufra.partners.portal";
const getSession = () => { try { return sessionStorage.getItem(SESSION); } catch { return null; } };
const setSession = (id: string | null) => { try { if (id) sessionStorage.setItem(SESSION, id); else sessionStorage.removeItem(SESSION); } catch { /* private mode */ } };

export default function PortalPage() {
  const { L } = useT();
  const [pid, setPid] = useState<string | null>(getSession);
  const partner = usePartnersState((s) => (pid ? s.partners.find((p) => p.id === pid) ?? null : null));
  return (
    <div className="min-h-dvh bg-surface-2">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4">
          <span className="flex items-center gap-2 font-bold"><Mark className="size-8" /> {L("بوابة شركاء سُفرة", "Sufra partner portal")}</span>
          <span className="ms-auto flex items-center gap-2">
            {partner ? <Button size="sm" variant="ghost" icon={<LogOut />} onClick={() => { setSession(null); setPid(null); }}>{L("خروج", "Sign out")}</Button> : null}
            <GuestToggles />
          </span>
        </div>
      </header>
      <main className="mx-auto grid max-w-4xl gap-5 px-4 py-6">{partner ? <Portal p={partner} /> : <SignIn onIn={(id) => { setSession(id); setPid(id); }} />}</main>
    </div>
  );
}

function SignIn({ onIn }: { onIn: (id: string) => void }) {
  const { L } = useT();
  const partners = usePartnersState((s) => s.partners);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [bad, setBad] = useState(false);
  const go = () => {
    const ph = normPhone(phone);
    const p = partners.find((x) => normPhone(x.phone) === ph && x.accessCode === code.trim() && x.kind !== "restaurant");
    if (!p) return setBad(true);
    onIn(p.id);
  };
  return (
    <Card className="mx-auto grid w-full max-w-md gap-3 p-5">
      <h1 className="text-[20px] font-extrabold">{L("ادخل حسابك", "Sign in")}</h1>
      <Input label={L("الموبايل", "Mobile")} inputMode="tel" dir="ltr" value={phone} onChange={(e) => { setPhone(e.target.value); setBad(false); }} autoComplete="tel" />
      <Input label={L("كود الدخول", "Access code")} inputMode="numeric" dir="ltr" value={code} onChange={(e) => { setCode(e.target.value); setBad(false); }} error={bad ? L("الموبايل أو الكود غلط", "Wrong mobile or code") : undefined} autoComplete="one-time-code" />
      <Button onClick={go}>{L("دخول", "Sign in")}</Button>
      <p className="text-[12px] text-faint">{L("تجربة: 01001234510 والكود 123456 (needs owner setup: SMS_PROVIDER_KEY لكود بالـSMS)", "Demo: 01001234510 with code 123456 (needs owner setup: SMS_PROVIDER_KEY for SMS codes)")}</p>
      <p className="text-[13px]">{L("لسه مش شريك؟", "Not a partner yet?")} <Link to="/join" className="font-semibold text-primary">{L("قدّم دلوقتي", "Apply now")}</Link></p>
    </Card>
  );
}

type PTab = "home" | "money" | "docs" | "disputes";

function Portal({ p }: { p: Partner }) {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const money = useMoney();
  const [tab, setTab] = useState<PTab>("home");
  const standing = useMemo(() => standingOf(p, s), [p, s]);
  const actions = useMemo(() => nextActions(p, s.disputes, s.policy, nowIso), [p, s.disputes, s.policy, nowIso]);
  const tp = useMemo(() => tierProgress(p, s.policy, nowIso), [p, s.policy, nowIso]);
  const pay = useMemo(() => payoutSummary(p, s.escrows, s.ledger), [p, s.escrows, s.ledger]);
  const rs = useMemo(() => summarize(s.ratings, p.ref, s.policy), [s.ratings, p.ref, s.policy]);
  const myDisputes = s.disputes.filter((d) => sameRef(d.against, p.ref) || sameRef(d.openedBy, p.ref));
  const goto = (a: NextAction) => setTab(a.to === "documents" ? "docs" : a.to === "disputes" ? "disputes" : a.to === "payouts" ? "money" : "home");
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary [&_svg]:size-6">{KIND_ICON[p.kind]}</span>
        <div className="grid">
          <h1 className="text-[21px] font-extrabold">{p.name}</h1>
          <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">{loc(KIND_LABEL[p.kind])} · <span className="num">{p.code}</span> <TierBadge tier={p.tier} size="sm" /> <StatusBadge status={p.status} size="sm" /></span>
        </div>
      </div>
      {!standing.canTransact ? <div className="rounded-xl bg-danger-soft px-4 py-3 text-[14px] text-danger"><b>{L("حسابك موقوف", "Your account is suspended")}</b>{standing.reason ? ` — ${loc(standing.reason)}` : ""}{standing.suspendedUntil ? L(` لحد ${fmtDate(standing.suspendedUntil, lang)}`, ` until ${fmtDate(standing.suspendedUntil, lang)}`) : ""}</div> : null}
      <Tabs label={L("أقسام البوابة", "Portal sections")} value={tab} onChange={setTab} items={[{ value: "home", label: L("الرئيسية", "Home"), icon: <Gauge /> }, { value: "money", label: L("فلوسي", "Payouts"), icon: <Wallet /> }, { value: "docs", label: L("المستندات", "Documents"), icon: <FileUp /> }, { value: "disputes", label: L("النزاعات", "Disputes"), icon: <Scale />, count: myDisputes.filter(isOpen).length }]} />

      {tab === "home" ? (
        <div className="grid gap-5">
          {actions.length ? (
            <Card>
              <CardHeader icon={<Bell />} title={L("المطلوب منك", "What to do next")} />
              <ul className="grid gap-2 px-5 pb-5">
                {actions.map((a) => <li key={a.id}><button type="button" onClick={() => goto(a)} className="w-full rounded-xl bg-surface-2 px-3 py-2 text-start text-[14px] hover:bg-surface-3">{loc(a.label)}</button></li>)}
              </ul>
            </Card>
          ) : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile index={0} label={L("التقييم", "Rating")} value={<span className="num">{standing.rating !== null ? standing.rating.toFixed(1) : "—"}</span>} sub={L(`${standing.ratingCount} تقييم`, `${standing.ratingCount} ratings`)} icon={<Star />} tone="brass" />
            <StatTile index={1} label={loc(KPI_LABEL.onTimePct)} value={<span className="num">{p.kpis.onTimePct}%</span>} icon={<Gauge />} tone="primary" />
            <StatTile index={2} label={loc(KPI_LABEL.jobs)} value={<span className="num">{p.kpis.jobs}</span>} sub={L(`آخر ${p.kpis.windowDays} يوم`, `last ${p.kpis.windowDays} days`)} icon={<Gauge />} tone="ok" />
            <StatTile index={3} label={L("إنذارات نشطة", "Active warnings")} value={<span className="num">{standing.warnings}</span>} sub={L(`الإيقاف عند ${s.policy.kinds[p.kind].tiers.warningsBeforeSuspend}`, `Suspension at ${s.policy.kinds[p.kind].tiers.warningsBeforeSuspend}`)} icon={<Bell />} tone={standing.warnings ? "warn" : "neutral"} />
          </div>
          {s.policy.kinds[p.kind].portal.showTierProgress && tp.next ? (
            <Card className="grid gap-3 p-5">
              <div className="font-semibold">{L(`علشان توصل «${TIER_LABEL[tp.next].ar}»`, `To reach “${TIER_LABEL[tp.next].en}”`)}</div>
              {tp.items.map((it) => <ProgressRow key={it.key} label={loc(KPI_LABEL[it.key])} have={it.have} need={it.need} pct={it.pct} ok={it.ok} />)}
            </Card>
          ) : null}
          {rs.topTags.length ? <div className="flex flex-wrap gap-1.5">{rs.topTags.map((t) => <Badge key={t} tone="neutral">{RATING_TAGS[t] ? loc(RATING_TAGS[t]) : t}</Badge>)}</div> : null}
          <Warnings p={p} />
          {p.status === "suspended" ? <Appeal p={p} target="suspension" targetId={String(p.suspensions.length - 1)} /> : null}
        </div>
      ) : null}

      {tab === "money" ? (
        <div className="grid gap-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile index={0} label={L("محجوز ليك", "Held for you")} value={money(pay.held)} icon={<Wallet />} tone="info" />
            <StatTile index={1} label={L("مجمّد لنزاع", "Frozen (dispute)")} value={money(pay.frozen)} icon={<Scale />} tone="warn" />
            <StatTile index={2} label={L("اتصرف", "Released")} value={money(pay.released)} icon={<Wallet />} tone="ok" />
            <StatTile index={3} label={L("تعويضات/غرامات", "Comp./penalties")} value={money(pay.ledgerNet)} icon={<Wallet />} tone={pay.ledgerNet < 0 ? "danger" : "ok"} />
          </div>
          <p className="text-[13.5px] text-muted">{pay.nextReleaseAt ? L(`الصرف الجاي: ${fmtDateTime(pay.nextReleaseAt, lang)}`, `Next release: ${fmtDateTime(pay.nextReleaseAt, lang)}`) : L("مفيش صرف مستني", "Nothing pending")} · {L("مواعيد التحويل", "Payout schedule")}: {s.policy.kinds[p.kind].portal.payoutSchedule}</p>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-line text-[13.5px]">
              {s.escrows.filter((e) => sameRef(e.payee, p.ref)).map((e) => {
                const t = s.txns.find((x) => x.id === e.txnId);
                return <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"><span className="num">{t?.code}</span><EscrowBadge state={e.state} /><span className="num font-semibold">{money(e.amount)}</span></li>;
              })}
            </ul>
          </Card>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-line text-[13.5px]">
              {s.ledger.filter((l) => sameRef(l.party, p.ref)).map((l) => <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"><span>{l.type} · {l.note}</span><span className={cn("num font-semibold", l.amount < 0 ? "text-danger" : "text-ok")}>{money(l.amount)}</span></li>)}
            </ul>
          </Card>
        </div>
      ) : null}

      {tab === "docs" ? <Docs p={p} /> : null}

      {tab === "disputes" ? (
        <div className="grid gap-3">
          {myDisputes.length === 0 ? <p className="text-muted">{L("مفيش نزاعات", "No disputes")}</p> : null}
          {myDisputes.map((d) => <DisputeCard key={d.id} p={p} id={d.id} />)}
        </div>
      ) : null}
    </>
  );
}

function Warnings({ p }: { p: Partner }) {
  const { L, loc, lang } = useT();
  const nowIso = useNow();
  const run = useRun();
  const live = p.warnings.filter((w) => w.expiresAt > nowIso);
  if (!live.length) return null;
  return (
    <Card>
      <CardHeader icon={<Bell />} title={L("الإنذارات", "Warnings")} />
      <ul className="grid gap-2 px-5 pb-5">
        {live.map((w) => (
          <li key={w.id} className="grid gap-1 rounded-xl bg-warn-soft px-3 py-2 text-[14px]">
            <span>{loc(w.reason)}</span>
            <span className="flex flex-wrap items-center gap-2 text-[12px] text-muted">{fmtDate(w.at, lang)} · {L("بينتهي", "expires")} {fmtDate(w.expiresAt, lang)}
              {w.acknowledgedAt ? <Badge size="sm" tone="neutral">{L("اتقرا", "Read")}</Badge> : <Button size="sm" variant="soft" onClick={() => run(() => ackWarning(p.id, w.id))}>{L("قريت", "Got it")}</Button>}
            </span>
            <Appeal p={p} target="warning" targetId={w.id} compact />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Appeal({ p, target, targetId, compact }: { p: Partner; target: AppealTarget; targetId: string; compact?: boolean }) {
  const { L, lang } = useT();
  const s = usePartnersState((x) => x);
  const run = useRun();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const existing = p.appeals.find((a) => a.target === target && a.targetId === targetId);
  const dl = appealDeadline(p, target, targetId, s.policy);
  if (existing) return <p className="text-[12.5px] text-muted">{L("التظلم", "Appeal")}: <b>{existing.status}</b>{existing.decision ? ` — ${existing.decision}` : ""}</p>;
  if (!open) return <Button size="sm" variant={compact ? "ghost" : "secondary"} onClick={() => setOpen(true)}>{L("تظلّم", "Appeal")}</Button>;
  return (
    <div className="grid gap-2">
      <Textarea label={L("اكتب سبب التظلم", "Why do you appeal?")} rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} hint={dl ? L(`آخر ميعاد ${fmtDateTime(dl, lang)}`, `Deadline ${fmtDateTime(dl, lang)}`) : undefined} />
      <div className="flex gap-2"><Button size="sm" onClick={() => { if (run(() => openAppeal(p.id, target, targetId, msg), L("اتبعت التظلم", "Appeal sent")) !== undefined) setOpen(false); }}>{L("ابعت", "Send")}</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{L("إلغاء", "Cancel")}</Button></div>
    </div>
  );
}

function Docs({ p }: { p: Partner }) {
  const { L, loc } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const { toast } = useToast();
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  const [dates, setDates] = useState<Record<string, string>>({});
  const slots = Array.from(new Set<DocSlot>([...s.policy.kinds[p.kind].apply.requiredDocs, ...p.docs.map((d) => d.slot)]));
  const selfService = s.policy.portal.docUploadSelfService;
  const pick = async (slot: DocSlot, f?: File) => {
    if (!f) return;
    try {
      const d = await uploadDoc({ orgId: p.id, slot, file: f, expiresAt: dates[slot] ? `${dates[slot]}T00:00:00.000Z` : null });
      putDocument({ partnerId: p.id }, d);
      toast({ title: L("اترفع — هيتراجع", "Uploaded — pending review"), tone: "success" });
    } catch (e) {
      toast({ title: L("الرفع ماتمّش", "Upload failed"), description: e instanceof Error ? e.message : undefined, tone: "error" });
    }
  };
  return (
    <ul className="grid gap-2">
      {slots.map((slot) => {
        const d = p.docs.find((x) => x.slot === slot);
        const st = d ? expiryState(d, nowIso) : "none";
        return (
          <li key={slot} className="grid gap-2 rounded-2xl border border-line bg-surface p-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-semibold">{loc(SLOT_LABEL[slot])} {d ? <Badge size="sm" tone={d.status === "rejected" || st === "expired" ? "danger" : st === "expiring" ? "warn" : d.status === "accepted" ? "ok" : "info"}>{st === "expired" ? L("منتهي", "Expired") : st === "expiring" ? L("قرب ينتهي", "Expiring") : d.status}</Badge> : <Badge size="sm" tone="danger">{L("ناقص", "Missing")}</Badge>}</div>
              {d?.expiresAt ? <div className="text-[12.5px] text-muted">{L("ينتهي", "Expires")} {d.expiresAt.slice(0, 10)}</div> : null}
            </div>
            {selfService ? (
              <div className="flex flex-wrap items-end gap-2">
                <Input label={L("تاريخ الانتهاء الجديد", "New expiry")} type="date" value={dates[slot] ?? ""} onChange={(e) => setDates((x) => ({ ...x, [slot]: e.target.value }))} />
                <input ref={(el) => void (refs.current[slot] = el)} type="file" accept={DOC_ACCEPT} className="hidden" onChange={(e) => { void pick(slot, e.target.files?.[0]); e.target.value = ""; }} />
                <Button variant="secondary" icon={<FileUp />} onClick={() => refs.current[slot]?.click()}>{L("ارفع", "Upload")}</Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function DisputeCard({ p, id }: { p: Partner; id: string }) {
  const { L, loc, lang } = useT();
  const d = usePartnersState((s) => s.disputes.find((x) => x.id === id)!);
  const nowIso = useNow();
  const money = useMoney();
  const run = useRun();
  const [note, setNote] = useState("");
  const [offer, setOffer] = useState("");
  const mine = sameRef(d.against, p.ref);
  const lastOffer = [...d.timeline].reverse().find((t) => t.action === "offer");
  return (
    <Card className="grid gap-2 p-4 text-[14px]">
      <div className="flex flex-wrap items-center gap-2"><b className="num">{d.code}</b><Badge size="sm" tone={isOpen(d) ? "warn" : "neutral"}>{d.status}</Badge><Badge size="sm" tone="neutral">{loc(REASON_LABEL[d.reason])}</Badge><span className="num ms-auto font-semibold">{money(d.claimed)}</span></div>
      <p className="text-muted">{d.description}</p>
      {d.status === "open" ? <span>{L("الرد قبل", "Respond by")} {fmtDateTime(d.respondBy, lang)} · <Countdown deadline={d.respondBy} now={nowIso} /></span> : null}
      {d.decision ? <KV rows={[[L("القرار", "Decision"), d.decision.outcome], [L("التعويض", "Award"), money(d.decision.award)], [L("السبب", "Reason"), d.decision.note]]} /> : null}
      {isOpen(d) && mine ? (
        <div className="grid gap-2 rounded-xl bg-surface-2 p-3">
          <Textarea label={L("ردّك", "Your answer")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <Input label={L("عرض تسوية (جنيه، اختياري)", "Settlement offer (EGP, optional)")} inputMode="decimal" value={offer} onChange={(e) => setOffer(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { if (run(() => respondDispute(d.id, p.ref, note, offer ? major(Number(offer) || 0) : null), L("اتبعت الرد", "Answer sent")) !== undefined) { setNote(""); setOffer(""); } }}>{L("ابعت الرد", "Send answer")}</Button>
            <Button size="sm" variant="ghost" onClick={() => run(() => addEvidence(d.id, p.name, "note", note || L("ملاحظة", "Note"), null), L("اتضاف الدليل", "Evidence added"))}>{L("أضف كدليل", "Add as evidence")}</Button>
          </div>
        </div>
      ) : null}
      {isOpen(d) && !mine && lastOffer?.amount ? <Button size="sm" variant="soft" onClick={() => run(() => acceptOffer(d.id, p.ref), L("اتقبل العرض", "Offer accepted"))}>{L(`اقبل عرض ${money(lastOffer.amount)}`, `Accept offer ${money(lastOffer.amount)}`)}</Button> : null}
    </Card>
  );
}
