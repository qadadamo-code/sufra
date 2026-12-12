/**
 * لوحة الطلبات — the supplier's orders board by stage (new → confirmed → preparing → on the way → delivered / to invoice),
 * with role-gated actions: confirm, confirm part (quantities it can send), reject, prepare, dispatch (own fleet / Sufra
 * logistics / pickup), deliver, invoice; and the disputes restaurants opened, to accept or reject.
 */
import { useState } from "react";
import { Check, ClipboardList, FileText, PackageCheck, ShieldAlert, Truck, X } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import type { MarketDispute, MarketOrder, MarketSupplier } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Textarea, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { actionsFor, type OrderAction } from "@/modules/market/lib/orders";
import { PAYMENT_LABEL } from "@/modules/market/lib/cart";
import { respondDispute, supplierAct, supplierCan, supplierInvoice, type SupplierActor } from "@/modules/market/ops";
import { StatusBadge, dt, errText, useMoney } from "@/modules/market/ui/shared";

const COLS: { key: string; ar: string; en: string; statuses: MarketOrder["status"][] }[] = [
  { key: "new", ar: "جديد", en: "New", statuses: ["placed"] },
  { key: "conf", ar: "مؤكد", en: "Confirmed", statuses: ["confirmed", "partially_confirmed"] },
  { key: "prep", ar: "بيتجهز", en: "Preparing", statuses: ["preparing"] },
  { key: "way", ar: "في الطريق", en: "On the way", statuses: ["dispatched"] },
  { key: "done", ar: "اتسلم", en: "Delivered", statuses: ["delivered", "received", "invoiced", "paid"] },
];

