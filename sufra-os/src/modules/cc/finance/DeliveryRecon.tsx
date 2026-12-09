/**
 * مطابقة شركات التوصيل والعمولات (Saqr 2026-11-25): لكل حساب تحت التحصيل (طلبات، الفيزا، المحافظ…) وكل شهر،
 * قديش دخل مبيعات، وقديش اتسوى (مستلم + عمولة + ضريبتها)، والباقي اللي لسه ما وصلش،
 * ونسبة العمولة النهائية المخصومة بعد ما يتقفل حساب الشهر.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Bike, Lock, Percent, Receipt, Wallet } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { Receipt as PosReceipt } from "@/data/types";
import { Button, Dialog } from "@/ui";
import { payMethodsOf } from "./payMethods";
import { SettleDialog, type SettleMode } from "./Sales";
import { useFinPerms } from "./perms";
import { cn } from "@/lib/cn";
import { Badge, Card, EmptyState, Select } from "@/ui";
import { ExportButton } from "../ui";
import { deliveryRecon, type ReconMonth } from "./analysis";
import { periodStatus } from "./journal";
import { SETTLEMENT, waitingAccounts } from "./sales";
import { Tiles } from "./Summaries";
import { fmt, GroupTitle, Toolbar } from "./ui";
import { useFinance } from "./useFinance";

const pc = (bp: number | null) => (bp == null ? "—" : `${(bp / 100).toFixed(2)}%`);
const monthName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric" }).format(new Date(`${m}-15T12:00:00Z`));

export default function DeliveryRecon() {
  const fin = useFinance();
  const docs = useLive("finDocs", { where: { kind: SETTLEMENT } }).data;
  const accounts = useMemo(() => waitingAccounts(fin.ix.ordered()), [fin.ix]);
  // طلبات أول شي لو موجود
  const first = accounts.find((a) => /طلبات|talabat/i.test(`${a.name.ar} ${a.name.en}`)) ?? accounts[0];
  const [accountId, setAccountId] = useState("");
  const id = accountId || first?.id || "";
  const rows = useMemo(() => (id ? deliveryRecon(id, fin.entries, docs) : []), [id, fin.entries, docs]);
  const periodClosed = (m: string) => periodStatus(fin.settings, `${m}-01`) !== "open";
  // الشهر بيتقفل بالملخص الشهري (إقفال شهر، Saqr 2026-12-04) أو بإقفال الفترة
  const closed = (m: string) => periodClosed(m) || !!rows.find((r) => r.month === m)?.closedByStatement;
  const can = useFinPerms().has("vouchers");
  const [settle, setSettle] = useState<{ mode: SettleMode; month?: string } | null>(null);
  const [bills, setBills] = useState<string | null>(null);
  // آخر شهر اتقفل حسابه واتسوى: هو اللي نسبته نهائية
  const last = rows.find((r) => closed(r.month) && r.settled > 0) ?? rows.find((r) => r.settled > 0) ?? null;
  const totals = rows.reduce((t, r) => ({ settled: t.settled + r.settled, fee: t.fee + r.commission + r.commissionVat, open: t.open + r.open }), { settled: 0, fee: 0, open: 0 });

  if (!accounts.length) return <Card><EmptyState icon={<Bike />} title="ما فيه حسابات تحت التحصيل" body="حسابات طلبات والفيزا والمحافظ بتنعمل من شجرة الحسابات، وبتتربط بقنوات البيع وطرق الدفع." /></Card>;

  return (
    <div className="grid gap-5">
      <Toolbar note="كل دفعة بتحولها الشركة: «دفعة تحت الحساب». ولما الملخص الشهري يوصل: «إقفال الشهر»."
        actions={<>{can && id ? <><Button size="sm" icon={<Wallet />} onClick={() => setSettle({ mode: "payment" })}>دفعة تحت الحساب</Button><Button size="sm" variant="secondary" icon={<Lock />} onClick={() => setSettle({ mode: "close" })}>إقفال شهر</Button></> : null}<ExportButton size="sm" file="مطابقة التوصيل" head={["الشهر", "المبيعات", "المسوّى", "المستلم", "العمولة", "ضريبة العمولة", "نسبة العمولة النهائية %", "الباقي", "الحالة"]}
          rows={() => rows.map((r) => [r.month, r.sales / 100000, r.settled / 100000, r.received / 100000, r.commission / 100000, r.commissionVat / 100000, r.rateBp == null ? "" : r.rateBp / 100, r.open / 100000, closed(r.month) ? "مقفول" : "مفتوح"])} /></>}>
        <Select label="الحساب" className="w-64" value={id} onChange={(e) => setAccountId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.name.ar }))} />
      </Toolbar>

      <Tiles title={last ? `${monthName(last.month)}${closed(last.month) ? " · مقفول" : " · لسه مفتوح"}` : "النسبة النهائية"} tiles={[
        { label: "نسبة العمولة النهائية", value: pc(last?.rateBp ?? null), sub: last ? "العمولة وضريبتها ÷ المبيعات المسواة" : "بتطلع بعد أول تسوية", icon: <Percent />, tone: "brass" },
        { label: "العمولة المخصومة", value: fmt(last ? last.commission + last.commissionVat : 0), sub: last ? `منها ضريبة ${fmt(last.commissionVat)}` : "", icon: <Receipt /> },
        { label: "المستلم فعلاً", value: fmt(last?.received ?? 0), icon: <Wallet /> },
        { label: "لسه ما اتسواش (كل الشهور)", value: fmt(totals.open), sub: totals.settled ? `متوسط النسبة ${pc(Math.round((totals.fee / totals.settled) * 10_000))}` : "", icon: <AlertTriangle />, tone: totals.open > 0 ? "warn" : "ok" },
      ]} />

      <section className="grid gap-2.5">
        <GroupTitle>كل شهر</GroupTitle>
        {rows.length ? (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[14px]">
              <thead><tr className="text-[12.5px] text-muted">{["الشهر", "المبيعات", "في الملخص", "المسوّى", "المستلم", "العمولة + الضريبة", "خصومات تانية", "النسبة النهائية", "الباقي", ""].map((h, i) => <th key={h || i} className={cn("border-b border-line px-3 py-2.5 font-semibold", i && i < 9 ? "text-end" : "text-start")}>{h}</th>)}</tr></thead>
              <tbody>{rows.map((r: ReconMonth) => (
                <tr key={r.month} className="border-t border-line/60">
                  <td className="px-3 py-2 font-semibold">{monthName(r.month)}</td>
                  <td className="num px-3 py-2 text-end" dir="ltr"><button type="button" className="underline-offset-2 hover:underline" title="فواتير الشهر" onClick={() => setBills(r.month)}>{fmt(r.sales, "—")}</button></td>
                  <td className={cn("num px-3 py-2 text-end", r.statementSales != null && r.statementSales !== r.sales ? "font-semibold text-warn" : "")} dir="ltr" title={r.statementSales != null && r.statementSales !== r.sales ? `الفرق ${fmt(r.statementSales - r.sales)}` : undefined}>{r.statementSales != null ? fmt(r.statementSales) : "—"}</td>
                  <td className="num px-3 py-2 text-end" dir="ltr">{fmt(r.settled, "—")}</td>
                  <td className="num px-3 py-2 text-end" dir="ltr">{fmt(r.received, "—")}</td>
                  <td className="num px-3 py-2 text-end" dir="ltr">{fmt(r.commission + r.commissionVat, "—")}</td>
                  <td className="num px-3 py-2 text-end" dir="ltr">{fmt(r.other ?? 0, "—")}</td>
                  <td className="num px-3 py-2 text-end font-bold" dir="ltr">{pc(r.rateBp)}</td>
                  <td className={cn("num px-3 py-2 text-end font-semibold", r.open > 0 ? "text-warn" : r.open < 0 ? "text-danger" : "text-muted")} dir="ltr">{fmt(r.open, "0.00")}</td>
                  <td className="px-3 py-2"><div className="flex items-center gap-1.5">{closed(r.month) ? <Badge size="sm" tone="ok"><Lock className="size-3" /> {r.closedByStatement ? "اتقفل بالملخص" : "مقفول"}</Badge> : <Badge size="sm" tone="neutral">مفتوح{r.payments ? ` · ${r.payments} دفعة` : ""}</Badge>}
                    {can && !r.closedByStatement ? <Button size="sm" variant="ghost" onClick={() => setSettle({ mode: "close", month: r.month })}>إقفال</Button> : null}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
        ) : <Card><EmptyState compact icon={<Bike />} title="ما فيه حركة على هالحساب" body="المبيعات بتدخله من ورديات الكاشير، والتسويات بتطلعها." /></Card>}
        {settle ? <SettleDialog fin={fin} fromId={id} mode={settle.mode} month={settle.month} onClose={() => setSettle(null)} onSaved={() => setSettle(null)} /> : null}
        {bills ? <MonthBills accountId={id} month={bills} closed={closed(bills)} onClose={() => setBills(null)} /> : null}
        <p className="text-[13px] text-muted">
          النسبة بتصير نهائية لما يتسجل كشف الشهر كله ويتقفل الشهر من <Link to="/finance/close" className="font-semibold text-brass hover:underline">الإقفال</Link>. الباقي الموجب يعني فلوس لسه عند الشركة، والسالب يعني اتسوى أكتر من المسجل.
        </p>
      </section>
    </div>
  );
}

/** فواتير الشهر على حساب التسوية (Saqr 2026-12-04): كل فاتورة اتدفعت بطريقة دفع مربوطة بالحساب، واتسوت ولا لأ */
function MonthBills({ accountId, month, closed, onClose }: { accountId: string; month: string; closed: boolean; onClose: () => void }) {
  const db = useDb();
  const fin = useFinance();
  const [rows, setRows] = useState<PosReceipt[] | null>(null);
  const pms = useMemo(() => new Set(payMethodsOf(fin.settings, "sales").filter((m) => m.accountId === accountId).map((m) => m.id)), [fin.settings, accountId]);
  useEffect(() => {
    const next = new Date(`${month}-01T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1);
    void db.list("receipts", { gte: { issuedAt: `${month}-01` }, lte: { issuedAt: next.toISOString().slice(0, 10) } }).then(setRows).catch(() => setRows([]));
  }, [db, month]);
  const list = (rows ?? []).filter((r) => r.issuedAt.slice(0, 7) === month && r.payments.some((p) => p.payMethodId && pms.has(p.payMethodId)));
  const amt = (r: PosReceipt) => (r.kind === "RC" ? -1 : 1) * r.payments.filter((p) => p.payMethodId && pms.has(p.payMethodId)).reduce((a, p) => a + p.amount, 0);
  const total = list.reduce((a, r) => a + amt(r), 0);
  return (
    <Dialog open onClose={onClose} size="lg" title={`فواتير ${monthName(month)}`} description={`${list.length} فاتورة · ${fmt(total)} · ${closed ? "اتسوت" : "تحت التسوية"}`}>
      {rows == null ? <p className="text-[14px] text-muted">جاري التحميل…</p> : list.length ? (
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full text-[13.5px]">
            <thead><tr className="text-[12.5px] text-muted"><th className="p-2 text-start">الفاتورة</th><th className="p-2 text-start">الطلب</th><th className="p-2 text-start">التاريخ</th><th className="p-2 text-end">المبلغ</th><th className="p-2 text-start">الحالة</th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.id} className="border-t border-line/60">
                <td className="num p-2" dir="ltr">{r.receiptNo}{r.kind === "RC" ? " (مرتجع)" : ""}</td>
                <td className="num p-2">{(r as PosReceipt & { orderRef?: string | null }).orderRef ?? "—"}</td>
                <td className="num p-2" dir="ltr">{r.issuedAt.slice(0, 16).replace("T", " ")}</td>
                <td className="num p-2 text-end" dir="ltr">{fmt(amt(r))}</td>
                <td className="p-2">{closed ? <Badge size="sm" tone="ok">اتسوت</Badge> : <Badge size="sm" tone="warn">تحت التسوية</Badge>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <EmptyState compact icon={<Receipt />} title="مفيش فواتير بطريقة دفع مربوطة بالحساب ده في الشهر ده" body="الفواتير بتظهر هنا لما تتدفع في الكاشير بطريقة دفع حسابها «تحت التسوية» (من أول النهارده)." />}
    </Dialog>
  );
}
