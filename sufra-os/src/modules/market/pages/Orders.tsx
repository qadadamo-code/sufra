/**
 * طلبات الشراء — every market order of the branch through its life: approval (above the spend limit) → supplier confirms
 * (or part) → prepared → dispatched → received with QC (GRN, stock in, supplier invoice with VAT posted to finance) →
 * payment voucher + receipt → closed; disputes / returns / credit notes, the supplier rating and printable documents.
 */
import { useMemo, useState } from "react";
import { CheckCircle2, ClipboardCheck, FileText, Printer, Receipt, RotateCcw, ShieldAlert, ShoppingCart, Star, Wallet, XCircle } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { DisputeKind, MarketDispute, MarketOrder, MarketSupplier } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, KpiStrip, Segmented, Select, Switch, Textarea, useToast } from "@/ui";
import { MoneyInput } from "@/modules/marketing/ui";
import { moneyAccounts } from "@/modules/cc/finance/treasury";
import { actionsFor, progress, ORDER_FLOW, STATUS_LABEL, fillRate } from "../lib/orders";
import { invoiceTotals, vatByRate } from "../lib/pricing";
import { PAYMENT_LABEL } from "../lib/cart";
import { pref } from "../settings";
import { awaitingApproval, decideApproval, openDispute, payOrder, rateOrder, receiveOrder, recordInvoice, restaurantAct, settleDispute, type ReceiveLine } from "../ops";
import { StatusBadge, dt, errText, useActor, useCart, useMarket, useMoney } from "../ui/shared";

type View = "open" | "receive" | "money" | "done" | "all";

