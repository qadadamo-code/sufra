import { useMemo, useState } from "react";
import { Ban, Grid3x3, PlayCircle, RotateCcw, ShieldCheck, Star, Truck } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, DataTable, Dialog, HoldToConfirm, KpiStrip, Textarea, useToast, type DataColumn } from "@/ui";
import { VEHICLES, type CarrierData, type CarrierKind, type LgxDoc } from "@/data/logisticsTypes";
import { coverageMatrix, GOVERNORATES, endLabel } from "../lib/zones";
import { grade } from "../lib/scorecard";
import { partnerHooks, partnerStanding } from "../lib/partners";
import { cdata, reinstateCarrier, runAutoSuspend, suspendCarrier } from "../ops";
import { Row, useFmt } from "../ui";
import { useActor } from "./ShipmentsPage";
import type { LgxView } from "../useLgx";

const KIND: Record<CarrierKind, [string, string]> = {
  national: ["شحن على مستوى الجمهورية", "National"], last_mile: ["توصيل داخل المدن", "Last mile"], chilled: ["نقل مبرد", "Cold chain"], trucking: ["نقل ثقيل", "Trucking"],
  customer_delivery: ["توصيل طلبات العملاء", "Customer delivery"], independent: ["طيار مستقل", "Independent rider"], supplier_fleet: ["عربيات مورد", "Supplier fleet"],
};
const STATUS_TONE: Record<string, "ok" | "warn" | "danger" | "neutral" | "info"> = { active: "ok", probation: "warn", suspended: "danger", rejected: "danger", applied: "info", under_review: "info" };
const STATUS_L: Record<string, [string, string]> = { active: ["شغالة", "Active"], probation: ["تحت التجربة", "Probation"], suspended: ["موقوفة", "Suspended"], rejected: ["مرفوضة", "Rejected"], applied: ["قدمت", "Applied"], under_review: ["تحت المراجعة", "Under review"] };

