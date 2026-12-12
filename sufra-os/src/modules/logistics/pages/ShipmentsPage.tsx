import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Boxes, ExternalLink, Gavel, PackageCheck, ShieldAlert, Snowflake, Thermometer, Undo2 } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { major } from "@/lib/money";
import { Badge, Button, Card, DataTable, Dialog, FilterBar, Input, Select, Textarea, useToast, type DataColumn } from "@/ui";
import type { DisputeReason, LgxDoc, LiabilityEvent, ShipmentData, ShipmentStatus } from "@/data/logisticsTypes";
import { ACTIVE, FINISHED, STATUS_LABEL, isChilled, nextStates, moveProblem, problemText } from "../lib/lifecycle";
import { EVENT_LABEL, PARTY_LABEL, defaultTerms, shipmentCharges } from "../lib/terms";
import { ENTRY_LABEL } from "../lib/billing";
import { MODE_LABEL } from "../lib/modes";
import { claimForceMajeure, closeShipment, decideForceMajeure, edata, LgxError, moveShipment, openDispute, sdata, tdata, termsFor, waiveCharge, type Actor } from "../ops";
import { Row, ShipMap, StatusBadge, TempChart, Timeline, useFmt } from "../ui";
import type { LgxView } from "../useLgx";

type Filter = "active" | "late" | "done" | "issues" | "all";

export function useActor(): Actor {
  const { staff, user } = useSession();
  return { id: staff?.id ?? user?.id ?? null, name: staff?.name ?? user?.email ?? "Sufra" };
}

