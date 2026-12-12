/** H6.4 fraud flags + S.3 churn watch + H3.10 documents expiring. */
import { useMemo } from "react";
import { FileClock, ShieldAlert, TrendingDown } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader } from "@/ui";
import { usePartnersState } from "../store";
import { churnRisk } from "../smart";
import { expiryState } from "../tiers";
import { SLOT_LABEL } from "../policy";
import { setFlagStatus } from "../service";
import { useActor, useNow, useRun } from "../hooks";
import { Empty, FLAG_TONE, fmtDate, KindBadge, TierBadge } from "../ui";

export default function Risk() {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const actor = useActor();
  const run = useRun();
  const flags = useMemo(() => [...s.flags].sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity])), [s.flags]);
  const churn = useMemo(() => s.partners.filter((p) => p.status === "active").map((p) => ({ p, c: churnRisk(p, s.disputes, nowIso) })).filter((x) => x.c.score >= s.policy.smart.churnAlertMin).sort((a, b) => b.c.score - a.c.score), [s.partners, s.disputes, s.policy, nowIso]);
  const expiring = useMemo(() => s.partners.flatMap((p) => p.docs.filter((d) => ["expired", "expiring"].includes(expiryState(d, nowIso))).map((d) => ({ p, d, st: expiryState(d, nowIso) }))).sort((a, b) => (a.d.expiresAt ?? "").localeCompare(b.d.expiresAt ?? "")), [s.partners, nowIso]);
  const name = (id: string) => s.partners.find((p) => p.id === id)?.name ?? s.applications.find((a) => a.id === id)?.profile.name ?? id.slice(0, 8);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="lg:col-span-2">
        <CardHeader icon={<ShieldAlert />} title={L("علامات التلاعب", "Fraud flags")} subtitle={L("حساب بنكي/موبايل مكرر، تقييمات متبادلة، دفعة تقييمات، تواطؤ", "Shared bank/phone, reciprocal ratings, rating bursts, collusion")} />
        <ul className="grid gap-2 px-5 pb-5">
          {flags.length === 0 ? <Empty icon={<ShieldAlert />} title={L("مفيش علامات", "No flags")} /> : null}
          {flags.map((f) => (
            <li key={f.id} className="grid gap-2 rounded-xl border border-line p-3 text-[13.5px] sm:grid-cols-[1fr_auto] sm:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2"><Badge tone={FLAG_TONE[f.severity]} size="sm">{f.severity}</Badge> <b>{f.kind}</b> <Badge size="sm" tone={f.status === "open" ? "warn" : "neutral"}>{f.status}</Badge></div>
                <div className="mt-1 text-muted">{loc(f.detail)} — {f.partnerIds.map(name).join("، ")}</div>
              </div>
              {f.status === "open" ? (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="danger-soft" onClick={() => run(() => setFlagStatus(f.id, "actioned", actor), L("اتسجل الإجراء", "Actioned"))}>{L("اتعامل", "Actioned")}</Button>
                  <Button size="sm" variant="ghost" onClick={() => run(() => setFlagStatus(f.id, "dismissed", actor))}>{L("تجاهل", "Dismiss")}</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader icon={<TrendingDown />} title={L("شركاء ممكن يمشوا", "Partners at risk of leaving")} subtitle={L(`خلال ${s.policy.smart.churnHorizonDays} يوم`, `Within ${s.policy.smart.churnHorizonDays} days`)} />
        <ul className="grid gap-2 px-5 pb-5 text-[13.5px]">
          {churn.length === 0 ? <li className="text-muted">{L("محدش", "None")}</li> : null}
          {churn.map(({ p, c }) => (
            <li key={p.id} className="rounded-xl bg-surface-2 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2"><b>{p.name}</b> <KindBadge kind={p.kind} size="sm" /> <TierBadge tier={p.tier} size="sm" /> <Badge size="sm" tone={c.level === "high" ? "danger" : "warn"}>{c.score}</Badge></div>
              <div className="text-[12.5px] text-muted">{c.reasons.map((r) => loc(r)).join(" · ")}</div>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader icon={<FileClock />} title={L("مستندات منتهية أو قربت", "Documents expired or expiring")} />
        <ul className="grid gap-2 px-5 pb-5 text-[13.5px]">
          {expiring.length === 0 ? <li className="text-muted">{L("كله ساري", "All valid")}</li> : null}
          {expiring.map(({ p, d, st }) => (
            <li key={`${p.id}:${d.slot}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
              <span><b>{p.name}</b> · {loc(SLOT_LABEL[d.slot])}</span>
              <Badge size="sm" tone={st === "expired" ? "danger" : "warn"}>{fmtDate(d.expiresAt, lang)}</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
