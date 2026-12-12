/** H6.3 directory + H3 lifecycle actions on one partner (warn, suspend, lift, ban with four eyes, tier override). */
import { useMemo, useState, type ReactNode } from "react";
import { Ban, BadgeCheck, CreditCard, FileClock, Search, ShieldAlert, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import type { Partner, PartnerKind, PartnerStatus, PartnerTier } from "@/data/partnerTypes";
import { PARTNER_KINDS } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, Input, Sheet, Textarea } from "@/ui";
import { cn } from "@/lib/cn";
import { usePartnersState } from "../store";
import { KIND_LABEL, SLOT_LABEL, TIER_LABEL, tiersOf, isRestaurantLevel } from "../policy";
import { evaluateTier, expiryReminders, expiryState, KPI_LABEL, shouldProposeBan, tierProgress } from "../tiers";
import { churnRisk } from "../smart";
import { summarize } from "../ratings";
import { creditLimit, creditWhatIf } from "../credit";
import { banPartner, liftPartner, overrideTier, suspendPartner, warn } from "../service";
import { useActor, useNow, useRun } from "../hooks";
import { Empty, fmtDate, fmtDateTime, KindBadge, KV, Pill, ProgressRow, StatusBadge, TierBadge, useMoney } from "../ui";

export default function Directory() {
  const { L, loc } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const [kind, setKind] = useState<PartnerKind | "all">("all");
  const [status, setStatus] = useState<PartnerStatus | "all">("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return s.partners.filter((p) => (kind === "all" || p.kind === kind) && (status === "all" || p.status === status) && (!t || p.name.toLowerCase().includes(t) || p.code.toLowerCase().includes(t) || p.phone.includes(t)));
  }, [s.partners, kind, status, q]);
  const open = openId ? s.partners.find((p) => p.id === openId) ?? null : null;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Input icon={<Search />} placeholder={L("دوّر بالاسم أو الكود أو الموبايل", "Search by name, code or phone")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex gap-2 overflow-x-auto pb-1">
          <Pill active={kind === "all"} onClick={() => setKind("all")}>{L("كل الأنواع", "All types")}</Pill>
          {PARTNER_KINDS.map((k) => <Pill key={k} active={kind === k} onClick={() => setKind(k)}>{loc(KIND_LABEL[k])}</Pill>)}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(["all", "active", "suspended", "banned"] as const).map((x) => (
            <Pill key={x} active={status === x} onClick={() => setStatus(x)}>{x === "all" ? L("كل الحالات", "All statuses") : x === "active" ? L("نشط", "Active") : x === "suspended" ? L("موقوف", "Suspended") : L("محظور", "Banned")}</Pill>
          ))}
        </div>
      </div>
      {rows.length === 0 ? <Empty icon={<Users />} title={L("مفيش نتايج", "No results")} /> : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {rows.map((p) => {
              const churn = churnRisk(p, s.disputes, nowIso);
              const r = summarize(s.ratings, p.ref, s.policy);
              const exp = p.docs.filter((d) => expiryState(d, nowIso) !== "valid" && expiryState(d, nowIso) !== "none").length;
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => setOpenId(p.id)} className="grid w-full gap-1.5 px-4 py-3 text-start hover:bg-surface-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{p.name}</span>
                      <span className="num text-[12px] text-faint">{p.code}</span>
                      <KindBadge kind={p.kind} size="sm" />
                      <TierBadge tier={p.tier} size="sm" />
                      <StatusBadge status={p.status} size="sm" />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                      <span>★ <span className="num">{(r.average ?? p.kpis.rating).toFixed(1)}</span> ({r.count || p.kpis.ratingCount})</span>
                      <span>· {L("في الميعاد", "On time")} <span className="num">{p.kpis.onTimePct}%</span></span>
                      {p.warnings.filter((w) => w.expiresAt > nowIso).length ? <Badge tone="warn" size="sm">{L("إنذارات", "Warnings")} {p.warnings.filter((w) => w.expiresAt > nowIso).length}</Badge> : null}
                      {exp ? <Badge tone="danger" size="sm">{L("مستندات", "Docs")} {exp}</Badge> : null}
                      {churn.level !== "low" ? <Badge tone={churn.level === "high" ? "danger" : "warn"} size="sm">{L("ممكن يمشي", "Churn risk")} {churn.score}</Badge> : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <PartnerSheet partner={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

type Act = null | "warn" | "suspend" | "ban" | "tier";

export function PartnerSheet({ partner: p, onClose }: { partner: Partner | null; onClose: () => void }) {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const actor = useActor();
  const run = useRun();
  const money = useMoney();
  const [act, setAct] = useState<Act>(null);
  const [text, setText] = useState("");
  const [days, setDays] = useState("7");
  const [second, setSecond] = useState("");
  const [severe, setSevere] = useState(false);
  const [tier, setTier] = useState<PartnerTier | null>(null);
  if (!p) return <Sheet open={false} onClose={onClose} title="" />;
  const tp = tierProgress(p, s.policy, nowIso);
  const ev = evaluateTier(p, s.policy, nowIso);
  const churn = churnRisk(p, s.disputes, nowIso);
  const reminders = expiryReminders(p, s.policy, nowIso);
  const proposeBan = shouldProposeBan(p, s.policy, nowIso);
  const credit = p.kind === "restaurant" && p.credit && isRestaurantLevel(p.tier) ? creditLimit(p.tier, p.credit, p.kpis.paymentPunctualityPct, s.policy) : null;
  const whatIf = p.kind === "restaurant" && p.credit && isRestaurantLevel(p.tier) ? creditWhatIf(p.tier, p.credit, p.kpis.paymentPunctualityPct, s.policy) : [];
  const done = () => { setAct(null); setText(""); setSecond(""); setSevere(false); };
  const confirm = () => {
    const reason = { ar: text, en: text };
    if (act === "warn") { if (text.trim().length < 3) return run(() => { throw new Error("write the reason"); }); run(() => warn(p.id, reason, actor, severe), L("اتبعت الإنذار", "Warning issued")); }
    if (act === "suspend") { if (text.trim().length < 3) return run(() => { throw new Error("write the reason"); }); run(() => suspendPartner(p.id, reason, days === "0" ? null : Number(days), actor), L("اتوقف", "Suspended")); }
    if (act === "ban") run(() => banPartner(p.id, text, actor, second.trim() || null), L("اتحظر", "Banned"));
    if (act === "tier" && tier) run(() => overrideTier(p.id, tier, text, actor), L("اتغيّر المستوى", "Tier changed"));
    done();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      size="xl"
      title={<span className="flex flex-wrap items-center gap-2">{p.name} <TierBadge tier={p.tier} size="sm" /> <StatusBadge status={p.status} size="sm" /></span>}
      description={<span className="flex flex-wrap items-center gap-2"><KindBadge kind={p.kind} size="sm" /><span className="num">{p.code}</span>· {L("من", "since")} {fmtDate(p.activeSince, lang)}</span>}
      footer={
        <div className="flex w-full flex-wrap gap-2">
          {p.status === "suspended" ? <Button icon={<ShieldCheck />} onClick={() => run(() => liftPartner(p.id, actor), L("اتفك الإيقاف", "Suspension lifted"))}>{L("فك الإيقاف", "Lift suspension")}</Button> : null}
          {p.status === "active" ? <Button variant="secondary" icon={<TriangleAlert />} onClick={() => setAct("warn")}>{L("إنذار", "Warn")}</Button> : null}
          {p.status === "active" ? <Button variant="danger-soft" icon={<ShieldAlert />} onClick={() => setAct("suspend")}>{L("إيقاف", "Suspend")}</Button> : null}
          <Button variant="ghost" icon={<BadgeCheck />} onClick={() => { setTier(p.tier); setAct("tier"); }}>{L("غيّر المستوى", "Change tier")}</Button>
          {p.status !== "banned" ? <Button variant="ghost" icon={<Ban />} onClick={() => setAct("ban")}>{L("حظر", "Ban")}</Button> : null}
        </div>
      }
    >
      <div className="grid gap-5">
        {proposeBan ? <div className="rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] text-danger">{L(`اتوقف ${s.policy.tiers.banAfterSuspensions} مرات في سنة — النظام بيقترح الحظر (محتاج موافقة اتنين)`, `Suspended ${s.policy.tiers.banAfterSuspensions} times in a year — a ban is proposed (needs two approvers)`)}</div> : null}
        {ev.to && ev.to !== p.tier ? <div className="rounded-xl bg-info-soft px-3 py-2 text-[13.5px] text-info">{L("التشغيل اليومي هيغيّر المستوى إلى", "The daily run will move the tier to")} <b>{loc(TIER_LABEL[ev.to])}</b>{ev.note ? ` — ${loc(ev.note)}` : ""}</div> : null}
        <section className="grid gap-3 sm:grid-cols-2">
          <Card className="p-4">
            <div className="mb-2 font-semibold">{L("الأداء", "Performance")} <span className="text-[12px] font-normal text-muted">{L(`آخر ${p.kpis.windowDays} يوم`, `last ${p.kpis.windowDays} days`)}</span></div>
            <KV
              rows={[
                [loc(KPI_LABEL.jobs), <span key="j" className="num">{p.kpis.jobs}</span>],
                [loc(KPI_LABEL.onTimePct), <span key="o" className="num">{p.kpis.onTimePct}%</span>],
                [loc(KPI_LABEL.cancelPct), <span key="c" className="num">{p.kpis.cancelPct}%</span>],
                [loc(KPI_LABEL.rating), <span key="r" className="num">{p.kpis.rating.toFixed(1)} ({p.kpis.ratingCount})</span>],
                [loc(KPI_LABEL.complaintsPer100), <span key="cp" className="num">{p.kpis.complaintsPer100}</span>],
                ...(p.kind === "restaurant" ? ([[loc(KPI_LABEL.punctuality), <span key="pu" className="num">{p.kpis.paymentPunctualityPct}%</span>]] as [string, ReactNode][]) : []),
                [L("احتمال يمشي", "Churn risk"), <Badge key="ch" size="sm" tone={churn.level === "high" ? "danger" : churn.level === "medium" ? "warn" : "ok"}>{churn.score}</Badge>],
              ]}
            />
            {churn.reasons.length ? <ul className="mt-2 list-inside list-disc text-[12.5px] text-muted">{churn.reasons.map((r, i) => <li key={i}>{loc(r)}</li>)}</ul> : null}
          </Card>
          <Card className="p-4">
            <div className="mb-3 font-semibold">{tp.next ? L(`الطريق إلى «${TIER_LABEL[tp.next].ar}»`, `Path to “${TIER_LABEL[tp.next].en}”`) : L("أعلى مستوى", "Top tier")}</div>
            <div className="grid gap-3">
              {tp.items.map((it) => <ProgressRow key={it.key} label={loc(KPI_LABEL[it.key])} have={it.have} need={it.need} pct={it.pct} ok={it.ok} />)}
              {!tp.items.length ? <p className="text-[13px] text-muted">{L("وصل لأعلى مستوى", "Already at the top")}</p> : null}
            </div>
          </Card>
        </section>

        {credit ? (
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 font-semibold"><CreditCard className="size-4" /> {L("حد الائتمان", "Credit limit")} <Badge tone={credit.frozen ? "danger" : "ok"} size="sm">{credit.frozen ? L("متجمّد", "Frozen") : money(credit.limit)}</Badge></div>
            <KV rows={[[L("المتاح", "Available"), money(credit.available)], [L("السقف للمستوى", "Level cap"), money(credit.cap)], [L("أيام السداد", "Payment terms"), L(`${credit.termsDays} يوم`, `${credit.termsDays} days`)], ...credit.factors.map((f) => [loc(f.label), <span key={f.key} className="num">{f.key === "base" || f.key === "cap" ? money(f.value) : `×${f.value}`}</span>] as [string, ReactNode])]} />
            {credit.reason ? <p className="mt-2 text-[12.5px] text-danger">{loc(credit.reason)}</p> : null}
            {whatIf.length ? <ul className="mt-2 grid gap-1 text-[12.5px] text-muted">{whatIf.map((w, i) => <li key={i}>↑ {loc(w.tip)} (+{money(w.gain)})</li>)}</ul> : null}
          </Card>
        ) : null}

        <section className="grid gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center gap-2 font-semibold"><FileClock className="size-4" /> {L("المستندات", "Documents")}</div>
            <ul className="grid gap-1.5 text-[13px]">
              {p.docs.map((d) => {
                const st = expiryState(d, nowIso);
                return (
                  <li key={d.slot} className="flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
                    <span>{loc(SLOT_LABEL[d.slot])}</span>
                    <Badge size="sm" tone={st === "expired" ? "danger" : st === "expiring" ? "warn" : "ok"}>{d.expiresAt ? d.expiresAt.slice(0, 10) : "—"}</Badge>
                  </li>
                );
              })}
            </ul>
            {reminders.length ? <p className="mt-2 text-[12.5px] text-warn">{reminders.map((r) => loc(r.label)).join(" · ")}</p> : null}
          </div>
          <div>
            <div className="mb-2 font-semibold">{L("الإنذارات والإيقافات", "Warnings & suspensions")}</div>
            <ul className="grid gap-1.5 text-[13px]">
              {p.warnings.map((w) => (
                <li key={w.id} className={cn("rounded-xl px-3 py-2", w.expiresAt > nowIso ? "bg-warn-soft" : "bg-surface-2 text-muted")}>
                  {loc(w.reason)} <span className="text-[12px]">· {fmtDate(w.at, lang)} {w.acknowledgedAt ? L("· اتقرا", "· read") : ""}</span>
                </li>
              ))}
              {p.suspensions.map((x, i) => (
                <li key={i} className="rounded-xl bg-danger-soft px-3 py-2 text-danger">
                  {L("إيقاف", "Suspension")}: {loc(x.reason)} <span className="text-[12px]">· {fmtDate(x.at, lang)} → {x.until ? fmtDate(x.until, lang) : L("مفتوح", "open")} {x.liftedAt ? L("· اتفك", "· lifted") : ""}</span>
                </li>
              ))}
              {!p.warnings.length && !p.suspensions.length ? <li className="text-muted">{L("سجل نظيف", "Clean record")}</li> : null}
            </ul>
          </div>
        </section>

        <section>
          <div className="mb-2 font-semibold">{L("تاريخ المستوى", "Tier history")}</div>
          <ol className="grid gap-1 border-s border-line ps-3 text-[12.5px]">
            {p.tierHistory.map((t, i) => (
              <li key={i}>{fmtDateTime(t.at, lang)} · {t.from ? loc(TIER_LABEL[t.from]) : "—"} → <b>{loc(TIER_LABEL[t.to])}</b> · {t.cause} · {t.by}{t.note ? ` · ${t.note}` : ""}</li>
            ))}
          </ol>
        </section>
      </div>

      <Dialog
        open={act !== null}
        onClose={done}
        title={act === "warn" ? L("إنذار", "Warning") : act === "suspend" ? L("إيقاف", "Suspend") : act === "ban" ? L("حظر نهائي", "Permanent ban") : L("تغيير المستوى يدوياً", "Manual tier change")}
        description={act === "ban" ? L("الحظر محتاج موافقة شخص تاني من المنصة (أربع عيون).", "A ban needs a second platform approver (four eyes).") : act === "warn" ? L(`بعد ${s.policy.kinds[p.kind].tiers.warningsBeforeSuspend} إنذارات نشطة بيتوقف تلقائياً.`, `${s.policy.kinds[p.kind].tiers.warningsBeforeSuspend} active warnings suspend automatically.`) : undefined}
        footer={<><Button variant="ghost" onClick={done}>{L("رجوع", "Back")}</Button><Button variant={act === "ban" || act === "suspend" ? "danger" : "primary"} onClick={confirm}>{L("تأكيد", "Confirm")}</Button></>}
      >
        <div className="grid gap-3">
          {act === "tier" ? <div className="flex flex-wrap gap-2">{tiersOf(p.kind).map((t) => <Pill key={t} active={tier === t} onClick={() => setTier(t)}>{loc(TIER_LABEL[t])}</Pill>)}</div> : null}
          {act === "suspend" ? <div className="flex flex-wrap gap-2">{["3", "7", "14", "30", "0"].map((d) => <Pill key={d} active={days === d} onClick={() => setDays(d)}>{d === "0" ? L("لحد ما نراجع", "Until reviewed") : L(`${d} يوم`, `${d} days`)}</Pill>)}</div> : null}
          {act === "warn" ? <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={severe} onChange={(e) => setSevere(e.target.checked)} /> {L("إنذار جسيم (بيتحسب اتنين)", "Severe (counts twice)")}</label> : null}
          <Textarea label={L("السبب (الشريك بيشوفه)", "Reason (the partner sees it)")} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          {act === "ban" ? <Input label={L("اسم الموافق التاني", "Second approver")} value={second} onChange={(e) => setSecond(e.target.value)} /> : null}
        </div>
      </Dialog>
    </Sheet>
  );
}
