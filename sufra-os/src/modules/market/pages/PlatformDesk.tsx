/**
 * مكتب السوق (Sufra staff, platform.admin): supplier verification queue, plans & commission (sufra-web supplier plans +
 * per-supplier override), the disputes desk with rulings, market analytics (GMV, commission, plan revenue, categories)
 * and the platform-scoped settings.
 */
import { useMemo, useState } from "react";
import { BadgeCheck, BarChart3, FileCheck2, Gavel, Settings2, ShieldAlert, Store } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive, useRepo } from "@/data/hooks";
import type { MarketDispute, MarketSupplier } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, KpiStrip, Segmented, Switch, Textarea, useToast } from "@/ui";
import { BarList, Section } from "@/modules/marketing/ui";
import { SUPPLIER_PLANS } from "@/modules/inventory/marketplace/plans";
import { invoiceTotals, piastresToUnits } from "../lib/pricing";
import { platformRuling, saveMarketSettings, setSupplierPlan, verifySupplier } from "../ops";
import { CATEGORY, errText, useMoney } from "../ui/shared";
import { SettingsForm } from "../ui/SettingsForm";

type Tab = "verify" | "suppliers" | "disputes" | "analytics" | "settings";

export default function PlatformDesk() {
  const { L } = useT();
  const suppliers = useLive("marketSuppliers", undefined, { unscoped: true }).data;
  const disputes = useLive("marketDisputes", undefined, { unscoped: true }).data;
  const [tab, setTab] = useState<Tab>("verify");
  const pending = suppliers.filter((s) => s.status === "pending").length;
  const open = disputes.filter((d) => d.status === "rejected" || d.status === "escalated" || d.status === "open").length;
  return (
    <div className="grid gap-4">
      <Segmented label={L("مكتب السوق", "Market desk")} value={tab} onChange={setTab} options={[
        { value: "verify", label: <>{L("التوثيق", "Verification")}{pending ? <Badge size="sm" tone="warn" className="ms-1">{pending}</Badge> : null}</> },
        { value: "suppliers", label: L("الموردين والباقات", "Suppliers & plans") },
        { value: "disputes", label: <>{L("النزاعات", "Disputes")}{open ? <Badge size="sm" tone="danger" className="ms-1">{open}</Badge> : null}</> },
        { value: "analytics", label: L("التحليلات", "Analytics") },
        { value: "settings", label: L("الإعدادات", "Settings") },
      ]} />
      {tab === "verify" ? <Verify suppliers={suppliers} /> : tab === "suppliers" ? <Plans suppliers={suppliers} /> : tab === "disputes" ? <Disputes disputes={disputes} suppliers={suppliers} /> : tab === "analytics" ? <Analytics suppliers={suppliers} /> : <PlatformSettings />}
    </div>
  );
}

