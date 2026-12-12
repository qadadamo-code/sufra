/**
 * الفلوس والفريق — the month's statement (sales, Sufra commission + collection fee + VAT, subscription, what Sufra pays
 * out or bills), invoices and receivables per restaurant, payout schedule; the team (owner / sales / warehouse / driver)
 * with PINs; and the company profile, delivery setup and supplier-scoped settings.
 */
import { useMemo, useState } from "react";
import { Building, FileText, KeyRound, Plus, Users, Wallet } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import type { MarketSupplier, SupplierRole } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, Input, KpiStrip, Segmented, Select, Switch, useToast } from "@/ui";
import { MoneyInput, Section } from "@/modules/marketing/ui";
import { SUPPLIER_PLANS } from "@/modules/inventory/marketplace/plans";
import { monthlyStatement, payoutFor, piastresToUnits } from "@/modules/market/lib/pricing";
import { AREAS } from "@/modules/market/lib/geo";
import { saveSupplierProfile, supplierCan, type SupplierActor } from "@/modules/market/ops";
import { SettingsForm } from "@/modules/market/ui/SettingsForm";
import { dayStr, errText, useMoney } from "@/modules/market/ui/shared";
import { supplierPinHash } from "../pin";
import { roleLabel } from "../SupplierApp";

export default function Account({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L } = useT();
  const [tab, setTab] = useState<"money" | "team" | "profile">(supplierCan(actor, "money") ? "money" : "team");
  return (
    <div className="grid gap-4">
      <Segmented label={L("القسم", "Section")} value={tab} onChange={setTab} options={[
        ...(supplierCan(actor, "money") ? [{ value: "money" as const, label: L("الفلوس", "Money") }] : []),
        { value: "team", label: L("الفريق", "Team") },
        ...(supplierCan(actor, "settings") ? [{ value: "profile" as const, label: L("الشركة والإعدادات", "Company & settings") }] : []),
      ]} />
      {tab === "money" ? <Money supplier={supplier} /> : tab === "team" ? <Team supplier={supplier} actor={actor} /> : <Profile supplier={supplier} actor={actor} />}
    </div>
  );
}