export default function Orders() {
  const { L, lang, loc } = useT();
  const m = useMarket();
  const money = useMoney();
  const orders = useLive("marketOrders", { orderBy: [{ field: "createdAt", dir: "desc" }] }).data;
  const disputes = useLive("marketDisputes").data;
  const { branchId } = useSession();
  const [view, setView] = useState<View>("open");
  const [mine, setMine] = useState(true);
  const [sel, setSel] = useState<string | null>(null);
  const scoped = orders.filter((o) => !mine || o.branchId === branchId);
  const is = (o: MarketOrder, v: View) =>
    v === "all" ? true : v === "open" ? ["placed", "confirmed", "partially_confirmed", "preparing", "dispatched"].includes(o.status) : v === "receive" ? ["dispatched", "delivered"].includes(o.status) : v === "money" ? ["received", "invoiced"].includes(o.status) || (o.status === "paid" && o.payment.status !== "paid") : ["paid", "closed", "cancelled", "rejected"].includes(o.status);
  const rows = scoped.filter((o) => is(o, view));
  const unpaid = scoped.filter((o) => ["received", "invoiced"].includes(o.status)).reduce((a, o) => a + (o.invoice?.total ?? o.totals.total) - o.payment.paid, 0);
  const order = orders.find((o) => o.id === sel) ?? null;
  return (
    <div className="grid gap-4">
      <KpiStrip items={[
        { key: "open", label: L("طلبات مفتوحة", "Open orders"), value: scoped.filter((o) => is(o, "open")).length, onClick: () => setView("open"), active: view === "open" },
        { key: "appr", label: L("مستنية موافقة", "Awaiting approval"), value: scoped.filter(awaitingApproval).length, tone: "warn" },
        { key: "recv", label: L("للاستلام", "To receive"), value: scoped.filter((o) => is(o, "receive")).length, onClick: () => setView("receive"), active: view === "receive" },
        { key: "due", label: L("مستحق للموردين", "Due to suppliers"), value: money(unpaid, true), onClick: () => setView("money"), active: view === "money" },
        { key: "disp", label: L("نزاعات مفتوحة", "Open disputes"), value: disputes.filter((d) => d.status === "open" || d.status === "escalated" || d.status === "accepted").length, tone: "danger" },
      ]} />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented size="sm" label={L("عرض", "View")} value={view} onChange={setView} options={[
          { value: "open", label: L("مفتوحة", "Open") }, { value: "receive", label: L("للاستلام", "Receive") }, { value: "money", label: L("فواتير ودفع", "Bills") }, { value: "done", label: L("منتهية", "Done") }, { value: "all", label: L("الكل", "All") },
        ]} />
        <label className="inline-flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4" checked={mine} onChange={(e) => setMine(e.target.checked)} />{L("الفرع الحالي بس", "This branch only")}</label>
      </div>
      {!rows.length ? <Card><EmptyState icon={<ShoppingCart />} title={L("مفيش طلبات هنا", "No orders here")} compact /></Card> : (
        <div className="grid gap-2">
          {rows.map((o) => {
            const s = m.supplierOf(o.supplierId);
            return (
              <button key={o.id} type="button" onClick={() => setSel(o.id)} className="grid gap-2 rounded-2xl border border-line bg-surface p-3 text-start transition-colors hover:bg-surface-2 md:grid-cols-[auto_1fr_auto_auto] md:items-center">
                <span className="num font-mono text-[13px] font-bold">{o.number}</span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{s ? loc(s.name) : "—"} <span className="font-normal text-muted">· {o.branchName}</span></span>
                  <span className="block truncate text-[12.5px] text-muted">{o.lines.length} {L("بند", "lines")} · {dt(o.window.from, lang)} · {L(PAYMENT_LABEL[o.payment.terms].ar, PAYMENT_LABEL[o.payment.terms].en)}{o.source.kind !== "cart" ? ` · ${o.source.kind === "rfq" ? L("من مناقصة", "from RFQ") : o.source.kind}` : ""}</span>
                </span>
                <span className="flex flex-wrap gap-1.5">{awaitingApproval(o) ? <Badge tone="warn" size="sm">{L("مستني موافقة", "Needs approval")}</Badge> : null}<StatusBadge status={o.status} />{o.standing?.active ? <Badge size="sm">{L("متكرر", "Standing")}</Badge> : null}</span>
                <span className="num font-bold md:text-end">{money(o.invoice?.total ?? o.totals.total)}</span>
              </button>
            );
          })}
        </div>
      )}
      {order ? <OrderDialog order={order} supplier={m.supplierOf(order.supplierId) ?? null} disputes={disputes.filter((d) => d.orderId === order.id)} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

function OrderDialog({ order, supplier, disputes, onClose }: { order: MarketOrder; supplier: MarketSupplier | null; disputes: MarketDispute[]; onClose: () => void }) {
  const { L, lang, loc } = useT();
  const money = useMoney();
  const db = useDb();
  const actor = useActor();
  const cart = useCart();
  const { toast } = useToast();
  const { can, role } = useSession();
  const [dlg, setDlg] = useState<null | "receive" | "pay" | "dispute" | "rate" | "doc" | "invoice">(null);
  const [doc, setDoc] = useState<"po" | "grn" | "invoice" | "receipt">("po");
  const [busy, setBusy] = useState(false);
  const manage = can("purchasing.manage");
  const acts = actionsFor(order, "restaurant");
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await f(); toast({ title: ok, tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  const step = order.approval?.steps.find((s) => s.decision === "pending");
  const canApprove = awaitingApproval(order) && !!step && (step.role === role || role === "owner");
  const inv = invoiceTotals(order.lines);
  const due = (order.invoice?.total ?? order.totals.total) - order.payment.paid;
  const flowIdx = ORDER_FLOW.indexOf(order.status === "partially_confirmed" ? "confirmed" : order.status);

  return (
    <Dialog open onClose={onClose} size="xl" title={<span className="inline-flex flex-wrap items-center gap-2"><span className="num">{order.number}</span><StatusBadge status={order.status} /></span>} description={`${supplier ? loc(supplier.name) : ""} · ${order.branchName} · ${dt(order.createdAt, lang)}`}>
      <div className="grid gap-4">
        {/* progress */}
        <ol className="flex gap-1 overflow-x-auto no-scrollbar" aria-label={L("مراحل الطلب", "Order stages")}>
          {ORDER_FLOW.map((s, i) => (
            <li key={s} className={`flex min-w-[74px] flex-1 flex-col gap-1 text-[11px] ${i <= flowIdx ? "text-ink" : "text-faint"}`}>
              <span className={`h-1.5 rounded-full ${i <= flowIdx ? "bg-primary" : "bg-line"}`} />
              {L(STATUS_LABEL[s].ar, STATUS_LABEL[s].en)}
            </li>
          ))}
        </ol>
        <p className="sr-only">{Math.round(progress(order.status) * 100)}%</p>

        {awaitingApproval(order) ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-warn-soft p-3 text-[13px]">
            <ShieldAlert className="size-4" />
            {L(`فوق حد الصرف — مستني موافقة ${step?.role}`, `Above the spend limit — waiting for ${step?.role}`)}
            {canApprove ? (
              <span className="ms-auto flex gap-2">
                <Button size="sm" icon={<CheckCircle2 />} loading={busy} onClick={() => run(() => decideApproval(db, order, role ?? "", "approved", actor), L("اتوافق", "Approved"))}>{L("موافقة", "Approve")}</Button>
                <Button size="sm" variant="danger-soft" icon={<XCircle />} onClick={() => run(() => decideApproval(db, order, role ?? "", "declined", actor), L("اترفض", "Declined"))}>{L("رفض", "Decline")}</Button>
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead className="bg-surface-2 text-muted"><tr>
              <th className="p-2 text-start">{L("الصنف", "Item")}</th><th className="p-2">{L("مطلوب", "Ordered")}</th><th className="p-2">{L("مؤكد", "Confirmed")}</th><th className="p-2">{L("وصل", "Delivered")}</th><th className="p-2">{L("مقبول", "Accepted")}</th><th className="p-2 text-end">{L("السعر", "Price")}</th>
            </tr></thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.id} className="border-t border-line">
                  <td className="p-2"><span className="font-semibold">{l.name}</span> <span className="text-muted">· {l.packLabel}</span>{l.branchId ? <span className="text-muted"> · {l.branchId === order.branchId ? "" : "↗"}</span> : null}</td>
                  <td className="num p-2 text-center">{l.qty}</td>
                  <td className="num p-2 text-center">{l.confirmedQty ?? "—"}</td>
                  <td className="num p-2 text-center">{l.deliveredQty ?? "—"}</td>
                  <td className={`num p-2 text-center ${l.acceptedQty != null && l.acceptedQty < (l.confirmedQty ?? l.qty) ? "text-danger font-bold" : ""}`}>{l.acceptedQty ?? "—"}</td>
                  <td className="num p-2 text-end">{money(l.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Card className="grid gap-1 p-3 text-[13px]">
            <Row k={L("الصافي", "Net")} v={money(order.invoice?.net ?? order.totals.net)} />
            <Row k={L("ضريبة القيمة المضافة", "VAT")} v={money(order.invoice?.vat ?? order.totals.vat)} />
            <Row k={L("الإجمالي", "Total")} v={<b>{money(order.invoice?.total ?? order.totals.total)}</b>} />
            <Row k={L("المدفوع", "Paid")} v={money(order.payment.paid)} />
            {order.payment.dueDate ? <Row k={L("الاستحقاق", "Due")} v={order.payment.dueDate} /> : null}
            {order.escrow ? <Row k={L("محجوز عند سُفرة", "Held in escrow")} v={`${money(order.escrow.held)}${order.escrow.releasedAt ? ` · ${L("اتصرف", "released")}` : ""}`} /> : null}
            {["received", "invoiced", "paid", "closed"].includes(order.status) ? <Row k={L("نسبة التنفيذ", "Fill rate")} v={`${Math.round(fillRate(order) * 100)}%`} /> : null}
          </Card>
          <Card className="grid max-h-52 gap-1.5 overflow-y-auto p-3 text-[12.5px]">
            {[...order.events].reverse().map((e, i) => (
              <p key={i} className="flex gap-2"><span className="num shrink-0 text-muted">{dt(e.at, lang)}</span><span><b>{e.by}</b> · {e.action}{e.note ? ` — ${e.note}` : ""}</span></p>
            ))}
          </Card>
        </div>

        {disputes.length ? (
          <div className="grid gap-2">
            {disputes.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-[13px]">
                <ShieldAlert className="size-4 text-danger" />
                <b>{L("نزاع", "Dispute")}: {d.kind}</b> · {d.status}{d.resolution ? ` · ${d.resolution}` : ""}
                {d.creditNote ? <Badge tone="ok" size="sm">{d.creditNote.no} · {money(d.creditNote.total)}</Badge> : null}
                {manage && (d.status === "accepted") && supplier ? <Button size="sm" className="ms-auto" loading={busy} onClick={() => run(() => settleDispute(db, d, order, supplier, actor), L("اتعمل إشعار دائن", "Credit note issued"))}>{L("إشعار دائن ومرتجع", "Credit note & return")}</Button> : null}
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {manage && acts.includes("receive") ? <Button icon={<ClipboardCheck />} onClick={() => setDlg("receive")}>{L("استلام وفحص", "Receive & QC")}</Button> : null}
          {manage && acts.includes("deliver") ? <Button variant="secondary" loading={busy} onClick={() => run(() => restaurantAct(db, order, "deliver", actor), L("اتسجل الاستلام من المخزن", "Picked up"))}>{L("استلمنا من المخزن", "Picked up")}</Button> : null}
          {manage && order.status === "received" ? <Button variant="secondary" icon={<FileText />} onClick={() => setDlg("invoice")}>{L("سجّل فاتورة المورد", "Record supplier invoice")}</Button> : null}
          {manage && (order.status === "invoiced" || (order.status === "received" && order.payment.terms === "cod")) && due > 0 ? <Button icon={<Wallet />} onClick={() => setDlg("pay")}>{L("سداد", "Pay")}</Button> : null}
          {manage && acts.includes("close") ? <Button variant="secondary" loading={busy} onClick={() => run(() => restaurantAct(db, order, "close", actor), L("اتقفل", "Closed"))}>{L("اقفل الطلب", "Close")}</Button> : null}
          {manage && ["received", "invoiced", "paid", "closed"].includes(order.status) ? <Button variant="outline" icon={<ShieldAlert />} onClick={() => setDlg("dispute")}>{L("نزاع / مرتجع", "Dispute / return")}</Button> : null}
          {["received", "invoiced", "paid", "closed"].includes(order.status) && !order.rating ? <Button variant="outline" icon={<Star />} onClick={() => setDlg("rate")}>{L("قيّم المورد", "Rate supplier")}</Button> : null}
          {acts.includes("cancel") && manage ? <Button variant="danger-soft" loading={busy} onClick={() => run(() => restaurantAct(db, order, "cancel", actor), L("اتلغى", "Cancelled"))}>{L("إلغاء", "Cancel")}</Button> : null}
          <Button variant="ghost" icon={<RotateCcw />} onClick={() => { cart.addMany(order.lines.filter((l) => l.productId && l.packId).map((l) => ({ productId: l.productId!, packId: l.packId!, qty: l.qty }))); toast({ title: L("اتضاف للسلة", "Added to cart"), tone: "success" }); }}>{L("اطلب تاني", "Reorder")}</Button>
          <span className="ms-auto flex flex-wrap gap-1">
            {(["po", ...(order.grn ? ["grn"] : []), ...(order.invoice ? ["invoice"] : []), ...(order.receipts.length ? ["receipt"] : [])] as const).map((k) => (
              <Button key={k} size="sm" variant="ghost" icon={k === "receipt" ? <Receipt /> : <Printer />} onClick={() => { setDoc(k as typeof doc); setDlg("doc"); }}>{k === "po" ? L("أمر الشراء", "PO") : k === "grn" ? L("إذن الاستلام", "GRN") : k === "invoice" ? L("الفاتورة", "Invoice") : L("الإيصال", "Receipt")}</Button>
            ))}
          </span>
        </div>
        {order.rating ? <p className="text-[13px] text-muted">★ {((order.rating.price + order.rating.speed + order.rating.quality + order.rating.packaging + order.rating.communication) / 5).toFixed(1)} {order.rating.note ? `— ${order.rating.note}` : ""}</p> : null}
        <p className="sr-only">{money(inv.total)}</p>
      </div>
      {dlg === "receive" && supplier ? <ReceiveDialog order={order} supplier={supplier} onClose={() => setDlg(null)} /> : null}
      {dlg === "pay" && supplier ? <PayDialog order={order} supplier={supplier} due={due} onClose={() => setDlg(null)} /> : null}
      {dlg === "dispute" ? <DisputeDialog order={order} onClose={() => setDlg(null)} /> : null}
      {dlg === "rate" ? <RateDialog order={order} onClose={() => setDlg(null)} /> : null}
      {dlg === "invoice" && supplier ? <InvoiceDialog order={order} supplier={supplier} onClose={() => setDlg(null)} /> : null}
      {dlg === "doc" ? <DocDialog order={order} supplier={supplier} kind={doc} onClose={() => setDlg(null)} /> : null}
    </Dialog>
  );
}

const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => <p className="flex justify-between gap-3"><span className="text-muted">{k}</span><span className="num">{v}</span></p>;

function ReceiveDialog({ order, supplier, onClose }: { order: MarketOrder; supplier: MarketSupplier; onClose: () => void }) {
  const { L, loc } = useT();
  const db = useDb();
  const actor = useActor();
  const m = useMarket();
  const { toast } = useToast();
  const locations = useLive("storageLocations").data.filter((l) => l.branchId === order.branchId && l.active);
  const items = useLive("stockItems").data;
  const [locationId, setLocationId] = useState(m.rules.find((r) => r.branchId === order.branchId)?.receiveLocationId ?? locations[0]?.id ?? "");
  const [vehicleTemp, setVehicleTemp] = useState("");
  const [lines, setLines] = useState<ReceiveLine[]>(() => order.lines.map((l) => {
    const q = l.deliveredQty ?? l.confirmedQty ?? l.qty;
    return { lineId: l.id, deliveredQty: q, acceptedQty: q, stockItemId: l.stockItemId ?? items.find((i) => i.marketKey && i.marketKey === l.key)?.id ?? null, temp: null, expiresOn: null, look: "ok" };
  }));
  const [note, setNote] = useState("");
  const [invoiceNow, setInvoiceNow] = useState(pref<boolean>(m.prefs, "fin.autoInvoice"));
  const [invoiceNo, setInvoiceNo] = useState("");
  const [disputeShort, setDisputeShort] = useState(pref<boolean>(m.prefs, "fin.autoDispute"));
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<ReceiveLine>) => setLines((xs) => xs.map((x, j) => (j === i ? { ...x, ...p, ...(p.deliveredQty != null && x.acceptedQty > p.deliveredQty ? { acceptedQty: p.deliveredQty } : {}) } : x)));
  const short = lines.filter((l, i) => l.acceptedQty < (order.lines[i].confirmedQty ?? order.lines[i].qty)).length;
  const submit = async () => {
    setBusy(true);
    try {
      await receiveOrder(db, order, supplier, { locationId, vehicleTemp: vehicleTemp ? Number(vehicleTemp) : null, lines, photos: [], note, invoiceNow, invoiceNo, disputeShort }, actor);
      toast({ title: L("اتسجل إذن الاستلام ودخل المخزن", "GRN recorded — stock updated"), tone: "success" });
      onClose();
    } catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={L(`استلام ${order.number}`, `Receive ${order.number}`)} description={L("اكتب اللي وصل فعلاً واللي اتقبل بعد الفحص (حرارة، صلاحية، شكل).", "Enter what arrived and what passed QC (temperature, expiry, look).")}
      footer={<div className="flex w-full items-center gap-2">{short ? <Badge tone="warn">{L(`${short} بند ناقص/مرفوض`, `${short} short/refused`)}</Badge> : <Badge tone="ok">{L("كله تمام", "All good")}</Badge>}<Button className="ms-auto" loading={busy} onClick={submit}>{L("سجّل الاستلام", "Post GRN")}</Button></div>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label={L("المخزن المستلم", "Receiving store")} value={locationId} onChange={(e) => setLocationId(e.target.value)} options={locations.map((l) => ({ value: l.id, label: loc(l.name) }))} />
          <Input label={L("حرارة العربية (°م)", "Vehicle temp (°C)")} inputMode="decimal" value={vehicleTemp} onChange={(e) => setVehicleTemp(e.target.value)} />
        </div>
        <div className="grid gap-2">
          {order.lines.map((l, i) => (
            <div key={l.id} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1.3fr_repeat(4,minmax(0,1fr))] sm:items-end">
              <div className="min-w-0 text-[13px]"><p className="truncate font-semibold">{l.name}</p><p className="text-muted">{l.packLabel} · {L("مؤكد", "confirmed")} <span className="num">{l.confirmedQty ?? l.qty}</span></p>
                <select className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-1 text-[12px]" value={lines[i].stockItemId ?? ""} onChange={(e) => set(i, { stockItemId: e.target.value || null })} aria-label={L("صنف المخزن", "Stock item")}>
                  <option value="">{L("— مش صنف مخزن —", "— not a stock item —")}</option>
                  {items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{loc(x.name)}</option>)}
                </select>
              </div>
              <Input label={L("وصل", "Arrived")} inputMode="decimal" value={String(lines[i].deliveredQty)} onChange={(e) => set(i, { deliveredQty: Number(e.target.value) || 0 })} />
              <Input label={L("مقبول", "Accepted")} inputMode="decimal" value={String(lines[i].acceptedQty)} onChange={(e) => set(i, { acceptedQty: Math.min(lines[i].deliveredQty, Number(e.target.value) || 0) })} />
              <Input label={L("حرارة", "Temp")} inputMode="decimal" value={lines[i].temp ?? ""} onChange={(e) => set(i, { temp: e.target.value === "" ? null : Number(e.target.value) })} />
              <Input type="date" label={L("صلاحية", "Expiry")} value={lines[i].expiresOn ?? ""} onChange={(e) => set(i, { expiresOn: e.target.value || null })} />
            </div>
          ))}
        </div>
        <Textarea label={L("ملاحظات الاستلام", "Receiving notes")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <Switch checked={invoiceNow} onChange={setInvoiceNow} label={L("سجّل فاتورة المورد دلوقتي (قيد في الحسابات)", "Post the supplier invoice now (journal)")} />
        {invoiceNow ? <Input label={L("رقم فاتورة المورد", "Supplier invoice no.")} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder={`${supplier.slug.slice(0, 3).toUpperCase()}-${order.number}`} /> : null}
        <Switch checked={disputeShort} onChange={setDisputeShort} label={L("افتح نزاع تلقائي للناقص/المرفوض", "Open a dispute for short / refused")} />
      </div>
    </Dialog>
  );
}

function InvoiceDialog({ order, supplier, onClose }: { order: MarketOrder; supplier: MarketSupplier; onClose: () => void }) {
  const { L } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const money = useMoney();
  const [no, setNo] = useState("");
  const inv = invoiceTotals(order.lines);
  return (
    <Dialog open onClose={onClose} size="sm" title={L("فاتورة المورد", "Supplier invoice")} footer={<Button onClick={async () => { try { await recordInvoice(db, order, supplier, no, actor); toast({ title: L("اتسجلت", "Recorded"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("سجّل", "Record")}</Button>}>
      <div className="grid gap-3"><Input label={L("رقم الفاتورة", "Invoice no.")} value={no} onChange={(e) => setNo(e.target.value)} /><p className="text-[13px]">{L("على المقبول بس:", "On accepted quantities:")} <b className="num">{money(inv.total)}</b> ({L("ضريبة", "VAT")} <span className="num">{money(inv.vat)}</span>)</p></div>
    </Dialog>
  );
}

function PayDialog({ order, supplier, due, onClose }: { order: MarketOrder; supplier: MarketSupplier; due: number; onClose: () => void }) {
  const { L, loc } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const accounts = moneyAccounts(useLive("finAccounts").data);
  const [moneyId, setMoneyId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState(due);
  const [method, setMethod] = useState("cash");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { const no = await payOrder(db, order, supplier, { moneyId, amount, method, ref }, actor); toast({ title: L(`اتسدد — إيصال ${no}`, `Paid — receipt ${no}`), tone: "success" }); onClose(); }
    catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="sm" title={L("سداد للمورد", "Pay supplier")} description={loc(supplier.name)} footer={<Button loading={busy} disabled={!moneyId} onClick={submit}>{L("ادفع", "Pay")}</Button>}>
      <div className="grid gap-3">
        {!accounts.length ? <p className="rounded-xl bg-warn-soft p-2 text-[13px]">{L("مفيش خزينة أو بنك في دليل الحسابات", "No cash or bank account in the chart of accounts")}</p> : null}
        <Select label={L("من", "From")} value={moneyId} onChange={(e) => setMoneyId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: `${a.code} · ${loc(a.name)}` }))} />
        <MoneyInput label={L("المبلغ", "Amount")} value={amount} onChange={setAmount} />
        <Select label={L("الطريقة", "Method")} value={method} onChange={(e) => setMethod(e.target.value)} options={[{ value: "cash", label: L("نقدي", "Cash") }, { value: "bank", label: L("تحويل بنكي", "Bank transfer") }, { value: "instapay", label: "InstaPay" }, { value: "wallet", label: L("محفظة", "Wallet") }, { value: "cheque", label: L("شيك", "Cheque") }]} />
        <Input label={L("مرجع", "Reference")} value={ref} onChange={(e) => setRef(e.target.value)} />
      </div>
    </Dialog>
  );
}

function DisputeDialog({ order, onClose }: { order: MarketOrder; onClose: () => void }) {
  const { L } = useT();
  const db = useDb();
  const actor = useActor();
  const money = useMoney();
  const { toast } = useToast();
  const [kind, setKind] = useState<DisputeKind>("quality");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [returnGoods, setReturnGoods] = useState(true);
  const lines = order.lines.filter((l) => (qty[l.id] ?? 0) > 0).map((l) => ({ lineId: l.id, qty: qty[l.id], amount: Math.round(qty[l.id] * l.price) }));
  const total = lines.reduce((a, l) => a + l.amount, 0);
  return (
    <Dialog open onClose={onClose} size="lg" title={L("نزاع / مرتجع", "Dispute / return")} footer={<div className="flex w-full items-center"><span className="num font-bold">{money(total)}</span><Button className="ms-auto" onClick={async () => { try { await openDispute(db, order, { kind, lines, note, photos: [], returnGoods }, actor); toast({ title: L("اتبعت للمورد", "Sent to the supplier"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("افتح النزاع", "Open dispute")}</Button></div>}>
      <div className="grid gap-3">
        <Select label={L("السبب", "Reason")} value={kind} onChange={(e) => setKind(e.target.value as DisputeKind)} options={[
          { value: "quality", label: L("جودة", "Quality") }, { value: "missing", label: L("ناقص", "Missing") }, { value: "wrong_qty", label: L("كمية غلط", "Wrong quantity") }, { value: "damaged", label: L("تالف", "Damaged") }, { value: "price", label: L("سعر غلط", "Wrong price") },
        ]} />
        {order.lines.map((l) => (
          <div key={l.id} className="flex items-center gap-2 text-[13px]"><span className="min-w-0 flex-1 truncate">{l.name} · {l.packLabel}</span>
            <Input wrapClassName="w-24" inputMode="decimal" aria-label={L("الكمية", "Qty")} value={qty[l.id] ?? ""} onChange={(e) => setQty((x) => ({ ...x, [l.id]: Math.min(l.acceptedQty ?? l.qty, Number(e.target.value) || 0) }))} />
          </div>
        ))}
        <Textarea label={L("التفاصيل", "Details")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <Switch checked={returnGoods} onChange={setReturnGoods} label={L("البضاعة هترجع للمورد (مرتجع مشتريات)", "Goods go back (purchase return)")} />
      </div>
    </Dialog>
  );
}

function RateDialog({ order, onClose }: { order: MarketOrder; onClose: () => void }) {
  const { L } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [r, setR] = useState({ price: 5, speed: 5, quality: 5, packaging: 5, communication: 5 });
  const [note, setNote] = useState("");
  const labels: Record<keyof typeof r, string> = { price: L("السعر", "Price"), speed: L("السرعة", "Speed"), quality: L("الجودة", "Quality"), packaging: L("التغليف", "Packaging"), communication: L("التواصل", "Communication") };
  return (
    <Dialog open onClose={onClose} size="sm" title={L("قيّم المورد", "Rate the supplier")} footer={<Button onClick={async () => { try { await rateOrder(db, order, { ...r, note }, actor); toast({ title: L("شكراً", "Thanks"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("حفظ", "Save")}</Button>}>
      <div className="grid gap-2">
        {(Object.keys(r) as (keyof typeof r)[]).map((k) => (
          <div key={k} className="flex items-center justify-between gap-2 text-[13px]"><span>{labels[k]}</span>
            <span className="flex gap-0.5" role="radiogroup" aria-label={labels[k]}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={r[k] === n} aria-label={`${n}`} onClick={() => setR((x) => ({ ...x, [k]: n }))} className={`text-xl ${n <= r[k] ? "text-brass" : "text-line-strong"}`}>★</button>)}</span>
          </div>
        ))}
        <Textarea label={L("ملاحظة", "Note")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}

/** printable PO / GRN / tax invoice / receipt */
function DocDialog({ order, supplier, kind, onClose }: { order: MarketOrder; supplier: MarketSupplier | null; kind: "po" | "grn" | "invoice" | "receipt"; onClose: () => void }) {
  const { L, lang, loc } = useT();
  const money = useMoney();
  const title = kind === "po" ? L("أمر شراء", "Purchase order") : kind === "grn" ? L("إذن استلام", "Goods received note") : kind === "invoice" ? L("فاتورة ضريبية", "Tax invoice") : L("إيصال سداد", "Payment receipt");
  const no = kind === "po" ? order.number : kind === "grn" ? order.grn?.no : kind === "invoice" ? order.invoice?.no : order.receipts.at(-1)?.no;
  const qtyOf = (l: MarketOrder["lines"][number]) => (kind === "po" ? l.qty : kind === "grn" ? l.acceptedQty ?? 0 : l.acceptedQty ?? l.confirmedQty ?? l.qty);
  const vat = useMemo(() => vatByRate(order.lines, qtyOf), [order.lines, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const net = order.lines.reduce((a, l) => a + Math.round(qtyOf(l) * l.price), 0);
  const vatSum = vat.reduce((a, v) => a + v.vat, 0);
  return (
    <Dialog open onClose={onClose} size="lg" title={title} footer={<Button icon={<Printer />} onClick={() => window.print()}>{L("اطبع", "Print")}</Button>}>
      <article className="grid gap-3 text-[13px] print:text-black" aria-label={title}>
        <header className="flex flex-wrap justify-between gap-2 border-b border-line pb-2">
          <div><p className="text-[16px] font-extrabold">{title} <span className="num">{no}</span></p><p className="text-muted">{dt(kind === "grn" ? order.grn?.at : kind === "receipt" ? order.receipts.at(-1)?.at : order.createdAt, lang)}</p></div>
          <div className="text-end"><p className="font-bold">{supplier ? loc(supplier.name) : ""}</p><p className="text-muted">{L("س.ت", "CR")} {supplier?.crNo} · {L("ب.ض", "Tax ID")} {supplier?.taxId}</p></div>
        </header>
        <p>{L("إلى", "To")}: <b>{order.restaurantName}</b> — {order.branchName}</p>
        {kind === "receipt" ? (
          <div className="grid gap-1">{order.receipts.map((r) => <p key={r.no} className="flex justify-between"><span>{r.no} · {r.method}</span><span className="num font-bold">{money(r.amount)}</span></p>)}</div>
        ) : (
          <table className="w-full">
            <thead className="text-muted"><tr><th className="text-start">{L("الصنف", "Item")}</th><th>{L("الكمية", "Qty")}</th><th>{L("السعر", "Price")}</th><th className="text-end">{L("القيمة", "Value")}</th></tr></thead>
            <tbody>{order.lines.map((l) => <tr key={l.id} className="border-t border-line"><td>{l.name} · {l.packLabel}</td><td className="num text-center">{qtyOf(l)}</td><td className="num text-center">{money(l.price)}</td><td className="num text-end">{money(Math.round(qtyOf(l) * l.price))}</td></tr>)}</tbody>
          </table>
        )}
        {kind !== "receipt" ? (
          <footer className="grid justify-end gap-0.5 border-t border-line pt-2 text-end">
            <p>{L("الصافي", "Net")} <span className="num">{money(net)}</span></p>
            {vat.filter((v) => v.vat).map((v) => <p key={v.bp}>{L(`ضريبة ${v.bp / 100}%`, `VAT ${v.bp / 100}%`)} <span className="num">{money(v.vat)}</span></p>)}
            <p className="text-[15px] font-extrabold">{L("الإجمالي", "Total")} <span className="num">{money(net + vatSum)}</span></p>
            {kind === "grn" && order.grn ? <p className="text-muted">{L("استلم", "Received by")}: {order.grn.by}{order.grn.shortLines ? ` · ${order.grn.shortLines} ${L("بند ناقص", "short")}` : ""}</p> : null}
          </footer>
        ) : null}
      </article>
    </Dialog>
  );
}