export default function CarriersPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { loc, money } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [kind, setKind] = useState<CarrierKind | "all">("all");
  const [sel, setSel] = useState<LgxDoc | null>(v.perspective === "carrier" ? v.carriers[0] ?? null : null);
  const list = useMemo(() => v.carriers.filter((c) => kind === "all" || cdata(c).kind === kind), [v.carriers, kind]);
  const isPlatform = v.perspective === "platform";
  const sc = (c: LgxDoc) => v.cards.get(c.id);

  const cols: DataColumn<LgxDoc>[] = [
    { key: "name", header: L("الشركة", "Carrier"), cell: (c) => <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-full" style={{ background: cdata(c).color }} /><span className="font-semibold text-ink">{loc(cdata(c).name)}</span></span> },
    { key: "kind", header: L("النوع", "Type"), cell: (c) => L(KIND[cdata(c).kind][0], KIND[cdata(c).kind][1]), hideBelow: "md" },
    { key: "fleet", header: L("العربيات", "Vehicles"), cell: (c) => <span className="num">{cdata(c).vehicles.reduce((a, x) => a + x.count, 0)}</span>, align: "end", hideBelow: "lg" },
    { key: "ontime", header: L("في الميعاد", "On time"), cell: (c) => <span className="num">{sc(c)?.shipments ? `${sc(c)!.onTimePct}%` : "—"}</span>, align: "end" },
    { key: "rating", header: L("التقييم", "Rating"), cell: (c) => <span className="num"><Star className="me-0.5 inline size-3.5 text-brass" />{cdata(c).rating.toFixed(1)}</span>, align: "end", hideBelow: "md" },
    { key: "grade", header: L("الدرجة", "Grade"), cell: (c) => { const g = sc(c) ? grade(sc(c)!) : "new"; return <Badge size="sm" tone={g === "A" ? "ok" : g === "B" ? "info" : g === "new" ? "neutral" : "warn"}>{g === "new" ? L("جديدة", "New") : g}</Badge>; }, align: "center" },
    { key: "status", header: L("الحالة", "Status"), cell: (c) => { const st = partnerStanding(c); const k = st.suspended ? "suspended" : c.status; return <Badge size="sm" dot tone={STATUS_TONE[k] ?? "neutral"}>{L(STATUS_L[k]?.[0] ?? k, STATUS_L[k]?.[1] ?? k)}{st.tier ? ` · ${st.tier}` : ""}</Badge>; } },
  ];
  const active = v.carriers.filter((c) => c.status === "active").length;
  const kinds = [...new Set(v.carriers.map((c) => cdata(c).kind))];

  return (
    <div className="space-y-4">
      {v.perspective !== "carrier" ? (
        <KpiStrip cols={4} items={[
          { key: "n", label: L("شركات وطيارين", "Carriers & riders"), value: v.carriers.filter((c) => cdata(c).kind !== "supplier_fleet").length, icon: <Truck /> },
          { key: "a", label: L("شغالين", "Active"), value: active, tone: "ok" },
          { key: "p", label: L("تحت التجربة", "On probation"), value: v.carriers.filter((c) => c.status === "probation").length, tone: "warn" },
          { key: "s", label: L("موقوفين", "Suspended"), value: v.carriers.filter((c) => partnerStanding(c).suspended).length, tone: "danger" },
        ]} />
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant={kind === "all" ? "secondary" : "ghost"} aria-pressed={kind === "all"} onClick={() => setKind("all")}>{L("الكل", "All")}</Button>
        {kinds.map((k) => <Button key={k} size="sm" variant={kind === k ? "secondary" : "ghost"} aria-pressed={kind === k} onClick={() => setKind(k)}>{L(KIND[k][0], KIND[k][1])}</Button>)}
        {isPlatform ? (
          <Button size="sm" variant="ghost" icon={<PlayCircle />} className="ms-auto" onClick={async () => { const ids = await runAutoSuspend(db, v.carriers, v.cards, v.settings, actor); toast({ title: ids.length ? L(`اتوقف ${ids.length}`, `${ids.length} suspended`) : L("كله فوق الحدود", "Everyone is above the thresholds"), tone: ids.length ? "warn" : "success" }); }}>{L("طبّق قواعد الإيقاف", "Run auto-suspend")}</Button>
        ) : null}
        {!partnerHooks() && isPlatform ? <span className="text-[12.5px] text-muted">{L("التقديم والتوثيق مع فريق الشركاء", "Applications and KYC are with the Partners team")}</span> : null}
      </div>
      <DataTable columns={cols} rows={list} rowKey={(c) => c.id} onRowClick={setSel} selectedKey={sel?.id} rowTone={(c) => (partnerStanding(c).suspended ? "danger" : null)}
        renderCard={(c) => <div className="flex items-center justify-between gap-2"><span className="font-semibold">{loc(cdata(c).name)}</span><span className="num text-[13px] text-muted">{sc(c)?.shipments ? `${sc(c)!.onTimePct}%` : "—"} · ★{cdata(c).rating.toFixed(1)}</span></div>} />
      {sel ? <CarrierDetail v={v} c={sel} onClose={() => setSel(null)} money={money} /> : null}
    </div>
  );
}

function CarrierDetail({ v, c, onClose, money }: { v: LgxView; c: LgxDoc; onClose: () => void; money: (u: number) => string }) {
  const { L, lang } = useT();
  const { loc } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const d: CarrierData = cdata(c);
  const sc = v.cards.get(c.id);
  const mx = coverageMatrix(d, v.zones);
  const [note, setNote] = useState("");
  const st = partnerStanding(c);
  const isPlatform = v.perspective === "platform";
  const SURCH: Record<string, [string, string]> = { night: ["ليل", "Night"], chilled: ["تبريد", "Chilled"], urgent: ["مستعجل", "Urgent"], waiting: ["انتظار", "Waiting"], weekend: ["الجمعة", "Friday"], fuel: ["وقود", "Fuel"] };
  return (
    <Dialog open onClose={onClose} variant="sheet-end" size="xl" title={loc(d.name)} description={`${d.legalName} · ${L(KIND[d.kind][0], KIND[d.kind][1])}`}>
      <div className="space-y-4">
        {sc ? (
          <KpiStrip cols={4} items={[
            { key: "s", label: L("شحنات (الفترة)", "Shipments (period)"), value: sc.shipments },
            { key: "o", label: L("في الميعاد", "On time"), value: sc.shipments ? `${sc.onTimePct}%` : "—", tone: sc.shipments && sc.onTimePct < Number(v.settings["carriers.suspendOnTimePct"]) ? "danger" : "ok" },
            { key: "d", label: L("تلف", "Damage"), value: `${(sc.damageBp / 100).toFixed(1)}%`, tone: sc.damageBp > Number(v.settings["carriers.suspendDamageBp"]) ? "danger" : "neutral" },
            { key: "c", label: L("شكاوى عليها", "Claims against"), value: money(sc.claimsAgainst), hint: L(`${sc.claims} شكوى · ${sc.tempBreaks} كسر حرارة`, `${sc.claims} claims · ${sc.tempBreaks} temperature breaks`) },
          ]} />
        ) : null}
        <Card className="min-w-0">
          <CardHeader icon={<Grid3x3 />} title={L("التغطية: من → إلى", "Coverage: from → to")} subtitle={L("السعر الأساسي للمشوار ومدته بالساعات", "Base price per trip and hours")} />
          <div className="overflow-x-auto px-4 pb-4">
            <table className="w-full min-w-[560px] text-[12.5px]">
              <thead><tr><th className="p-1 text-start text-muted">{L("من \\ إلى", "From \\ to")}</th>{mx.govs.map((g) => <th key={g} className="p-1 font-medium text-muted">{loc(GOVERNORATES[g])}</th>)}</tr></thead>
              <tbody>{mx.govs.map((f) => (
                <tr key={f} className="border-t border-line">
                  <th className="p-1 text-start font-medium">{loc(GOVERNORATES[f])}</th>
                  {mx.govs.map((t) => { const l = mx.cell(f, t); return <td key={t} className={`num p-1 text-center ${l ? "bg-ok-soft text-ink" : "text-muted"}`}>{l ? `${money(l.base)} · ${l.etaHours}h` : "—"}</td>; })}
                </tr>
              ))}</tbody>
            </table>
            <p className="mt-2 text-[12px] text-muted">{d.lanes.map((l) => `${loc(endLabel(l.from, v.zones))} → ${loc(endLabel(l.to, v.zones))}`).join(" · ")}</p>
          </div>
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-4">
            <h3 className="mb-2 font-semibold text-ink">{L("العربيات وكارت الأسعار", "Vehicles & price card")}</h3>
            <table className="w-full text-[13px]">
              <thead className="text-muted"><tr><th className="text-start font-medium">{L("العربية", "Vehicle")}</th><th className="text-end font-medium">{L("عدد", "Qty")}</th><th className="text-end font-medium">{L("أساسي", "Base")}</th><th className="text-end font-medium">{L("للكيلو متر", "/km")}</th><th className="text-end font-medium">{L("للكيلو", "/kg")}</th></tr></thead>
              <tbody>{d.vehicles.map((x) => <tr key={x.type} className="border-t border-line"><td className="py-1">{x.type} <span className="text-muted">({VEHICLES[x.type].kg} {L("كجم", "kg")})</span></td><td className="num text-end">{x.count}</td><td className="num text-end">{money(x.base)}</td><td className="num text-end">{money(x.perKm)}</td><td className="num text-end">{money(x.perKg)}</td></tr>)}</tbody>
            </table>
            <p className="mt-2 text-[13px] text-muted">{L("لكل نقطة زيادة", "Per extra drop")} {money(d.pricing.perDrop)} · {d.pricing.surcharges.map((s) => `${L(SURCH[s.key][0], SURCH[s.key][1])} ${s.kind === "pct" ? `${s.value / 100}%` : s.kind === "per_min" ? `${money(s.value)}/${L("د", "min")}` : money(s.value)}`).join(" · ")}</p>
          </Card>
          <Card className="p-4">
            <h3 className="mb-2 font-semibold text-ink">{L("الخدمات", "Services")}</h3>
            <Row k={L("تحصيل عند الاستلام", "Cash on delivery")} v={d.cod.supported ? `${d.cod.feeBp / 100}% · ${L("توريد خلال", "remit in")} ${d.cod.remitDays} ${L("يوم", "d")}` : L("لأ", "No")} />
            <Row k={L("تأمين", "Insurance")} v={d.insurance.offered ? `${d.insurance.feeBp / 100}% ${L("لحد", "up to")} ${money(d.insurance.maxValue)}` : L("لأ", "No")} />
            {d.customerDelivery ? <Row k={L("طلب العميل", "Customer order")} v={`${money(d.customerDelivery.perOrder)} + ${money(d.customerDelivery.perKm)}/${L("كم", "km")} · ${d.customerDelivery.deliverySlaMin}′`} /> : null}
            <Row k={L("السواقين", "Drivers")} v={d.drivers.length || "—"} />
            <Row k={L("المستندات", "Documents")} v={<span className="flex flex-wrap justify-end gap-1">{d.docs.map((x) => <Badge key={x.key} size="sm" tone={x.status === "verified" ? "ok" : x.status === "expired" || x.status === "rejected" ? "danger" : "warn"}>{x.key}</Badge>)}</span>} />
            <Row k={L("فريق الشركاء", "Partners standing")} v={`${st.status}${st.tier ? ` · ${st.tier}` : ""}`} />
            {d.probationUntil ? <Row k={L("التجربة لحد", "Probation until")} v={d.probationUntil} /> : null}
          </Card>
        </div>
        {isPlatform ? (
          <Card className="space-y-3 p-4">
            <h3 className="flex items-center gap-1.5 font-semibold text-ink"><ShieldCheck className="size-4" />{L("الإيقاف", "Suspension")}</h3>
            {d.suspension ? <p className="text-[14px] text-danger">{L("موقوفة:", "Suspended:")} {d.suspension.reason} ({d.suspension.auto ? L("تلقائي", "automatic") : d.suspension.by})</p> : null}
            <Textarea label={L("السبب / ملاحظة", "Reason / note")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            {st.suspended || c.status === "suspended" ? (
              <Button variant="secondary" icon={<RotateCcw />} disabled={!note.trim()} onClick={async () => { await reinstateCarrier(db, c, note, actor); toast({ title: L("رجعت تشتغل", "Reinstated"), tone: "success" }); onClose(); }}>{L("رجّعها", "Reinstate")}</Button>
            ) : (
              <HoldToConfirm icon={<Ban />} disabled={!note.trim()} onConfirm={async () => { const r = await suspendCarrier(db, c, { ar: note, en: note }, false, actor); toast({ title: r === "warned" ? L("اتسجّل إنذار (سياسة الشركاء)", "Warning recorded (Partners policy)") : L("اتوقفت", "Suspended"), tone: "warn" }); onClose(); }} holdingLabel={L("استمر…", "Keep holding…")}>{L("اضغط مطوّل للإيقاف", "Hold to suspend")}</HoldToConfirm>
            )}
            <p className="text-[12.5px] text-muted">{lang === "ar" ? "الإيقاف بيتبعت لفريق الشركاء لو موصّل، والشركة مش بتطلع في العروض لحد ما ترجع." : "Suspension goes to the Partners team when connected; the carrier stops quoting until reinstated."}</p>
          </Card>
        ) : null}
      </div>
    </Dialog>
  );
}