function Money({ supplier }: { supplier: MarketSupplier }) {
  const { L, lang } = useT();
  const money = useMoney();
  const orders = useLive("marketOrders", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const settings = useLive("marketSettings", undefined, { unscoped: true }).data[0] ?? null;
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const inMonth = orders.filter((o) => o.createdAt.startsWith(month));
  const st = useMemo(() => monthlyStatement(inMonth, supplier.plan, settings, supplier.id), [inMonth, supplier.plan, settings, supplier.id]);
  const plan = SUPPLIER_PLANS.find((p) => p.id === supplier.plan)!;
  const receivable = orders.filter((o) => ["received", "invoiced"].includes(o.status) && o.payment.terms !== "online");
  const byRest = new Map<string, number>();
  for (const o of receivable) byRest.set(o.restaurantName, (byRest.get(o.restaurantName) ?? 0) + (o.invoice?.total ?? o.totals.total) - o.payment.paid);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3"><Input type="month" label={L("الشهر", "Month")} value={month} onChange={(e) => setMonth(e.target.value)} wrapClassName="w-48" /><p className="text-[13px] text-muted">{L("باقتك", "Your plan")}: <b>{L(plan.ar, plan.en)}</b> — {money(piastresToUnits(plan.monthly), true)}/{L("شهر", "mo")} + {plan.commissionPct}%</p></div>
      <KpiStrip items={[
        { key: "sales", label: L("مبيعات مُسلَّمة", "Delivered sales"), value: money(st.sales, true) },
        { key: "comm", label: L("عمولة سُفرة", "Sufra commission"), value: money(st.commission, true) },
        { key: "coll", label: L("رسوم التحصيل", "Collection fees"), value: money(st.collection, true) },
        { key: "sub", label: L("الاشتراك + الضريبة", "Subscription + VAT"), value: money(st.subscription + st.feesVat, true) },
        { key: "bal", label: st.balance >= 0 ? L("سُفرة هتحوّلك", "Sufra pays you") : L("مستحق لسُفرة", "You owe Sufra"), value: money(Math.abs(st.balance), true), tone: st.balance >= 0 ? "ok" : "warn" },
      ]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={<FileText />} title={L("الفواتير والتسويات", "Invoices & settlements")}>
          <div className="grid max-h-96 gap-1.5 overflow-y-auto text-[13px]">
            {inMonth.filter((o) => ["received", "invoiced", "paid", "closed"].includes(o.status)).map((o) => {
              const p = payoutFor(o, supplier.plan, settings, supplier.id);
              return <p key={o.id} className="flex flex-wrap items-center gap-2 border-b border-line pb-1.5"><b className="num">{o.number}</b> {o.restaurantName} {o.invoice ? <Badge size="sm">{o.invoice.no}</Badge> : <Badge size="sm" tone="warn">{L("من غير فاتورة", "no invoice")}</Badge>}<span className="ms-auto num">{money(p.gross)}</span><span className="num text-muted">−{money(p.commission + p.collection + p.feesVat)}</span></p>;
            })}
          </div>
        </Section>
        <Section icon={<Wallet />} title={L("مستحقات عند المطاعم", "Receivables")} subtitle={L(`التحويل من سُفرة: ${({ weekly: "أسبوعي", biweekly: "كل أسبوعين", monthly: "شهري" } as Record<string, string>)[String(supplier.prefs["sup.payoutSchedule"] ?? "weekly")] ?? "أسبوعي"}`, `Sufra payouts: ${String(supplier.prefs["sup.payoutSchedule"] ?? "weekly")}`)}>
          <div className="grid gap-1.5 text-[13px]">
            {[...byRest.entries()].map(([r, v]) => <p key={r} className="flex justify-between"><span>{r}</span><span className="num font-semibold">{money(v)}</span></p>)}
            {receivable.filter((o) => o.payment.dueDate && o.payment.dueDate < new Date().toISOString().slice(0, 10)).map((o) => <p key={o.id} className="text-danger">{o.number} · {L("متأخر من", "overdue since")} {dayStr(o.payment.dueDate, lang)}</p>)}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Team({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L } = useT();
  const repo = useRepo();
  const { toast } = useToast();
  const users = useLive("marketSupplierUsers", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const [add, setAdd] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<SupplierRole>("sales");
  const [pin, setPin] = useState("");
  const owner = supplierCan(actor, "settings");
  return (
    <Section icon={<Users />} title={L("الفريق", "Team")} subtitle={L("صاحب الحساب: كل حاجة · مبيعات: كتالوج وعروض أسعار وطلبات · مخزن: تجهيز وتسليم · سواق: التوصيل", "Owner: everything · Sales: catalogue, bids, orders · Warehouse: prepare & deliver · Driver: delivery")} action={owner ? <Button size="sm" icon={<Plus />} onClick={() => setAdd(true)}>{L("عضو", "Member")}</Button> : null}>
      <div className="grid gap-2">
        {users.map((u) => (
          <Card key={u.id} className={`flex flex-wrap items-center gap-3 p-3 text-[13px] ${u.active ? "" : "opacity-50"}`}>
            <b className="min-w-0 flex-1">{u.name} <span className="font-normal text-muted">· {u.email}</span></b>
            <Badge size="sm">{roleLabel(u.role, L)}</Badge>
            {owner && u.id !== actor.userId ? <Button size="sm" variant="ghost" onClick={async () => { await repo.update("marketSupplierUsers", u.id, { active: !u.active }); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); }}>{u.active ? L("إيقاف", "Deactivate") : L("تفعيل", "Activate")}</Button> : null}
          </Card>
        ))}
      </div>
      <Dialog open={add} onClose={() => setAdd(false)} size="sm" title={L("عضو جديد", "New member")} footer={<Button icon={<KeyRound />} onClick={async () => {
        try {
          if (!name.trim() || !email.includes("@") || pin.length < 4) throw new Error(L("الاسم والإيميل ورقم سري 4 أرقام", "Name, email and a 4-digit PIN"));
          if (users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) throw new Error(L("الإيميل موجود", "Email already used"));
          const u = await repo.insert("marketSupplierUsers", { supplierId: supplier.id, name: name.trim(), email: email.trim().toLowerCase(), phone, role, active: true, pinHash: "", userId: null });
          await repo.update("marketSupplierUsers", u.id, { pinHash: supplierPinHash(u.id, pin) });
          toast({ title: L("اتضاف", "Added"), tone: "success" }); setAdd(false); setName(""); setEmail(""); setPin("");
        } catch (e) { toast({ title: errText(e), tone: "error" }); }
      }}>{L("أضف", "Add")}</Button>}>
        <div className="grid gap-3">
          <Input label={L("الاسم", "Name")} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label={L("الإيميل", "Email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input label={L("الموبايل", "Mobile")} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Select label={L("الدور", "Role")} value={role} onChange={(e) => setRole(e.target.value as SupplierRole)} options={(["owner", "sales", "warehouse", "driver"] as SupplierRole[]).map((r) => ({ value: r, label: roleLabel(r, L) }))} />
          <Input label={L("رقم سري", "PIN")} type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
        </div>
      </Dialog>
    </Section>
  );
}

function Profile({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, loc } = useT();
  const repo = useRepo();
  const { toast } = useToast();
  const [v, setV] = useState({ phone: supplier.phone, cutoff: supplier.cutoff, leadDays: supplier.leadDays, minOrder: supplier.minOrder, minLines: supplier.minLines, credit: supplier.credit, ownFleet: supplier.ownFleet, deliveryDays: supplier.deliveryDays, slots: supplier.slots, zone: supplier.zone, bio: supplier.bio });
  const save = async (patch: Partial<MarketSupplier>) => { try { await saveSupplierProfile(repo, actor, patch); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } };
  const D = [L("أحد", "Sun"), L("اتنين", "Mon"), L("تلات", "Tue"), L("أربع", "Wed"), L("خميس", "Thu"), L("جمعة", "Fri"), L("سبت", "Sat")];
  return (
    <div className="grid gap-4">
      <Section icon={<Building />} title={L("الشركة والتوصيل", "Company & delivery")} action={<Button size="sm" onClick={() => save(v)}>{L("حفظ", "Save")}</Button>}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Input label={L("الموبايل", "Mobile")} value={v.phone} onChange={(e) => setV((x) => ({ ...x, phone: e.target.value }))} />
          <Input label={L("آخر ميعاد طلب لنفس اليوم", "Same-day cut-off")} type="time" value={v.cutoff} onChange={(e) => setV((x) => ({ ...x, cutoff: e.target.value }))} />
          <Input label={L("أيام التجهيز", "Lead days")} type="number" value={v.leadDays} onChange={(e) => setV((x) => ({ ...x, leadDays: Number(e.target.value) || 0 }))} />
          <MoneyInput label={L("أقل طلب", "Minimum order")} value={v.minOrder} onChange={(u) => setV((x) => ({ ...x, minOrder: u }))} />
          <Input label={L("أقل عدد أصناف", "Minimum lines")} type="number" value={v.minLines} onChange={(e) => setV((x) => ({ ...x, minLines: Math.max(1, Number(e.target.value) || 1) }))} />
          <Input label={L("نطاق التوصيل حوالين المخزن (كم)", "Radius around depot (km)")} type="number" value={v.zone.radiusKm} onChange={(e) => setV((x) => ({ ...x, zone: { ...x.zone, radiusKm: Number(e.target.value) || 0 } }))} />
          <Switch checked={v.credit.offered} onChange={(o) => setV((x) => ({ ...x, credit: { ...x.credit, offered: o } }))} label={L("ببيع آجل", "Offer credit")} />
          {v.credit.offered ? <><Input label={L("أيام الآجل", "Credit days")} type="number" value={v.credit.days} onChange={(e) => setV((x) => ({ ...x, credit: { ...x.credit, days: Number(e.target.value) || 0 } }))} /><MoneyInput label={L("حد الائتمان الافتراضي", "Default credit limit")} value={v.credit.defaultLimit} onChange={(u) => setV((x) => ({ ...x, credit: { ...x.credit, defaultLimit: u } }))} /></> : null}
          <Switch checked={v.ownFleet} onChange={(o) => setV((x) => ({ ...x, ownFleet: o }))} label={L("عندي عربيات توصيل", "Own delivery fleet")} />
        </div>
        <p className="mt-3 text-[13px] font-semibold">{L("أيام التوصيل", "Delivery days")}</p>
        <div className="flex flex-wrap gap-1.5">{D.map((d, i) => <button key={i} type="button" aria-pressed={v.deliveryDays.includes(i)} onClick={() => setV((x) => ({ ...x, deliveryDays: x.deliveryDays.includes(i) ? x.deliveryDays.filter((y) => y !== i) : [...x.deliveryDays, i].sort() }))} className={`h-8 rounded-full border px-3 text-[12.5px] ${v.deliveryDays.includes(i) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{d}</button>)}</div>
        <p className="mt-3 text-[13px] font-semibold">{L("مواعيد التوصيل", "Delivery slots")}</p>
        <div className="flex flex-wrap items-end gap-2">
          {v.slots.map((s, i) => <span key={i} className="flex items-center gap-1"><input className="h-9 rounded-lg border border-line bg-surface px-2" type="time" aria-label={L("من", "From")} value={s.from} onChange={(e) => setV((x) => ({ ...x, slots: x.slots.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)) }))} />–<input className="h-9 rounded-lg border border-line bg-surface px-2" type="time" aria-label={L("لحد", "To")} value={s.to} onChange={(e) => setV((x) => ({ ...x, slots: x.slots.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)) }))} /><Button size="sm" variant="ghost" onClick={() => setV((x) => ({ ...x, slots: x.slots.filter((_, j) => j !== i) }))} aria-label={L("حذف", "Remove")}>×</Button></span>)}
          <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setV((x) => ({ ...x, slots: [...x.slots, { from: "09:00", to: "12:00" }] }))}>{L("ميعاد", "Slot")}</Button>
        </div>
        <p className="mt-3 text-[13px] font-semibold">{L("المناطق", "Areas")}</p>
        <div className="flex flex-wrap gap-1.5">{AREAS.map((a) => <button key={a.id} type="button" aria-pressed={v.zone.areas.includes(a.id)} onClick={() => setV((x) => ({ ...x, zone: { ...x.zone, areas: x.zone.areas.includes(a.id) ? x.zone.areas.filter((y) => y !== a.id) : [...x.zone.areas, a.id] } }))} className={`h-8 rounded-full border px-3 text-[12.5px] ${v.zone.areas.includes(a.id) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{loc(a.name)}</button>)}</div>
      </Section>
      <SettingsForm scopes={["supplier"]} values={supplier.prefs} onSave={(prefs) => save({ prefs })} />
    </div>
  );
}