export default function ShipmentsPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { money, hm, loc } = useFmt();
  const nav = useNavigate();
  const { id } = useParams();
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filter>("active");
  const now = Date.now();
  const isLate = (s: LgxDoc) => {
    const d = sdata(s);
    if (d.deliveredAt) return Date.parse(d.deliveredAt) > Date.parse(d.window.to) + 15 * 60_000;
    return ACTIVE.includes(s.status as ShipmentStatus) && Math.max(now, d.eta ? Date.parse(d.eta) : 0) > Date.parse(d.window.to);
  };
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return v.shipments.filter((s) => {
      const d = sdata(s);
      if (needle && !`${s.code} ${d.supplier.name} ${d.dropoff.name} ${d.driver?.name ?? ""}`.toLowerCase().includes(needle)) return false;
      if (f === "active") return ACTIVE.includes(s.status as ShipmentStatus) || s.status === "draft";
      if (f === "late") return isLate(s);
      if (f === "done") return FINISHED.includes(s.status as ShipmentStatus);
      if (f === "issues") return d.issues.length > 0 || ["failed", "returning", "returned"].includes(s.status);
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.shipments, q, f]);
  const sel = id ? v.shipments.find((s) => s.id === id) ?? null : null;

  const carrierName = (s: LgxDoc) => {
    const d = sdata(s);
    if (d.mode === "restaurant_pickup") return L("المطعم يستلم", "Restaurant pickup");
    const c = s.carrierId ? v.carrierById.get(s.carrierId) : null;
    return c ? loc((c.data as { name: { ar: string; en: string } }).name) : "—";
  };
  const cols: DataColumn<LgxDoc>[] = [
    { key: "code", header: L("الشحنة", "Shipment"), cell: (s) => <span className="num font-semibold text-ink">{s.code}</span>, width: "110px" },
    { key: "route", header: L("من → إلى", "From → to"), cell: (s) => <span className="block max-w-[320px] truncate">{sdata(s).supplier.name} → {sdata(s).dropoff.name}</span> },
    { key: "window", header: L("ميعاد الاستلام", "Window"), cell: (s) => <span className="num">{hm(sdata(s).window.from)}–{hm(sdata(s).window.to)}</span>, hideBelow: "md" },
    { key: "carrier", header: L("الناقل", "Carrier"), cell: (s) => <span className="flex items-center gap-1.5">{isChilled(sdata(s)) ? <Snowflake className="size-3.5 text-info" aria-label={L("مبرد", "Chilled")} /> : null}{carrierName(s)}</span>, hideBelow: "lg" },
    { key: "value", header: L("القيمة", "Value"), cell: (s) => money(sdata(s).value), align: "end", hideBelow: "lg" },
    { key: "freight", header: L("النقل", "Freight"), cell: (s) => (sdata(s).quote ? money(sdata(s).quote!.total) : "—"), align: "end", hideBelow: "xl" },
    { key: "status", header: L("الحالة", "Status"), cell: (s) => <span className="flex items-center gap-1.5"><StatusBadge status={s.status} size="sm" />{isLate(s) ? <Badge tone="danger" size="sm">{L("متأخرة", "Late")}</Badge> : null}</span> },
  ];
  const counts: Record<Filter, number> = {
    active: v.shipments.filter((s) => ACTIVE.includes(s.status as ShipmentStatus) || s.status === "draft").length,
    late: v.shipments.filter(isLate).length,
    done: v.shipments.filter((s) => FINISHED.includes(s.status as ShipmentStatus)).length,
    issues: v.shipments.filter((s) => sdata(s).issues.length > 0 || ["failed", "returning", "returned"].includes(s.status)).length,
    all: v.shipments.length,
  };
  const FILTERS: { k: Filter; l: string }[] = [
    { k: "active", l: L("شغالة", "Active") }, { k: "late", l: L("متأخرة", "Late") }, { k: "issues", l: L("مشاكل", "Issues") }, { k: "done", l: L("خلصت", "Done") }, { k: "all", l: L("الكل", "All") },
  ];

  return (
    <div className="space-y-3">
      <FilterBar search={q} onSearch={setQ} searchPlaceholder={L("دوّر بالكود أو المورد أو الفرع أو السواق", "Search code, supplier, branch or driver")}>
        <div role="group" aria-label={L("فلتر", "Filter")} className="flex flex-wrap gap-1.5">
          {FILTERS.map((x) => (
            <Button key={x.k} size="sm" variant={f === x.k ? "secondary" : "ghost"} aria-pressed={f === x.k} onClick={() => setF(x.k)}>
              {x.l} <span className="num text-muted">{counts[x.k]}</span>
            </Button>
          ))}
        </div>
      </FilterBar>
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(s) => s.id}
        onRowClick={(s) => nav(`/logistics/shipments/${s.id}`)}
        rowTone={(s) => (isLate(s) ? "danger" : s.status === "failed" ? "warn" : null)}
        selectedKey={sel?.id}
        empty={<div className="py-10 text-center text-muted"><Boxes className="mx-auto mb-2 size-6" />{L("مفيش شحنات هنا.", "No shipments here.")}</div>}
        renderCard={(s) => (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2"><span className="num font-semibold">{s.code}</span><StatusBadge status={s.status} size="sm" /></div>
            <div className="truncate text-[14px]">{sdata(s).supplier.name} → {sdata(s).dropoff.name}</div>
            <div className="num text-[13px] text-muted">{hm(sdata(s).window.from)}–{hm(sdata(s).window.to)} · {carrierName(s)}</div>
          </div>
        )}
      />
      {sel ? <ShipmentDetail v={v} s={sel} onClose={() => nav("/logistics/shipments")} /> : null}
    </div>
  );
}

