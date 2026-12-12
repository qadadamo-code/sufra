import { useMemo, useState } from "react";
import { FileSignature, Gavel, MessageSquare, Plus, Scale, Trash2 } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { major, UNITS_PER_MAJOR } from "@/lib/money";
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, Input, Select, SignaturePad, useToast } from "@/ui";
import { LIABILITY_EVENTS, type AcceptanceData, type LateTier, type LgxDoc, type PartyKind, type PartyRef, type TermsData } from "@/data/logisticsTypes";
import { EVENT_LABEL, PARTY_LABEL, defaultTerms, latePenalty, termsProblems, tierLabel } from "../lib/terms";
import { acceptTerms, cdata, ddata, decideDispute, disputeMessage, publishTerms, silenceAccepts, tdata } from "../ops";
import { Row, TempChart, useFmt } from "../ui";
import { useActor } from "./ShipmentsPage";
import type { LgxView } from "../useLgx";

export default function TermsPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const groups = useMemo(() => {
    const m = new Map<string, LgxDoc[]>();
    for (const t of v.terms) { const k = tdata(t).carrierId ?? "platform"; m.set(k, [...(m.get(k) ?? []), t]); }
    for (const l of m.values()) l.sort((a, b) => tdata(b).version - tdata(a).version);
    return m;
  }, [v.terms]);
  const visibleKeys = [...groups.keys()].filter((k) => k === "platform" || v.perspective !== "carrier" || v.myCarrierIds.includes(k));
  const [key, setKey] = useState(visibleKeys.find((k) => v.perspective === "carrier" ? k !== "platform" : k === "platform") ?? visibleKeys[0] ?? "platform");
  const versions = groups.get(key) ?? [];
  const [ver, setVer] = useState<string | null>(null);
  const t = versions.find((x) => x.id === ver) ?? versions.find((x) => x.status === "published") ?? versions[0] ?? null;
  const [editing, setEditing] = useState(false);
  const canEdit = v.perspective === "platform" ? true : v.perspective === "carrier" && key !== "platform";
  const name = (k: string) => (k === "platform" ? L("شروط سُفرة", "Sufra's terms") : (v.carrierById.get(k) ? cdata(v.carrierById.get(k)!).name.ar : k));

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="self-start">
          <CardHeader icon={<FileSignature />} title={L("الشروط", "Terms")} subtitle={L("كل نسخة بتتحفظ، والموافقة بتبقى على النسخة", "Every version is kept; acceptance is per version")} />
          <ul className="space-y-1 px-3 pb-3">
            {visibleKeys.map((k) => (
              <li key={k}><button type="button" onClick={() => { setKey(k); setVer(null); }} className={`w-full rounded-lg px-3 py-2 text-start text-[14px] ${k === key ? "bg-primary-soft font-semibold text-ink" : "text-muted hover:bg-surface-2"}`}>{name(k)}</button></li>
            ))}
            {v.perspective === "carrier" && !visibleKeys.some((k) => k !== "platform") ? <li className="px-3 text-[13px] text-muted">{L("بتشتغل بشروط سُفرة. تقدر تعمل شروطك.", "You work under Sufra's terms. You can publish your own.")}</li> : null}
          </ul>
          {canEdit ? <div className="border-t border-line p-3"><Button size="sm" block icon={<Plus />} onClick={() => setEditing(true)}>{L("نسخة جديدة", "New version")}</Button></div> : null}
        </Card>
        {t ? <TermsView v={v} t={t} versions={versions} onVersion={setVer} /> : <EmptyState icon={<FileSignature />} title={L("مفيش شروط", "No terms")} />}
      </div>
      <Disputes v={v} />
      {editing ? <TermsEditor v={v} base={t ? tdata(t) : defaultTerms()} carrierId={key === "platform" ? null : key} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

function TermsView({ v, t, versions, onVersion }: { v: LgxView; t: LgxDoc; versions: LgxDoc[]; onVersion: (id: string) => void }) {
  const { L, lang } = useT();
  const { loc, money, time } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const x = tdata(t);
  const platform = v.terms.find((p) => p.status === "published" && !tdata(p).carrierId);
  const problems = platform && x.carrierId ? termsProblems(x, tdata(platform)) : [];
  const accepted = v.acceptances.filter((a) => (a.data as unknown as AcceptanceData).termsId === t.id);
  const me: PartyRef | null = v.perspective === "restaurant" && v.partyId ? { kind: "restaurant", id: v.partyId, name: L("مطعمي", "My restaurant") }
    : v.perspective === "supplier" && v.partyId ? { kind: "supplier", id: v.partyId, name: v.suppliers.find((s) => s.id === v.partyId)?.name }
      : v.perspective === "carrier" && v.myCarrierIds[0] ? { kind: "carrier", id: v.myCarrierIds[0], name: cdata(v.carrierById.get(v.myCarrierIds[0])!).name.ar } : null;
  const mine = me ? accepted.find((a) => (a.data as unknown as AcceptanceData).party.id === me.id) : null;
  const [agree, setAgree] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  // a worked example: freight 1,000 EGP, 75 minutes late
  const ex = latePenalty(75, major(1000), x.late);

  return (
    <Card className="min-w-0">
      <CardHeader title={`${loc(x.title)} · v${x.version}`} subtitle={L(`سارية من ${x.effectiveFrom}`, `Effective ${x.effectiveFrom}`)}
        action={<Select size="sm" aria-label={L("النسخة", "Version")} value={t.id} onChange={(e) => onVersion(e.target.value)} options={versions.map((vv) => ({ value: vv.id, label: `v${tdata(vv).version} · ${vv.status}` }))} />} />
      <div className="space-y-4 px-5 pb-5">
        {problems.length ? <div className="rounded-xl bg-warn-soft p-3 text-[13.5px] text-ink">{problems.map((p, i) => <div key={i}>• {loc(p)}</div>)}</div> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="mb-1 font-semibold text-ink">{L("مواعيد الخدمة (SLA)", "Service levels (SLA)")}</h3>
            <Row k={L("سماحية الاستلام / التسليم", "Pickup / delivery grace")} v={`${x.sla.pickupGraceMin}′ / ${x.sla.deliveryGraceMin}′`} />
            <Row k={L("مدة تقديم الشكوى", "Claim window")} v={`${x.sla.claimWindowHours} ${L("ساعة", "h")}`} />
            <Row k={L("مهلة الرد على الشكوى", "Dispute reply deadline")} v={`${x.sla.disputeResponseHours} ${L("ساعة", "h")}`} />
            {(Object.keys(x.slaTiers) as (keyof TermsData["slaTiers"])[]).map((k) => <Row key={k} className="ps-3 text-[13px]" k={k} v={x.slaTiers[k].deliveryMin ? `${x.slaTiers[k].pickupMin}′ → ${x.slaTiers[k].deliveryMin}′` : L("حسب الميعاد", "by window")} />)}
          </div>
          <div>
            <h3 className="mb-1 font-semibold text-ink">{L("سلم غرامة التأخير", "Late penalty ladder")}</h3>
            <ol className="space-y-1 text-[14px]">{x.late.tiers.map((tier, i) => <li key={i} className="flex items-center gap-2"><span className="num grid size-5 place-items-center rounded-full bg-surface-2 text-[11px]">{i + 1}</span>{tierLabel(tier, lang)}</li>)}</ol>
            <Row k={L("الحد الأقصى", "Cap")} v={`${x.late.capBpOfFreight / 100}% ${L("من الأجرة", "of freight")} · ${money(x.late.capAbs)}`} />
            <p className="rounded-lg bg-surface-2 p-2 text-[12.5px] text-muted">{L(`مثال: أجرة ١٠٠٠ ج وتأخير ٧٥ دقيقة = ${money(ex.amount)}${ex.capped ? " (وصل للحد)" : ""}`, `Example: freight EGP 1,000, 75 min late = ${money(ex.amount)}${ex.capped ? " (capped)" : ""}`)}</p>
          </div>
          <div>
            <h3 className="mb-1 font-semibold text-ink">{L("التلف والضياع والحرارة", "Damage, loss, temperature")}</h3>
            <Row k={L("تعويض التلف", "Damage liability")} v={`${x.damage.liabilityBp / 100}% · ${x.damage.perKgCap ? `${money(x.damage.perKgCap)}/${L("كجم", "kg")} · ` : ""}${L("حد", "max")} ${money(x.damage.maxPerShipment)}`} />
            <Row k={L("الضياع", "Loss")} v={`${x.loss.basis === "declared" ? L("القيمة المعلنة", "declared value") : L("بالكيلو", "per kg")} · ${money(x.loss.maxPerShipment)}`} />
            <Row k={L("حد المبرد / المجمد", "Chilled / frozen limit")} v={`${x.temperature.chilledMaxC}° / ${x.temperature.frozenMaxC}°`} />
            <Row k={L("الانتظار", "Waiting")} v={`${x.waiting.freeMin}′ ${L("مجاناً، بعدها", "free, then")} ${money(x.waiting.perMin)}/${L("د", "min")}`} />
            <Row k={L("عدم الحضور", "No-show")} v={`${L("ناقل", "carrier")} ${money(x.noShow.carrier)} · ${L("مورد", "supplier")} ${money(x.noShow.supplier)} · ${L("مطعم", "restaurant")} ${money(x.noShow.restaurant)}`} />
            <Row k={L("قوة قاهرة", "Force majeure")} v={`${x.forceMajeure.events.map(loc).join("، ")} (${L("حد", "max")} ${x.forceMajeure.maxHours}${L("س", "h")})`} />
            <Row k={L("التنازل", "Waivers")} v={L(`المتضرر لحد ${money(x.waivers.byVictimUpTo)}`, `By the victim up to ${money(x.waivers.byVictimUpTo)}`)} />
          </div>
          <div>
            <h3 className="mb-1 flex items-center gap-1.5 font-semibold text-ink"><Scale className="size-4" />{L("مين المسؤول", "Who is responsible")}</h3>
            <table className="w-full text-[13px]"><tbody>{LIABILITY_EVENTS.map((e) => <tr key={e} className="border-t border-line"><td className="py-1">{loc(EVENT_LABEL[e])}</td><td className="text-end"><Badge size="sm" tone={x.responsibility[e] === "carrier" ? "info" : x.responsibility[e] === "supplier" ? "brass" : "neutral"}>{loc(PARTY_LABEL[x.responsibility[e]])}</Badge></td></tr>)}</tbody></table>
          </div>
        </div>
        <div>
          <h3 className="mb-1 font-semibold text-ink">{L("البنود", "Clauses")}</h3>
          <ol className="list-decimal space-y-1 ps-5 text-[14px]">{x.clauses.map((c, i) => <li key={i}>{loc(c)}</li>)}</ol>
        </div>
        <div className="rounded-xl border border-line p-3">
          <h3 className="mb-1 font-semibold text-ink">{L("الموافقات على النسخة دي", "Acceptances of this version")} <span className="num text-muted">({accepted.length})</span></h3>
          <ul className="max-h-40 space-y-0.5 overflow-y-auto text-[13px]">{accepted.map((a) => { const y = a.data as unknown as AcceptanceData; return <li key={a.id} className="flex flex-wrap justify-between gap-2"><span>{loc(PARTY_LABEL[y.party.kind])}: {y.party.name} · {y.by.name}</span><span className="tabular-nums text-muted">{y.method === "signature" ? "✍︎" : "☑︎"} {time(y.at)} · {y.textHash.slice(0, 8)}</span></li>; })}</ul>
          {me && t.status === "published" && x.requiredFrom.includes(me.kind) ? (
            mine ? <p className="mt-2 text-[13px] text-ok">{L("وافقت على النسخة دي.", "You accepted this version.")}</p> : (
              <div className="mt-3 space-y-2">
                <label className="flex items-start gap-2 text-[14px]"><input type="checkbox" className="mt-1 size-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{L("قريت الشروط وموافق عليها", "I have read and accept these terms")}</label>
                <SignaturePad height={110} onChange={setSig} />
                <Button disabled={!agree} onClick={async () => { await acceptTerms(db, t, me, actor, sig ? "signature" : "checkbox", sig); toast({ title: L("اتسجلت موافقتك بالوقت", "Acceptance recorded with time"), tone: "success" }); }}>{L("وافق", "Accept")}</Button>
              </div>
            )
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function TermsEditor({ v, base, carrierId, onClose }: { v: LgxView; base: TermsData; carrierId: string | null; onClose: () => void }) {
  const { L, lang } = useT();
  const { loc } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [t, setT] = useState<TermsData>(() => ({ ...base, carrierId, owner: carrierId ? { kind: "carrier", id: carrierId, name: cdata(v.carrierById.get(carrierId)!).name.ar } : null, effectiveFrom: new Date().toISOString().slice(0, 10) }));
  const egp = (u: number) => String(u / UNITS_PER_MAJOR);
  const setTier = (i: number, p: Partial<LateTier>) => setT((x) => ({ ...x, late: { ...x.late, tiers: x.late.tiers.map((tt, j) => (j === i ? { ...tt, ...p } : tt)) } }));
  const platform = v.terms.find((p) => p.status === "published" && !tdata(p).carrierId);
  const problems = platform && carrierId ? termsProblems(t, tdata(platform)) : [];
  const nums = (f: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n)) f(n); };
  return (
    <Dialog open onClose={onClose} size="xl" title={L("نسخة جديدة من الشروط", "New terms version")} description={L("النشر بيقفل النسخة القديمة، وكل الأطراف لازم توافق تاني قبل الحجز.", "Publishing retires the old version; every party must accept again before booking.")}
      footer={<><Button variant="ghost" onClick={onClose}>{L("إلغاء", "Cancel")}</Button><Button onClick={async () => { const row = await publishTerms(db, t, actor); toast({ title: L(`اتنشرت v${tdata(row).version}`, `Published v${tdata(row).version}`), tone: "success" }); onClose(); }}>{L("انشر", "Publish")}</Button></>}>
      <div className="space-y-4">
        {problems.length ? <div className="rounded-xl bg-warn-soft p-3 text-[13.5px]">{problems.map((p, i) => <div key={i}>• {loc(p)}</div>)}</div> : null}
        <div className="grid gap-3 md:grid-cols-3">
          <Input label={L("سماحية التسليم (دقيقة)", "Delivery grace (min)")} inputMode="numeric" value={String(t.sla.deliveryGraceMin)} onChange={nums((n) => setT((x) => ({ ...x, sla: { ...x.sla, deliveryGraceMin: n } })))} />
          <Input label={L("مدة الشكوى (ساعة)", "Claim window (h)")} inputMode="numeric" value={String(t.sla.claimWindowHours)} onChange={nums((n) => setT((x) => ({ ...x, sla: { ...x.sla, claimWindowHours: n } })))} />
          <Input label={L("حد المبرد °م", "Chilled limit °C")} inputMode="decimal" value={String(t.temperature.chilledMaxC)} onChange={nums((n) => setT((x) => ({ ...x, temperature: { ...x.temperature, chilledMaxC: n } })))} />
          <Input label={L("حد الغرامة ٪ من الأجرة", "Penalty cap % of freight")} inputMode="decimal" value={String(t.late.capBpOfFreight / 100)} onChange={nums((n) => setT((x) => ({ ...x, late: { ...x.late, capBpOfFreight: Math.round(n * 100) } })))} />
          <Input label={L("حد الغرامة (ج)", "Penalty cap (EGP)")} inputMode="decimal" value={egp(t.late.capAbs)} onChange={nums((n) => setT((x) => ({ ...x, late: { ...x.late, capAbs: major(n) } })))} />
          <Input label={L("تعويض التلف ٪", "Damage liability %")} inputMode="decimal" value={String(t.damage.liabilityBp / 100)} onChange={nums((n) => setT((x) => ({ ...x, damage: { ...x.damage, liabilityBp: Math.round(n * 100) } })))} />
        </div>
        <div>
          <h3 className="mb-2 font-semibold text-ink">{L("سلم التأخير", "Late ladder")}</h3>
          {t.late.tiers.map((tier, i) => (
            <div key={i} className="mb-2 grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
              <Input label={L("بعد (دقيقة)", "After (min)")} inputMode="numeric" value={String(tier.afterMin)} onChange={nums((n) => setTier(i, { afterMin: n }))} />
              <Select label={L("النوع", "Kind")} value={tier.kind} onChange={(e) => setTier(i, { kind: e.target.value as LateTier["kind"] })} options={[{ value: "per_min", label: L("للدقيقة", "per minute") }, { value: "per_hour", label: L("للساعة", "per hour") }, { value: "fixed", label: L("مبلغ ثابت", "fixed") }, { value: "pct", label: L("٪ من الأجرة", "% of freight") }]} />
              <Input label={tier.kind === "pct" ? "%" : L("ج", "EGP")} inputMode="decimal" value={tier.kind === "pct" ? String(tier.value / 100) : egp(tier.value)} onChange={nums((n) => setTier(i, { value: tier.kind === "pct" ? Math.round(n * 100) : major(n) }))} />
              <Button variant="ghost" size="sm" aria-label={L("امسح", "Remove")} icon={<Trash2 />} onClick={() => setT((x) => ({ ...x, late: { ...x.late, tiers: x.late.tiers.filter((_, j) => j !== i) } }))} />
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => setT((x) => ({ ...x, late: { ...x.late, tiers: [...x.late.tiers, { afterMin: (x.late.tiers.at(-1)?.afterMin ?? 0) + 60, kind: "per_min", value: major(1) }] } }))}>{L("درجة", "Tier")}</Button>
          <p className="mt-1 text-[12.5px] text-muted">{t.late.tiers.map((x) => tierLabel(x, lang)).join(" · ")}</p>
        </div>
        <div>
          <h3 className="mb-2 font-semibold text-ink">{L("مين المسؤول", "Responsibility")}</h3>
          <div className="grid gap-2 md:grid-cols-2">
            {LIABILITY_EVENTS.map((e) => <Select key={e} label={loc(EVENT_LABEL[e])} value={t.responsibility[e]} onChange={(ev) => setT((x) => ({ ...x, responsibility: { ...x.responsibility, [e]: ev.target.value as PartyKind } }))} options={(["carrier", "supplier", "restaurant", "platform"] as PartyKind[]).map((k) => ({ value: k, label: loc(PARTY_LABEL[k]) }))} />)}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function Disputes({ v }: { v: LgxView }) {
  const { L } = useT();
  const { money, time, loc } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [sel, setSel] = useState<LgxDoc | null>(null);
  const [msg, setMsg] = useState("");
  const [amount, setAmount] = useState("");
  const [liable, setLiable] = useState<PartyKind>("carrier");
  const now = Date.now();
  const myKind: PartyKind | null = v.perspective === "platform" ? "platform" : v.perspective as PartyKind;
  const S: Record<string, [string, string, "warn" | "info" | "ok" | "neutral"]> = { open: ["مفتوحة", "Open", "warn"], awaiting_response: ["مستنية رد", "Awaiting reply", "warn"], under_review: ["تحت المراجعة", "Under review", "info"], decided: ["اتحكمت", "Decided", "info"], settled: ["اتسوت", "Settled", "ok"], withdrawn: ["اتسحبت", "Withdrawn", "neutral"] };
  const x = sel ? ddata(sel) : null;
  return (
    <Card>
      <CardHeader icon={<Gavel />} title={L("الشكاوى", "Disputes")} subtitle={L("سجل الحرارة والمسار بيتضافوا تلقائي. القرار بيعمل قيد في المحافظ.", "Temperature log and trail are attached automatically. A decision books an entry in the wallets.")} />
      <ul className="divide-y divide-line px-4 pb-3">
        {v.disputes.map((d) => {
          const y = ddata(d);
          const s = S[d.status] ?? [d.status, d.status, "neutral"];
          return (
            <li key={d.id}>
              <button type="button" onClick={() => { setSel(d); setAmount(String(y.proposed / UNITS_PER_MAJOR)); setLiable(y.against.kind); }} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-3 text-start">
                <span className="num font-semibold text-ink">{d.code}</span>
                <span className="num text-muted">{y.shipmentCode}</span>
                <span className="min-w-0 flex-1 truncate">{y.openedBy.name} ← {y.against.name}</span>
                <span className="num">{money(y.claim)}</span>
                {silenceAccepts(d, now, v.settings) ? <Badge size="sm" tone="danger">{L("فات ميعاد الرد", "Reply overdue")}</Badge> : null}
                <Badge size="sm" tone={s[2]}>{L(s[0], s[1])}</Badge>
              </button>
            </li>
          );
        })}
        {!v.disputes.length ? <li className="py-6 text-center text-muted">{L("مفيش شكاوى.", "No disputes.")}</li> : null}
      </ul>
      {sel && x ? (
        <Dialog open onClose={() => setSel(null)} size="lg" title={`${sel.code} · ${x.shipmentCode}`} description={`${x.openedBy.name} ← ${x.against.name}`}>
          <div className="space-y-3">
            <Row k={L("المطلوب", "Claimed")} v={money(x.claim)} />
            <Row k={L("المقترح حسب الشروط", "Proposed by the terms")} v={money(x.proposed)} />
            <Row k={L("ميعاد الرد", "Reply due")} v={time(x.responseDueAt)} />
            {x.decision ? <Row k={L("القرار", "Decision")} v={`${loc(PARTY_LABEL[x.decision.liable])} · ${money(x.decision.amount)} — ${x.decision.note}`} /> : null}
            <div className="space-y-2">
              {x.evidence.map((e, i) => (
                <div key={i} className="rounded-lg border border-line p-2 text-[13px]">
                  <div className="font-semibold">{e.kind} · {e.by}</div>
                  {e.note ? <div>{e.note}</div> : null}
                  {e.kind === "temperature_log" && e.values ? <TempChart temps={e.values.map((y) => ({ at: y.at, c: Number(y.v), by: "" }))} limit={5} /> : null}
                  {e.kind === "gps_trail" && e.values ? <div className="tabular-nums text-muted">{e.values.length} {L("نقطة GPS", "GPS points")}</div> : null}
                </div>
              ))}
            </div>
            <ul className="space-y-2">
              {x.messages.map((m, i) => <li key={i} className={`rounded-xl p-2.5 text-[14px] ${m.party === "carrier" ? "bg-info-soft" : "bg-surface-2"}`}><div className="text-[12px] text-muted">{m.by} · {loc(PARTY_LABEL[m.party])} · {time(m.at)}</div>{m.text}</li>)}
            </ul>
            {!x.decision && myKind ? (
              <div className="flex gap-2">
                <Input aria-label={L("رسالة", "Message")} wrapClassName="flex-1" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={L("اكتب ردك…", "Write a reply…")} />
                <Button icon={<MessageSquare />} disabled={!msg.trim()} onClick={async () => { const row = await disputeMessage(db, sel.id, myKind, actor.name, msg); setSel(row); setMsg(""); }}>{L("ابعت", "Send")}</Button>
              </div>
            ) : null}
            {!x.decision && v.perspective === "platform" ? (
              <div className="grid gap-2 rounded-xl border border-line p-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
                <Select label={L("المسؤول", "Liable")} value={liable} onChange={(e) => setLiable(e.target.value as PartyKind)} options={(["carrier", "supplier", "restaurant"] as PartyKind[]).map((k) => ({ value: k, label: loc(PARTY_LABEL[k]) }))} />
                <Input label={L("المبلغ (ج)", "Amount (EGP)")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <Button onClick={async () => { await decideDispute(db, sel.id, { liable, amount: major(Number(amount) || 0), note: msg || L("قرار المنصة", "Platform decision") }, actor); toast({ title: L("اتحكمت والقيد اتسجل", "Decided and booked"), tone: "success" }); setSel(null); }}>{L("احكم", "Decide")}</Button>
              </div>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </Card>
  );
}