function Verify({ suppliers }: { suppliers: MarketSupplier[] }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const { staff } = useSession();
  const { toast } = useToast();
  const [sel, setSel] = useState<MarketSupplier | null>(null);
  const [note, setNote] = useState("");
  const queue = suppliers.filter((s) => s.status === "pending" || s.status === "suspended");
  const act = async (d: "verified" | "rejected" | "suspended") => {
    if (!sel) return;
    try { await verifySupplier(repo, sel, d, note, staff?.name ?? "platform"); toast({ title: L("اتسجل", "Done"), tone: "success" }); setSel(null); setNote(""); } catch (e) { toast({ title: errText(e), tone: "error" }); }
  };
  return (
    <Section icon={<FileCheck2 />} title={L("طابور التوثيق", "Verification queue")} subtitle={L("سجل تجاري + بطاقة ضريبية + مناطق التوصيل قبل ما يظهر للمطاعم", "CR + tax card + delivery zones before restaurants see a supplier")}>
      {!queue.length ? <EmptyState icon={<BadgeCheck />} title={L("مفيش حد مستني", "Queue is empty")} compact /> : (
        <div className="grid gap-2">
          {queue.map((s) => (
            <Card key={s.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1"><p className="font-bold">{loc(s.name)} <Badge size="sm" tone={s.status === "pending" ? "warn" : "danger"}>{s.status}</Badge></p><p className="text-[12.5px] text-muted">{s.email} · {s.phone} · {L("س.ت", "CR")} {s.crNo || "—"} · {L("ب.ض", "Tax")} {s.taxId || "—"} · {s.categories.map((c) => loc(CATEGORY[c].label)).join("، ")}</p></div>
              <Button size="sm" onClick={() => setSel(s)}>{L("راجع", "Review")}</Button>
            </Card>
          ))}
        </div>
      )}
      <Dialog open={!!sel} onClose={() => setSel(null)} title={sel ? loc(sel.name) : ""} footer={<div className="flex gap-2"><Button onClick={() => act("verified")}>{L("وثّق", "Verify")}</Button><Button variant="danger-soft" onClick={() => act("rejected")}>{L("ارفض", "Reject")}</Button></div>}>
        {sel ? (
          <div className="grid gap-2 text-[13px]">
            <p>{L("السجل التجاري", "Commercial register")}: {sel.verification.crDoc ? <Badge tone="ok" size="sm">{L("مرفوع", "uploaded")}</Badge> : <Badge tone="danger" size="sm">{L("ناقص", "missing")}</Badge>}</p>
            <p>{L("البطاقة الضريبية", "Tax card")}: {sel.verification.taxDoc ? <Badge tone="ok" size="sm">{L("مرفوعة", "uploaded")}</Badge> : <Badge tone="danger" size="sm">{L("ناقصة", "missing")}</Badge>}</p>
            <p>{L("مناطق التوصيل", "Zones")}: {sel.zone.areas.join("، ") || "—"} · {sel.zone.radiusKm} {L("كم", "km")}</p>
            <Textarea label={L("ملاحظة", "Note")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        ) : null}
      </Dialog>
    </Section>
  );
}

function Plans({ suppliers }: { suppliers: MarketSupplier[] }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const money = useMoney();
  const { staff } = useSession();
  const { toast } = useToast();
  const settings = useLive("marketSettings", undefined, { unscoped: true }).data[0] ?? null;
  return (
    <Section icon={<Store />} title={L("الموردين والباقات", "Suppliers & plans")} subtitle={SUPPLIER_PLANS.map((p) => `${L(p.ar, p.en)}: ${money(piastresToUnits(p.monthly), true)} + ${p.commissionPct}%`).join(" · ")}>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-start">{L("المورد", "Supplier")}</th><th className="p-2">{L("الحالة", "Status")}</th><th className="p-2">{L("الباقة", "Plan")}</th><th className="p-2">{L("مميز", "Featured")}</th><th className="p-2">{L("عمولة خاصة %", "Commission override %")}</th><th className="p-2">★</th><th className="p-2">{L("طلبات", "Orders")}</th><th className="p-2" /></tr></thead>
          <tbody>
            {suppliers.map((s) => (
              <tr key={s.id} className="border-t border-line">
                <td className="p-2 font-semibold">{loc(s.name)}</td>
                <td className="p-2 text-center"><Badge size="sm" tone={s.status === "verified" ? "ok" : s.status === "pending" ? "warn" : "danger"}>{s.status}</Badge></td>
                <td className="p-2"><select className="h-8 rounded-lg border border-line bg-surface px-2" aria-label={L("الباقة", "Plan")} value={s.plan} onChange={async (e) => { await setSupplierPlan(repo, s, e.target.value as MarketSupplier["plan"], s.featured, staff?.name ?? "platform"); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); }}>{SUPPLIER_PLANS.map((p) => <option key={p.id} value={p.id}>{L(p.ar, p.en)}</option>)}</select></td>
                <td className="p-2 text-center"><input type="checkbox" aria-label={L("مميز", "Featured")} checked={s.featured} onChange={async (e) => { await setSupplierPlan(repo, s, s.plan, e.target.checked, staff?.name ?? "platform"); }} /></td>
                <td className="p-2"><input className="num h-8 w-20 rounded-lg border border-line bg-surface px-2" aria-label={L("عمولة خاصة", "Override")} defaultValue={settings?.commissionOverrides?.[s.id] != null ? settings.commissionOverrides[s.id] / 100 : ""} onBlur={async (e) => { const v = e.target.value.trim(); const o = { ...(settings?.commissionOverrides ?? {}) }; if (v === "") delete o[s.id]; else o[s.id] = Math.round(Number(v) * 100); await saveMarketSettings(repo, settings, { commissionOverrides: o }, staff?.name ?? "platform"); }} /></td>
                <td className="num p-2 text-center">{s.rating.avg.toFixed(1)}</td>
                <td className="num p-2 text-center">{s.perf.orders}</td>
                <td className="p-2 text-center">{s.status === "verified" ? <Button size="sm" variant="ghost" onClick={async () => { await verifySupplier(repo, s, "suspended", "", staff?.name ?? "platform"); toast({ title: L("اتوقف", "Suspended"), tone: "success" }); }}>{L("إيقاف", "Suspend")}</Button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Disputes({ disputes, suppliers }: { disputes: MarketDispute[]; suppliers: MarketSupplier[] }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const money = useMoney();
  const { staff } = useSession();
  const { toast } = useToast();
  const [note, setNote] = useState<Record<string, string>>({});
  const list = [...disputes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <Section icon={<Gavel />} title={L("مكتب النزاعات", "Disputes desk")} subtitle={L("لو المورد رفض، سُفرة تحكم — القرار للمطعم بيعمل إشعار دائن", "When a supplier rejects, Sufra rules — a ruling for the restaurant leads to a credit note")}>
      {!list.length ? <EmptyState icon={<ShieldAlert />} title={L("مفيش نزاعات", "No disputes")} compact /> : (
        <div className="grid gap-2">
          {list.map((d) => (
            <Card key={d.id} className="grid gap-2 p-3">
              <p className="flex flex-wrap items-center gap-2 font-semibold">{loc(suppliers.find((s) => s.id === d.supplierId)?.name ?? { ar: "—", en: "—" })} · {d.kind} <Badge size="sm" tone={d.status === "resolved" ? "ok" : d.status === "rejected" ? "danger" : "warn"}>{d.status}</Badge><span className="num ms-auto">{money(d.lines.reduce((a, l) => a + l.amount, 0))}</span></p>
              <p className="text-[12.5px] text-muted">{d.note}{d.resolution ? ` — ${d.resolution}` : ""}</p>
              {d.status === "rejected" || d.status === "escalated" || d.status === "open" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Input wrapClassName="min-w-[200px] flex-1" aria-label={L("سبب الحكم", "Ruling note")} value={note[d.id] ?? ""} onChange={(e) => setNote((x) => ({ ...x, [d.id]: e.target.value }))} placeholder={L("سبب الحكم", "Ruling note")} />
                  <Button size="sm" onClick={async () => { try { await platformRuling(repo, d, "accepted", note[d.id] ?? "", staff?.name ?? "platform"); toast({ title: L("اتحكم للمطعم", "Ruled for the restaurant"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("للمطعم", "For restaurant")}</Button>
                  <Button size="sm" variant="secondary" onClick={async () => { try { await platformRuling(repo, d, "rejected", note[d.id] ?? "", staff?.name ?? "platform"); toast({ title: L("اتحكم للمورد", "Ruled for the supplier"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("للمورد", "For supplier")}</Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </Section>
  );
}

function Analytics({ suppliers }: { suppliers: MarketSupplier[] }) {
  const { L, loc } = useT();
  const money = useMoney();
  const orders = useLive("marketOrders", undefined, { unscoped: true }).data;
  const products = useLive("marketProducts", undefined, { unscoped: true }).data;
  const rfqs = useLive("marketRfqs", undefined, { unscoped: true }).data;
  const a = useMemo(() => {
    const live = orders.filter((o) => !["cancelled", "rejected"].includes(o.status));
    const delivered = orders.filter((o) => ["received", "invoiced", "paid", "closed"].includes(o.status));
    const gmv = live.reduce((s, o) => s + o.totals.total, 0);
    const commission = delivered.reduce((s, o) => s + o.totals.commission, 0);
    const subs = suppliers.filter((s) => s.status === "verified").reduce((s, x) => s + piastresToUnits(SUPPLIER_PLANS.find((p) => p.id === x.plan)?.monthly ?? 0), 0);
    const byCat = new Map<string, number>();
    for (const o of delivered) for (const l of o.lines) { const p = products.find((x) => x.id === l.productId); const c = p?.category ?? "dry"; byCat.set(c, (byCat.get(c) ?? 0) + invoiceTotals([l]).net); }
    const bySup = new Map<string, number>();
    for (const o of live) bySup.set(o.supplierId, (bySup.get(o.supplierId) ?? 0) + o.totals.total);
    return { gmv, commission, subs, orders: live.length, delivered: delivered.length, byCat, bySup, restaurants: new Set(orders.map((o) => o.restaurantId)).size };
  }, [orders, products, suppliers]);
  return (
    <div className="grid gap-4">
      <KpiStrip items={[
        { key: "gmv", label: L("حجم التداول", "GMV"), value: money(a.gmv, true) },
        { key: "orders", label: L("طلبات", "Orders"), value: `${a.orders} / ${a.delivered} ${L("اتسلم", "delivered")}` },
        { key: "comm", label: L("العمولات", "Commission"), value: money(a.commission, true) },
        { key: "subs", label: L("اشتراكات شهرية", "Monthly subscriptions"), value: money(a.subs, true) },
        { key: "rfq", label: L("طلبات عروض", "RFQs"), value: rfqs.length },
        { key: "rest", label: L("مطاعم بتشتري", "Buying restaurants"), value: a.restaurants },
      ]} />
      <div className="grid gap-4 md:grid-cols-2">
        <Section icon={<BarChart3 />} title={L("المبيعات حسب القسم", "Sales by category")}><BarList rows={[...a.byCat.entries()].sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ key: k, label: loc(CATEGORY[k as keyof typeof CATEGORY]?.label ?? { ar: k, en: k }), value: v }))} format={(v) => money(v, true)} /></Section>
        <Section icon={<Store />} title={L("أكبر الموردين", "Top suppliers")}><BarList rows={[...a.bySup.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => ({ key: k, label: loc(suppliers.find((s) => s.id === k)?.name ?? { ar: "—", en: "—" }), value: v }))} format={(v) => money(v, true)} /></Section>
      </div>
    </div>
  );
}

function PlatformSettings() {
  const { L } = useT();
  const repo = useRepo();
  const { staff } = useSession();
  const { toast } = useToast();
  const settings = useLive("marketSettings", undefined, { unscoped: true }).data[0] ?? null;
  const [whatsapp] = useState(false);
  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-center gap-2 p-3 text-[13px]"><Settings2 className="size-4" />{L("رسايل واتساب للموردين:", "WhatsApp to suppliers:")} <Badge tone="warn" size="sm" dot>{L("محتاج إعداد من المالك:", "needs owner setup:")} <code className="font-mono text-[11px]">WHATSAPP_TOKEN</code></Badge>
        <Switch checked={whatsapp} onChange={() => undefined} disabled label={L("مفعّل", "Enabled")} />
      </Card>
      <SettingsForm scopes={["platform"]} values={{ ...(settings?.values ?? {}), "platform.collectionBp": settings?.collectionBp ?? 150, "platform.feeVatBp": settings?.feeVatBp ?? 1400 }} onSave={async (v) => {
        try { await saveMarketSettings(repo, settings, { values: v, collectionBp: Number(v["platform.collectionBp"] ?? 150), feeVatBp: Number(v["platform.feeVatBp"] ?? 1400) }, staff?.name ?? "platform"); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); }
      }} />
    </div>
  );
}