function ShipmentDetail({ v, s, onClose }: { v: LgxView; s: LgxDoc; onClose: () => void }) {
  const { L, lang } = useT();
  const { money, hm, time, loc } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const d = sdata(s);
  const termsDoc = (d.termsId && v.terms.find((t) => t.id === d.termsId)) || termsFor(s.carrierId, v.terms);
  const t = termsDoc ? tdata(termsDoc) : defaultTerms();
  const charges = d.mode === "carrier" && (s.status === "delivered" || s.status === "failed" || s.status === "returned" || s.status === "closed") ? shipmentCharges(d, t, { kind: "carrier", id: s.carrierId ?? "", name: d.quote?.carrierName.ar }, d.quote?.total ?? 0) : [];
  const booked = v.entries.filter((e) => edata(e).shipmentId === s.id);
  const [dispute, setDispute] = useState(false);
  const [busy, setBusy] = useState("");
  const run = async (k: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(k);
    try { await fn(); toast({ title: ok, tone: "success" }); } catch (e) { toast({ title: e instanceof LgxError ? problemText(e.message, lang) : String((e as Error).message), tone: "error" }); } finally { setBusy(""); }
  };
  const isPlatform = v.perspective === "platform";
  const isCarrier = v.perspective === "carrier";
  const myParty = v.perspective === "restaurant" ? "restaurant" : v.perspective === "supplier" ? "supplier" : null;
  const moves = (isPlatform || isCarrier) ? nextStates(s.status as ShipmentStatus, d.mode).filter((x) => !["delivered", "closed", "failed"].includes(x)) : [];
  const limit = t.temperature.chilledMaxC;

  return (
    <Dialog open onClose={onClose} variant="sheet-end" size="xl" title={<span className="num">{s.code}</span>} description={`${d.supplier.name} → ${d.dropoff.name}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={s.status} />
          <Badge tone="neutral">{loc(MODE_LABEL[d.mode])}</Badge>
          {isChilled(d) ? <Badge tone="info" icon={<Snowflake />}>{L("سلسلة تبريد", "Cold chain")}</Badge> : null}
          {d.sourceType === "customer_order" ? <Badge tone="brass">{L("طلب عميل", "Customer order")}</Badge> : null}
          <a href={`/logistics/track/${s.id}`} target="_blank" rel="noopener" className="ms-auto inline-flex items-center gap-1 text-[13.5px] font-semibold text-primary hover:underline"><ExternalLink className="size-4" />{L("صفحة التتبع", "Tracking page")}</a>
        </div>
        <ShipMap rows={[s]} selectedId={s.id} className="h-56" fitKey={s.id} />
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-4">
            <Row k={L("الاستلام من", "Pickup")} v={<span>{d.pickup.name}<span className="block text-[12.5px] text-muted">{d.pickup.address}</span></span>} />
            <Row k={L("التسليم في", "Drop-off")} v={<span>{d.dropoff.name}<span className="block text-[12.5px] text-muted">{d.dropoff.address}</span></span>} />
            <Row k={L("ميعاد الاستلام من المورد", "Pickup window")} v={<span className="num">{hm(d.pickupWindow.from)}–{hm(d.pickupWindow.to)}</span>} />
            <Row k={L("ميعاد التسليم", "Delivery window")} v={<span className="tabular-nums">{time(d.window.from)} – {hm(d.window.to)}</span>} />
            <Row k={L("الوصول المتوقع", "ETA")} v={<span className="num">{d.deliveredAt ? `${L("اتسلمت", "Delivered")} ${hm(d.deliveredAt)}` : hm(d.eta)}</span>} />
            <Row k={L("الناقل", "Carrier")} v={d.quote ? loc(d.quote.carrierName) : d.mode === "self" ? L("عربية المورد", "Supplier's vehicle") : "—"} />
            <Row k={L("السواق", "Driver")} v={d.driver ? `${d.driver.name} · ${d.driver.plate}` : "—"} />
            <Row k={L("كود التسليم", "Delivery code")} v={v.perspective === "restaurant" || isPlatform ? <span className="num tracking-widest">{d.otp}</span> : L("مع المطعم", "With the restaurant")} />
          </Card>
          <Card className="p-4">
            <Row k={L("قيمة البضاعة", "Goods value")} v={money(d.value)} />
            <Row k={L("النقل", "Freight")} v={d.quote ? money(d.quote.total) : "—"} />
            {d.quote ? d.quote.lines.map((l) => <Row key={l.key} className="ps-3 text-[13px]" k={loc(l.label)} v={money(l.amount)} />) : null}
            <Row k={L("مين بيدفع النقل", "Freight paid by")} v={d.payer === "split" ? L("بالنص", "Split") : loc(PARTY_LABEL[d.payer])} />
            <Row k={L("تحصيل عند الاستلام", "Cash on delivery")} v={d.cod ? `${money(d.cod.amount)} · ${d.cod.collected ? L("اتحصّل", "collected") : L("لسه", "pending")}` : "—"} />
            <Row k={L("الشروط", "Terms")} v={termsDoc ? `${loc(t.title)} v${t.version}` : "—"} />
          </Card>
        </div>
        <Card className="p-4">
          <h3 className="mb-2 font-semibold text-ink">{L("الأصناف", "Items")}</h3>
          <table className="w-full text-[14px]">
            <thead className="text-[12.5px] text-muted"><tr><th className="text-start font-medium">{L("الصنف", "Item")}</th><th className="text-end font-medium">{L("المطلوب", "Ordered")}</th><th className="text-end font-medium">{L("اتشال", "Picked")}</th><th className="text-end font-medium">{L("اتسلم", "Received")}</th></tr></thead>
            <tbody>{d.items.map((it, i) => (
              <tr key={i} className="border-t border-line"><td className="py-1.5">{it.name}{it.chilled || it.frozen ? <Snowflake className="ms-1 inline size-3.5 text-info" /> : null}</td><td className="num text-end">{it.qty} {it.unit}</td><td className="num text-end">{it.pickedQty ?? "—"}</td><td className={it.receivedQty !== undefined && it.receivedQty < it.qty ? "num text-end text-danger" : "num text-end"}>{it.receivedQty ?? "—"}</td></tr>
            ))}</tbody>
          </table>
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-4"><h3 className="mb-3 font-semibold text-ink">{L("المراحل", "Timeline")}</h3><Timeline s={d} /></Card>
          <div className="space-y-4">
            {isChilled(d) ? <Card className="p-4"><h3 className="mb-2 flex items-center gap-1.5 font-semibold text-ink"><Thermometer className="size-4" />{L("الحرارة", "Temperature")}</h3><TempChart temps={d.temps} limit={limit} /></Card> : null}
            {d.pod ? (
              <Card className="p-4">
                <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-ink"><PackageCheck className="size-4" />{L("إثبات التسليم", "Proof of delivery")}</h3>
                <Row k={L("استلم", "Received by")} v={d.pod.receivedBy} />
                <Row k={L("الكود", "Code")} v={d.pod.otpOk ? <Badge tone="ok" size="sm">{L("صح", "Matched")}</Badge> : <Badge tone="warn" size="sm">{L("من غير كود", "No code")}</Badge>} />
                <Row k={L("المسافة من العنوان", "Distance from address")} v={d.pod.distanceM != null ? `${d.pod.distanceM} ${L("متر", "m")}` : "—"} />
                {d.pod.tempC != null ? <Row k={L("الحرارة عند التسليم", "Temperature at drop")} v={<span className={d.pod.tempC > limit ? "text-danger" : ""}>{d.pod.tempC}°</span>} /> : null}
                {d.pod.damaged ? <Row k={L("تلف ظاهر", "Visible damage")} v={<Badge tone="danger" size="sm">{L("أيوه", "Yes")}</Badge>} /> : null}
                {d.pod.signature ? <img src={d.pod.signature} alt={L("توقيع المستلم", "Receiver's signature")} className="mt-2 h-16 rounded border border-line bg-white" /> : null}
                {d.pod.photo ? <img src={d.pod.photo} alt={L("صورة التسليم", "Delivery photo")} className="mt-2 max-h-40 rounded border border-line" /> : null}
              </Card>
            ) : null}
            {d.issues.length ? (
              <Card className="p-4">
                <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-ink"><ShieldAlert className="size-4" />{L("مشاكل اتبلغت", "Reported issues")}</h3>
                <ul className="space-y-1.5 text-[14px]">{d.issues.map((x, i) => <li key={i}><span className="num text-muted">{hm(x.at)}</span> · {x.by}: {x.note}</li>)}</ul>
              </Card>
            ) : null}
          </div>
        </div>
        {charges.length || booked.length ? (
          <Card className="p-4">
            <h3 className="mb-2 font-semibold text-ink">{L("الفلوس والغرامات", "Money and penalties")}</h3>
            {booked.map((e) => { const x = edata(e); return <Row key={e.id} k={`${loc(ENTRY_LABEL[x.type])} · ${x.from.name ?? loc(PARTY_LABEL[x.from.kind])} → ${x.to.name ?? loc(PARTY_LABEL[x.to.kind])}`} v={money(e.amount)} />; })}
            {!d.settled && charges.length ? (
              <>
                <p className="mt-3 text-[13px] font-semibold text-warn">{L("غرامات هتتسجل عند القفل حسب الشروط:", "Penalties the terms will book at closing:")}</p>
                {charges.map((c, i) => (
                  <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-[14px]">
                    <span>{loc(c.memo)} <span className="text-muted">({loc(EVENT_LABEL[c.event])})</span></span>
                    <span className="flex items-center gap-2">
                      <span className="num font-semibold">{money(c.amount)}</span>
                      {myParty && c.to.kind === myParty ? <Button size="sm" variant="ghost" icon={<Undo2 />} loading={busy === `w${i}`} onClick={() => run(`w${i}`, () => waiveCharge(db, s.id, c.event as LiabilityEvent, myParty, "goodwill", actor), L("اتنازلت عن الغرامة", "Charge waived"))}>{L("أتنازل", "Waive")}</Button> : null}
                    </span>
                  </div>
                ))}
              </>
            ) : null}
            {d.waivers?.length ? <p className="mt-2 text-[13px] text-muted">{L("تنازلات:", "Waivers:")} {d.waivers.map((w) => `${loc(EVENT_LABEL[w.event])} (${w.by})`).join("، ")}</p> : null}
            {d.forceMajeure ? <p className="mt-2 text-[13px]"><Badge tone={d.forceMajeure.status === "approved" ? "ok" : d.forceMajeure.status === "rejected" ? "danger" : "warn"} size="sm">{L("قوة قاهرة", "Force majeure")}: {d.forceMajeure.status}</Badge> {d.forceMajeure.reason}</p> : null}
          </Card>
        ) : null}
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          {moves.map((to) => {
            const p = moveProblem(s.status as ShipmentStatus, to, d);
            return <Button key={to} size="sm" variant="secondary" disabled={!!p} title={p ? problemText(p, lang) : undefined} loading={busy === to} onClick={() => run(to, () => moveShipment(db, s.id, to, actor), loc(STATUS_LABEL[to]))}>{loc(STATUS_LABEL[to])}</Button>;
          })}
          {isCarrier && ACTIVE.includes(s.status as ShipmentStatus) && !d.forceMajeure ? <Button size="sm" variant="ghost" onClick={() => run("fm", () => claimForceMajeure(db, s.id, L("قفل طريق", "Road closure"), actor), L("اتبعت طلب قوة قاهرة", "Force majeure claimed"))}>{L("أطلب قوة قاهرة", "Claim force majeure")}</Button> : null}
          {isPlatform && d.forceMajeure?.status === "claimed" ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => run("fma", () => decideForceMajeure(db, s.id, true, actor), L("اتقبلت", "Approved"))}>{L("قبول القوة القاهرة", "Approve force majeure")}</Button>
              <Button size="sm" variant="ghost" onClick={() => run("fmr", () => decideForceMajeure(db, s.id, false, actor), L("اترفضت", "Rejected"))}>{L("رفض", "Reject")}</Button>
            </>
          ) : null}
          {isPlatform && ["delivered", "failed", "returned"].includes(s.status) ? <Button size="sm" loading={busy === "close"} onClick={() => run("close", () => closeShipment(db, s.id, { actor, terms: v.terms }), L("اتقفلت والغرامات اتسجلت", "Closed and penalties booked"))}>{L("قفل وتسوية", "Close & settle")}</Button> : null}
          {myParty && ["delivered", "closed", "failed", "returned"].includes(s.status) && s.carrierId ? <Button size="sm" variant="danger-soft" icon={<Gavel />} onClick={() => setDispute(true)}>{L("افتح شكوى", "Open a dispute")}</Button> : null}
        </div>
      </div>
      {dispute && myParty ? <DisputeDialog v={v} s={s} party={myParty} onClose={() => setDispute(false)} /> : null}
    </Dialog>
  );
}

function DisputeDialog({ v, s, party, onClose }: { v: LgxView; s: LgxDoc; party: "restaurant" | "supplier"; onClose: () => void }) {
  const { L } = useT();
  const { loc } = useFmt();
  const db = useDb();
  const { toast } = useToast();
  const d: ShipmentData = sdata(s);
  const [reason, setReason] = useState<DisputeReason>(isChilled(d) ? "temperature" : "damage");
  const [claim, setClaim] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const REASONS: DisputeReason[] = ["late", "damage", "loss", "temperature", "short", "wrong_items", "no_show", "waiting", "other"];
  const RL: Record<DisputeReason, [string, string]> = { late: ["تأخير", "Late"], damage: ["تلف", "Damage"], loss: ["ضياع", "Loss"], temperature: ["حرارة", "Temperature"], short: ["ناقص", "Short"], wrong_items: ["أصناف غلط", "Wrong items"], no_show: ["محدش جه", "No-show"], waiting: ["انتظار", "Waiting"], other: ["حاجة تانية", "Other"] };
  const submit = async () => {
    setBusy(true);
    try {
      const me = party === "restaurant" ? d.restaurant : d.supplier;
      await openDispute(db, s, { reason, claim: major(Number(claim) || 0), openedBy: me, against: { kind: "carrier", id: s.carrierId!, name: d.quote ? loc(d.quote.carrierName) : undefined }, note, evidence: [] }, { terms: v.terms, settings: v.settings });
      toast({ title: L("الشكوى اتفتحت وسجل الحرارة والمسار اتضافوا كدليل", "Dispute opened; temperature log and GPS trail attached"), tone: "success" });
      onClose();
    } catch (e) { toast({ title: String((e as Error).message), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={L(`شكوى على ${s.code}`, `Dispute on ${s.code}`)} description={L("سُفرة بتضيف سجل الحرارة ومسار الـGPS تلقائي. شركة الشحن عندها مهلة للرد.", "Sufra attaches the temperature log and GPS trail. The carrier has a deadline to reply.")}
      footer={<><Button variant="ghost" onClick={onClose}>{L("إلغاء", "Cancel")}</Button><Button loading={busy} disabled={!note.trim() || !(Number(claim) > 0)} onClick={submit}>{L("افتح الشكوى", "Open dispute")}</Button></>}>
      <div className="space-y-3">
        <Select label={L("السبب", "Reason")} value={reason} onChange={(e) => setReason(e.target.value as DisputeReason)} options={REASONS.map((r) => ({ value: r, label: L(RL[r][0], RL[r][1]) }))} />
        <Input label={L("المطلوب (جنيه)", "Claim (EGP)")} inputMode="decimal" value={claim} onChange={(e) => setClaim(e.target.value)} />
        <Textarea label={L("إيه اللي حصل", "What happened")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
      </div>
    </Dialog>
  );
}