export default function Board({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, lang } = useT();
  const money = useMoney();
  const orders = useLive("marketOrders", { where: { supplierId: supplier.id }, orderBy: [{ field: "createdAt", dir: "desc" }] }, { unscoped: true }).data;
  const disputes = useLive("marketDisputes", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<"board" | "disputes">("board");
  const order = orders.find((o) => o.id === sel) ?? null;
  return (
    <div className="grid gap-4">
      <Segmented label={L("عرض", "View")} value={tab} onChange={setTab} options={[{ value: "board", label: L("الطلبات", "Orders") }, { value: "disputes", label: <>{L("النزاعات", "Disputes")}{disputes.filter((d) => d.status === "open").length ? <Badge size="sm" tone="danger" className="ms-1">{disputes.filter((d) => d.status === "open").length}</Badge> : null}</> }]} />
      {tab === "board" ? (
        <div className="grid gap-3 lg:grid-cols-5">
          {COLS.map((c) => {
            const xs = orders.filter((o) => c.statuses.includes(o.status));
            return (
              <section key={c.key} aria-label={L(c.ar, c.en)} className="grid content-start gap-2 rounded-2xl bg-surface-2 p-2">
                <h3 className="flex items-center justify-between px-1 text-[13px] font-bold">{L(c.ar, c.en)}<span className="num text-muted">{xs.length}</span></h3>
                {xs.length ? xs.slice(0, 30).map((o) => (
                  <button key={o.id} type="button" onClick={() => setSel(o.id)} className="grid gap-1 rounded-xl border border-line bg-surface p-2.5 text-start text-[12.5px] hover:border-primary">
                    <span className="flex items-center justify-between gap-1"><b className="num">{o.number}</b><StatusBadge status={o.status} /></span>
                    <span className="truncate font-semibold">{o.restaurantName} · {o.branchName}</span>
                    <span className="text-muted">{o.lines.length} {L("بند", "lines")} · {dt(o.window.from, lang)}</span>
                    <span className="flex items-center justify-between"><span className="num font-bold">{money(o.totals.total)}</span>{o.approval?.needed && o.approval.steps.some((s) => s.decision === "pending") ? <Badge size="sm" tone="warn">{L("مستني موافقة المطعم", "Awaiting restaurant approval")}</Badge> : null}</span>
                  </button>
                )) : <p className="px-1 py-4 text-center text-[12px] text-faint">—</p>}
              </section>
            );
          })}
        </div>
      ) : <Disputes disputes={disputes} orders={orders} actor={actor} />}
      {order ? <OrderDialog order={order} actor={actor} supplier={supplier} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

function OrderDialog({ order, actor, supplier, onClose }: { order: MarketOrder; actor: SupplierActor; supplier: MarketSupplier; onClose: () => void }) {
  const { L, lang } = useT();
  const money = useMoney();
  const repo = useRepo();
  const { toast } = useToast();
  const [partial, setPartial] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(order.lines.map((l) => [l.id, l.qty])));
  const [mode, setMode] = useState<MarketOrder["deliveryMode"]>(order.deliveryMode);
  const [note, setNote] = useState("");
  const [invNo, setInvNo] = useState("");
  const [busy, setBusy] = useState(false);
  const acts = actionsFor(order, "supplier");
  const run = async (a: OrderAction, x: Parameters<typeof supplierAct>[4] = {}) => {
    setBusy(true);
    try { const o = await supplierAct(repo, order, a, actor, x); toast({ title: o.status === order.status && a === "dispatch" ? L("اتبعت للوجستيات سُفرة — مستني سواق", "Handed to Sufra logistics — waiting for a driver") : L("اتسجل", "Done"), tone: "success" }); setPartial(false); }
    catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={<span className="inline-flex items-center gap-2"><span className="num">{order.number}</span><StatusBadge status={order.status} /></span>} description={`${order.restaurantName} · ${order.branchName} · ${dt(order.window.from, lang)} → ${dt(order.window.to, lang)} · ${L(PAYMENT_LABEL[order.payment.terms].ar, PAYMENT_LABEL[order.payment.terms].en)}`}>
      <div className="grid gap-3">
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-start">{L("الصنف", "Item")}</th><th className="p-2">{L("مطلوب", "Ordered")}</th><th className="p-2">{partial ? L("هتبعت", "You send") : L("مؤكد", "Confirmed")}</th><th className="p-2 text-end">{L("السعر", "Price")}</th></tr></thead>
            <tbody>{order.lines.map((l) => (
              <tr key={l.id} className="border-t border-line">
                <td className="p-2">{l.name} <span className="text-muted">· {l.packLabel}</span></td>
                <td className="num p-2 text-center">{l.qty}</td>
                <td className="p-2 text-center">{partial ? <input className="num h-8 w-20 rounded-lg border border-line bg-surface px-2 text-center" aria-label={L("الكمية", "Qty")} inputMode="decimal" value={qty[l.id]} onChange={(e) => setQty((x) => ({ ...x, [l.id]: Math.min(l.qty, Number(e.target.value) || 0) }))} /> : <span className="num">{l.confirmedQty ?? "—"}</span>}</td>
                <td className="num p-2 text-end">{money(l.price)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="text-[13px]">{L("الإجمالي", "Total")} <b className="num">{money(order.totals.total)}</b> · {L("عمولة سُفرة", "Sufra commission")} <span className="num">{money(order.totals.commission)}</span>{order.note ? ` · ${order.note}` : ""}</p>
        {order.deliveryRef ? <p className="text-[12.5px] text-muted">{L("رقم شحنة اللوجستيات", "Logistics job")}: <span className="font-mono">{order.deliveryRef}</span></p> : null}
        {acts.includes("dispatch") ? <Select label={L("التوصيل", "Delivery")} value={mode} onChange={(e) => setMode(e.target.value as MarketOrder["deliveryMode"])} options={[{ value: "supplier", label: L("عربياتي", "Own fleet") }, { value: "sufra", label: L("لوجستيات سُفرة", "Sufra logistics") }, { value: "pickup", label: L("المطعم هيستلم", "Restaurant picks up") }]} /> : null}
        {acts.length ? <Textarea label={L("ملاحظة للمطعم", "Note to restaurant")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /> : null}
        <div className="flex flex-wrap gap-2">
          {acts.includes("confirm") && supplierCan(actor, "orders") ? (partial ? <Button loading={busy} icon={<Check />} onClick={() => run("partial", { confirmed: qty, note })}>{L("أكّد الكميات دي", "Confirm these quantities")}</Button> : <><Button loading={busy} icon={<Check />} onClick={() => run("confirm", { note })}>{L("أكّد الطلب", "Confirm")}</Button><Button variant="secondary" onClick={() => setPartial(true)}>{L("أكّد جزء", "Confirm part")}</Button></>) : null}
          {acts.includes("reject") && supplierCan(actor, "orders") ? <Button variant="danger-soft" icon={<X />} loading={busy} onClick={() => run("reject", { note })}>{L("ارفض", "Reject")}</Button> : null}
          {acts.includes("prepare") && supplierCan(actor, "orders") ? <Button icon={<PackageCheck />} loading={busy} onClick={() => run("prepare", { note })}>{L("بدأنا التجهيز", "Start preparing")}</Button> : null}
          {acts.includes("dispatch") && supplierCan(actor, "deliver") ? <Button icon={<Truck />} loading={busy} onClick={() => run("dispatch", { note, deliveryMode: mode })}>{L("خرج للتوصيل", "Dispatch")}</Button> : null}
          {acts.includes("deliver") && supplierCan(actor, "deliver") ? <Button icon={<Check />} loading={busy} onClick={() => run("deliver", { note })}>{L("اتسلم للمطعم", "Delivered")}</Button> : null}
        </div>
        {acts.includes("invoice") && supplierCan(actor, "money") ? (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
            <Input wrapClassName="flex-1" label={L("رقم الفاتورة", "Invoice no.")} value={invNo} onChange={(e) => setInvNo(e.target.value)} placeholder={`INV-${order.number}`} />
            <Button icon={<FileText />} onClick={async () => { try { await supplierInvoice(repo, order, actor, invNo); toast({ title: L("اتبعتت الفاتورة", "Invoice sent"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("ابعت الفاتورة", "Send invoice")}</Button>
          </div>
        ) : null}
        <div className="grid max-h-40 gap-1 overflow-y-auto text-[12px] text-muted">{[...order.events].reverse().map((e, i) => <p key={i}>{dt(e.at, lang)} · {e.side} · {e.by} · {e.action}{e.note ? ` — ${e.note}` : ""}</p>)}</div>
        <p className="sr-only">{supplier.name.ar}</p>
      </div>
    </Dialog>
  );
}

function Disputes({ disputes, orders, actor }: { disputes: MarketDispute[]; orders: MarketOrder[]; actor: SupplierActor }) {
  const { L } = useT();
  const money = useMoney();
  const repo = useRepo();
  const { toast } = useToast();
  const [note, setNote] = useState<Record<string, string>>({});
  if (!disputes.length) return <Card><EmptyState icon={<ShieldAlert />} title={L("مفيش نزاعات", "No disputes")} compact /></Card>;
  return (
    <Section icon={<ClipboardList />} title={L("نزاعات ومرتجعات", "Disputes & returns")} subtitle={L("لو قبلت، المطعم بيعمل إشعار دائن. لو رفضت، سُفرة بتحكم.", "Accept → the restaurant issues a credit note. Reject → Sufra rules.")}>
      <div className="grid gap-2">
        {disputes.map((d) => {
          const o = orders.find((x) => x.id === d.orderId);
          return (
            <Card key={d.id} className="grid gap-2 p-3">
              <p className="flex flex-wrap items-center gap-2 font-semibold">{o?.number} · {o?.restaurantName} · {d.kind}<Badge size="sm" tone={d.status === "open" ? "warn" : d.status === "resolved" ? "ok" : "neutral"}>{d.status}</Badge><span className="num ms-auto">{money(d.lines.reduce((a, l) => a + l.amount, 0))}</span></p>
              <p className="text-[12.5px] text-muted">{d.lines.map((l) => `${o?.lines.find((x) => x.id === l.lineId)?.name ?? l.lineId} × ${l.qty}`).join(" · ")} — {d.note}{d.returnGoods ? ` · ${L("البضاعة هترجع", "goods returned")}` : ""}</p>
              {d.creditNote ? <p className="text-[12.5px] text-ok">{d.creditNote.no} · {money(d.creditNote.total)}</p> : null}
              {d.status === "open" && supplierCan(actor, "orders") ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Input wrapClassName="min-w-[200px] flex-1" aria-label={L("الرد", "Reply")} placeholder={L("الرد", "Reply")} value={note[d.id] ?? ""} onChange={(e) => setNote((x) => ({ ...x, [d.id]: e.target.value }))} />
                  <Button size="sm" onClick={async () => { try { await respondDispute(repo, d, actor, true, note[d.id] ?? ""); toast({ title: L("اتقبل", "Accepted"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("اقبل", "Accept")}</Button>
                  <Button size="sm" variant="danger-soft" onClick={async () => { try { await respondDispute(repo, d, actor, false, note[d.id] ?? ""); toast({ title: L("اترفض — هيروح لسُفرة", "Rejected — goes to Sufra"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("ارفض", "Reject")}</Button>
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </Section>
  );
}
