/** Shift & drawer: open with a float, paid in/out, no-sale, X report, blind close → Z report with over/short. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { AlertTriangle, ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Banknote, FileBarChart2, Inbox, Lock, PackageOpen, Printer, Vault, Wallet } from "lucide-react";
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { CashMoveKind } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, major, type Units } from "@/lib/money";
import { methodCounts, methodExpects, withDefined, type MethodExpect } from "./methodCount";
import { clock, ago } from "@/lib/time";
import { printNode } from "@/lib/receipt";
import { PageHeader } from "@/shell/PageHeader";
import { AnimatedMoney, Badge, Button, Card, CardHeader, Dialog, EmptyState, Input, StatTile, useReduced, useToast } from "@/ui";
import { MoneyKeypad } from "./components/bits";
import { OpenShiftDialog } from "./components/OpenShiftDialog";
import { ZReportView } from "./components/ZReportView";
import { TipPoolCard } from "./components/TipPoolCard";
import { ReasonPicker } from "./components/LineSheet";
import { buildZ, driverFeesOf, looseReceipts, cashMove, closeShift, setDeviceCode, withDriverFees, withTill, zToUnits, type ZReportU } from "./sale";
import { methodsOf } from "@/modules/cc/finance/delivery";
import { useShift, useStaffNames } from "./usePos";
import { ShiftBranch } from "./components/ShiftBranch";
import { listsOf } from "@/modules/cc/lib";
import { printOf } from "@/modules/cc/print/setup";
import { queueNodePrint, viaStation } from "@/modules/cc/print/station";
import { openCashDrawer } from "./drawer";
import { DEFAULT_DRAWER_REASONS } from "@/modules/cc/constants/OpsConstants";
import { memberCan } from "@/modules/cc/perms";
import { activePayMethods, payMethodsOf, tenderOf, zMethodNames } from "@/modules/cc/finance/payMethods";
import { onInBranch } from "@/data/channels";
import { useShiftOwner } from "./shiftOwner";
import { DayClosePanel } from "./components/DayCloseParts";
import { zChannelOf, zDetail } from "./zDetail";
import { openDayStart, useDayCloses } from "./workDays";
import { SafeMoveDialog, useSafeMoveFlow } from "./components/SafeParts";
import { boxOf, boxWarn, type SafeDir } from "./safeMoves";
import { useDevices } from "@/modules/cc/devices/model";

// فئات العملة من ثوابت النظام > الحسابات, biggest first

/** عد الدرج لإقفال الوردية: نفس شاشة فتح الوردية، مبلغ واحد بلوحة الأرقام أو الكيبورد وزر «افتح الصندوق». Blind: the expected amount is not shown. */
function CountDialog({ open, onClose, onDone, onKick, methods }: { open: boolean; onClose: () => void; onDone: (u: Units, counts: Record<string, Units>) => void; onKick: () => void; methods: MethodExpect[] }) {
  const { L, lang } = useT();
  const [total, setTotal] = useState<Units>(0);
  // إجمالي كل طريقة دفع تانية: فودافون، انستاباي…
  const [txt, setTxt] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) (setTotal(0), setTxt({}));
  }, [open]);
  const counts = Object.fromEntries(methods.map((m) => [m.key, major(Number((txt[m.key] ?? "").replace(/[^\d.]/g, "")) || 0)])) as Record<string, Units>;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={L("عِد الدرج", "Count the drawer")}
      description={L("عدّ الكاش اللي في الدرج واكتب المبلغ (عدّ أعمى)", "Count the cash in the drawer and type the amount (blind count)")}
      footer={
        <Button size="lg" block variant="danger" icon={<Lock className="size-5" />} onClick={() => onDone(total, counts)}>
          {L("اقفل الوردية", "Close shift")} · {formatMoney(total, { lang })}
        </Button>
      }
    >
      <div className="grid gap-3">
        <div className="rounded-2xl bg-surface-2 px-4 py-3 text-center">
          <div className="text-[12.5px] font-semibold text-muted">{L("المعدود", "Counted")}</div>
          <AnimatedMoney value={total} className="text-[32px] font-semibold" />
        </div>
        <MoneyKeypad value={total} onChange={setTotal} />
        {methods.length ? (
          <div className="grid gap-2 rounded-2xl bg-surface-2 p-3">
            <div className="text-[12.5px] font-semibold text-muted">{L("إجمالي طرق الدفع التانية", "Other payment methods")}</div>
            {methods.map((m) => (
              <label key={m.key} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{m.label}</span>
                <Input inputMode="decimal" value={txt[m.key] ?? ""} onChange={(e) => setTxt((t) => ({ ...t, [m.key]: e.target.value }))} placeholder="0" className="w-32 text-center num" />
              </label>
            ))}
          </div>
        ) : null}
        <Button variant="secondary" block icon={<Inbox className="size-5" />} onClick={onKick}>
          {L("افتح الصندوق", "Open the drawer")}
        </Button>
      </div>
    </Dialog>
  );
}

function MoveDialog({ kind, onClose, onDone, setReasons }: { kind: CashMoveKind | null; onClose: () => void; onDone: (amount: Units, reason: string) => void; setReasons: { in: string[]; out: string[]; no_sale: string[] } }) {
  const { L, lang } = useT();
  const [amount, setAmount] = useState<Units>(0);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (kind) (setAmount(0), setReason(""));
  }, [kind]);
  // أسباب حركات الدرج من اعدادات التشغيل > الكاشير
  const reasons = (kind ? setReasons[kind] : []).map((r) => ({ ar: r, en: r }));
  return (
    <Dialog
      open={!!kind}
      onClose={onClose}
      size="sm"
      title={kind === "in" ? L("إيداع في الدرج", "Paid in") : kind === "out" ? L("صرف من الدرج", "Paid out") : L("فتح الدرج بدون بيع", "No-sale drawer open")}
      footer={
        <Button size="lg" block disabled={!reason.trim() || (kind !== "no_sale" && !amount)} onClick={() => onDone(amount, reason)}>
          {kind === "no_sale" ? L("افتح الدرج", "Open drawer") : `${L("سجّل", "Record")} ${formatMoney(amount, { lang })}`}
        </Button>
      }
    >
      <div className="grid gap-4">
        {kind !== "no_sale" ? (
          <>
            <div className="rounded-2xl bg-surface-2 px-4 py-2 text-center">
              <AnimatedMoney value={amount} className="text-[28px] font-semibold" />
            </div>
            <MoneyKeypad value={amount} onChange={setAmount} />
          </>
        ) : null}
        {/* سبب تاني يكتبه الكاشير جنب الأسباب المتحددة */}
        <ReasonPicker reasons={reasons} value={reason} onChange={setReason} />
      </div>
    </Dialog>
  );
}

export default function ShiftPage() {
  const { L, lang, loc } = useT();
  const db = useDb();
  const approve = useApproval();
  const { toast } = useToast();
  const { restaurant, staff, branchId: sessionBranch } = useSession();
  const reduced = useReduced();
  const { device, shift } = useShift();
  const names = useStaffNames();
  const stations = useLive("kitchenStations").data;
  const ownReceipts = useLive("receipts", { where: { shiftId: shift?.id ?? "-" } }, { enabled: !!shift }).data;
  const looseRows = useLive("receipts", shift ? looseReceipts(shift) : { where: { shiftId: "-" } }, { enabled: !!shift }).data;
  const receipts = useMemo(() => [...ownReceipts, ...looseRows], [ownReceipts, looseRows]);
  const moves = useLive("cashMovements", { where: { shiftId: shift?.id ?? "-" }, orderBy: [{ field: "createdAt", dir: "desc" }] }, { enabled: !!shift }).data;
  // ورديات سابقة = ورديات يوم الشغل بس; the day starts 5 AM Cairo
  // بعد إقفال اليوم الورديات السابقة بتبقى ورديات اليوم الجديد بس: from the closes, live
  const dayCloses = useDayCloses(sessionBranch ?? shift?.branchId ?? null, device);
  const dayFrom = openDayStart(dayCloses).fromAt;
  const history = useLive("shifts", { where: { device, status: "closed" }, gte: { closedAt: dayFrom }, orderBy: [{ field: "closedAt", dir: "desc" }], limit: 20 }).data;
  const [dlg, setDlg] = useState<null | "open" | "count" | "device" | CashMoveKind>(null);
  const [report, setReport] = useState<{ z: ZReportU; kind: "X" | "Z"; zNumber: number | null; cashier: string | null } | null>(null);
  const [dev, setDev] = useState(device);
  // قفل العهدة: الفواتير المفتوحة في الفرع، تتقفل الأول أو تترحل بإجماليها حسب اعدادات التشغيل > التوصيل
  const mfgSettings = useLive("mfgSettings").data[0] ?? null;
  const opsSetup = printOf(listsOf(mfgSettings), shift?.branchId ?? null);
  const closeMode = opsSetup.deliveryClose ?? "carry";
  const drawerReasons = opsSetup.drawerReasons ?? DEFAULT_DRAWER_REASONS;
  // المتوقع في الدرج وأي رقم كاش بصلاحية
  const seeCash = memberCan(staff, listsOf(mfgSettings), "pos.expected");
  // مبيعات الوردية متخفية عن الكاشير، وبتظهر بصلاحية
  const seeSales = memberCan(staff, listsOf(mfgSettings), "pos.shiftSales");
  // خانة إقفال اليوم في الوردية بصلاحية «إقفال اليوم» بس، والكاشير يقفل من زرار القفل بالرقم السري
  const seeDayClose = memberCan(staff, listsOf(mfgSettings), "pos.dayClose");
  const seeBoxes = memberCan(staff, listsOf(mfgSettings), "pos.boxView");
  const owner = useShiftOwner(shift);
  const allOpen = useLive("checks", { where: { status: ["open", "bill_requested"], ...(shift?.branchId ? { branchId: shift.branchId } : {}) } }, { enabled: !!shift }).data;
  const allOrders = useLive("orders", { where: { checkId: allOpen.length ? allOpen.map((c) => c.id) : ["-"] } }, { enabled: !!shift && allOpen.length > 0 }).data;
  // الفاتورة اللي مفيهاش أصناف لاغية، مش مفتوحة
  const linesQ = useLive("orderItems", { where: { orderId: allOrders.length ? allOrders.map((o) => o.id) : ["-"] } }, { enabled: allOrders.length > 0 });
  const openLines = linesQ.data;
  const openChecks = allOpen.filter((c) => linesQ.loading || (c.paid ?? 0) > 0 || openLines.some((i) => i.status !== "void" && allOrders.some((o) => o.id === i.orderId && o.checkId === c.id)));
  const openOrders = allOrders.filter((o) => openChecks.some((c) => c.id === o.checkId));
  const carried = { count: openChecks.length, total: openChecks.reduce((a, c) => a + Math.max(0, c.total - c.paid), 0) as Units, numbers: openOrders.map((o) => o.number).sort((a, b) => a - b) };
  const askClose = async () => {
    if (!(await owner.guard("قفل العهدة"))) return;
    if (closeMode === "close_all" && openChecks.length)
      return toast({ title: L(`لازم تقفل ${openChecks.length} فاتورة مفتوحة الأول (${formatMoney(carried.total, { lang })})`, `Close the ${openChecks.length} open checks first`), description: L("اعدادات التشغيل: تسليم العهدة بعد قفل كل الفواتير المفتوحة.", "Operations settings: the shift closes only when every open check is closed."), tone: "error" });
    setDlg("count");
  };

  // رسوم التوصيل اللي لصالح المندوب ما بتتحسبش في المتوقع
  const scIds = [...new Set(receipts.filter((r) => r.kind === "SC").map((r) => r.checkId))];
  const feeOrders = useLive("orders", { where: { checkId: scIds.length ? scIds : ["-"], mode: "delivery" } }, { enabled: scIds.length > 0 }).data;
  const finSettings = useLive("finSettings").data[0];
  // تفاصيل التقرير: طلبات الإيصالات كلها (لنوع الفاتورة)، والفواتير المفتوحة لكل نوع
  const rcIds = [...new Set(receipts.map((r) => r.checkId))];
  const rcOrders = useLive("orders", { where: { checkId: rcIds.length ? rcIds : ["-"] } }, { enabled: rcIds.length > 0 }).data;
  const posSettings = useLive("settings").data[0] ?? null;
  const openPairs = useMemo(() => openChecks.map((c) => ({ check: c, order: openOrders.find((o) => o.checkId === c.id) ?? null })), [openChecks, openOrders]);
  const x = useMemo(() => {
    if (!shift) return null;
    try {
      const detail = zDetail(receipts, rcOrders, zChannelOf(posSettings), openPairs);
      return withTill(withDriverFees({ ...zToUnits(buildZ(shift, receipts, moves, null)), detail }, driverFeesOf(receipts, feeOrders, methodsOf((finSettings?.data ?? {}) as never))), receipts);
    } catch (e) {
      return { error: String((e as Error).message) } as const;
    }
  }, [shift, receipts, moves, feeOrders, finSettings, rcOrders, posSettings, openPairs]);
  const xr = x && !("error" in x) ? x : null;
  const payExpects = useMemo(() => {
    const defs = activePayMethods((finSettings?.data ?? {}) as never, "sales").filter((m) => onInBranch(m, shift?.branchId ?? sessionBranch)).map((m) => ({ id: m.id, name: m.name, method: tenderOf(m) }));
    return withDefined(methodExpects(receipts), defs);
  }, [receipts, finSettings, shift?.branchId, sessionBranch]); // eslint-disable-line react-hooks/exhaustive-deps
  const shiftPays = useLive("payments", { where: { checkId: scIds.length ? scIds : ["-"] } }, { enabled: scIds.length > 0 }).data;
  const byPayMethod = useMemo(() => {
    const defs = payMethodsOf((finSettings?.data ?? {}) as never, "sales");
    const label: Record<string, string> = { card: L("فيزا", "Card"), wallet: L("محفظة", "Wallet"), instapay: L("إنستاباي", "InstaPay"), aggregator: L("تطبيقات", "Apps"), house: L("آجل", "House"), gift_card: L("كارت هدية", "Gift card"), online: L("أونلاين", "Online") };
    const m = new Map<string, { key: string; label: string; amount: number; n: number }>();
    for (const p of shiftPays) {
      if (p.status === "void" || p.method === "cash") continue;
      const key = p.payMethodId ?? p.method;
      const row = m.get(key) ?? { key, label: defs.find((d) => d.id === p.payMethodId)?.name ?? label[p.method] ?? p.method, amount: 0, n: 0 };
      row.amount += p.amount;
      row.n += 1;
      m.set(key, row);
    }
    return [...m.values()].map((r) => ({ ...r, amount: r.amount as Units }));
  }, [shiftPays, finSettings]); // eslint-disable-line react-hooks/exhaustive-deps
  const catName = (id: string) => (stations.find((s) => s.id === id) ? loc(stations.find((s) => s.id === id)!.name) : id === "food" ? L("أكل", "Food") : id);

  // ترحيل نقود للخزينة / استلام من الخزينة: من جهاز الكاشير الرئيسي، والترحيل مش أكتر من الكاش في الصندوق
  const devices = useDevices();
  const deviceRow = devices.find((r) => boxOf(r)?.deviceKind === "main" && String(boxOf(r)?.code ?? "").toUpperCase() === String(device ?? "").toUpperCase()) ?? null;
  const box = boxOf(deviceRow);
  const warn = xr ? boxWarn(xr.cash.expected, box) : null;
  const [safeDlg, setSafeDlg] = useState<SafeDir | null>(null);
  const safeFlow = useSafeMoveFlow();
  const doSafe = async (dir: SafeDir, amount: Units, note: string) => {
    if (!shift || !deviceRow) return;
    setSafeDlg(null);
    await safeFlow({ dir, amount, device: deviceRow, shift, source: "shift", note });
  };
  const moveBy = useRef<string | null>(null);
  const askMove = async (kind: CashMoveKind) => {
    const who = await owner.guard(kind === "in" ? "إيداع في الدرج" : kind === "out" ? "صرف من الدرج" : "فتح الصندوق");
    if (!who) return;
    moveBy.current = owner.mine ? null : who.id;
    setDlg(kind);
  };
  const doMove = async (kind: CashMoveKind, amount: Units, reason: string) => {
    if (!shift) return;
    let approver: string | null = moveBy.current;
    if (kind === "no_sale" && owner.mine) {
      const who = await approve({ kind: "drawer.open", noSale: true }, L("فتح الدرج بدون بيع", "No-sale drawer open"), undefined, reason);
      if (!who) return;
      approver = who.id;
    }
    await cashMove(db, shift, kind, amount, reason, approver);
    // إيداع وصرف وفتح بدون بيع بيفتحوا الدرج المربوط في طابعة الفواتير
    void openCashDrawer(db, opsSetup, staff?.id ?? null).catch(() => undefined);
    setDlg(null);
    toast({ title: kind === "no_sale" ? L("الدرج اتفتح واتسجل", "Drawer opened (logged)") : L("اتسجلت", "Recorded"), tone: "success" });
  };
  // تنبيه العجز قبل الإقفال: العجز بيترحّل على حساب الموظف صاحب الوردية بقيمته
  // عدّ كل طرق الدفع: عند الإقفال صح أو غلط جنب كل طريقة، من غير قيمة العجز
  const [short, setShort] = useState<null | { counted: Units; counts: Record<string, Units>; rows: { label: string; ok: boolean }[] }>(null);
  const close = async (counted: Units, counts: Record<string, Units> = {}, sure = false) => {
    if (!shift) return;
    const expected = xr?.cash.expected ?? null;
    const mc = methodCounts(payExpects, counts);
    const rows = [{ label: L("كاش", "Cash"), ok: expected == null || counted === expected }, ...mc.map((m) => ({ label: m.label, ok: m.difference === 0 }))];
    if (!sure && rows.some((r) => !r.ok)) {
      setDlg(null);
      setShort({ counted, counts, rows });
      return;
    }
    setShort(null);
    setDlg(null);
    try {
      const r = await closeShift(db, shift, counted, closeMode === "carry" ? carried : undefined, openPairs, mc);
      setReport({ z: r.z, kind: "Z", zNumber: r.zNumber, cashier: staff?.name ?? null });
    } catch (e) {
      toast({ title: String((e as Error).message), tone: "error" });
    }
  };
  // تقرير X/Z بيطبع على طابعة فواتير الكاشير على طول من محطة الطباعة، زي الفاتورة; without a station, the browser print
  const zSetup = printOf(listsOf(mfgSettings), sessionBranch ?? shift?.branchId ?? null);
  const zPrinter = viaStation(zSetup, zSetup.receiptPrinterId);
  const print = () => {
    if (!report || !restaurant) return;
    const node = <ZReportView z={report.z} kind={report.kind} zNumber={report.zNumber} restaurant={restaurant.name} cashier={report.cashier} lang={lang} categoryName={catName} hideCash={!seeCash} methodNames={zMethodNames((finSettings?.data ?? {}) as never, shift?.branchId ?? sessionBranch)} />;
    if (!zPrinter) return void printNode(node, "80");
    void queueNodePrint(db, zPrinter, node, staff?.id ?? null).then(
      () => toast({ title: L(`التقرير اتبعت للطباعة على ${zPrinter.name}`, `Report sent to ${zPrinter.name}`), tone: "success", duration: 1800 }),
      () => printNode(node, zPrinter.paper ?? "80"),
    );
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        icon={<Wallet />}
        kicker={
          <Link to="/pos" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="size-3.5 flip-rtl" /> {L("الكاشير", "POS")}
          </Link>
        }
        title={L("الوردية والدرج", "Shift & drawer")}
        subtitle={
          <button type="button" className="hover:underline" onClick={() => (setDev(device), setDlg("device"))}>
            {L("الجهاز", "Device")} <span className="num font-semibold">{device}</span> · {L("غيّر", "change")}
          </button>
        }
        actions={
          shift ? (
            <>
              {seeSales ? <Button variant="secondary" icon={<FileBarChart2 className="size-4" />} disabled={!xr} onClick={() => xr && setReport({ z: xr, kind: "X", zNumber: null, cashier: shift.openedBy ? (names.get(shift.openedBy)?.name ?? null) : null })}>
                {L("تقرير X", "X report")}
              </Button> : null}
              {seeBoxes ? <Link to="/pos/safe"><Button variant="secondary" icon={<Vault className="size-4" />}>{L("حركة الصناديق", "Box moves")}</Button></Link> : null}
              <Button variant="danger" icon={<Lock className="size-4" />} onClick={() => void askClose()}>
                {L("اقفل الوردية (Z)", "Close shift (Z)")}
              </Button>
            </>
          ) : (
            <>
              <ShiftBranch />
              <Button variant="brass" icon={<Wallet className="size-4" />} onClick={() => setDlg("open")}>
                {L("افتح وردية", "Open shift")}
              </Button>
            </>
          )
        }
      />

      {shift && xr ? (
        <>
          {warn ? (
            <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 font-semibold", warn === "max" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}>
              <AlertTriangle className="size-5" />
              <span className="flex-1">{warn === "max" ? L("الكاش في الصندوق وصل الحد الأقصى: لازم يترحّل للخزينة", "Cash hit the maximum: transfer to the safe") : L("الكاش في الصندوق كتير: رحّل للخزينة", "Cash is high: transfer to the safe")}</span>
              {deviceRow ? <Button size="sm" variant={warn === "max" ? "danger" : "secondary"} icon={<Vault className="size-4" />} onClick={() => setSafeDlg("toSafe")}>{L("ترحيل للخزينة", "To safe")}</Button> : null}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {seeCash ? <StatTile index={0} icon={<Banknote />} label={L("المتوقع في الدرج", "Expected in drawer")} value={<AnimatedMoney value={xr.cash.expected} />} sub={`${L("فكة", "float")} ${formatMoney(xr.cash.opening, { lang })}`} /> : null}
            {seeSales ? <StatTile index={1} icon={<FileBarChart2 />} tone="brass" label={L("مبيعات الوردية", "Shift sales")} value={<AnimatedMoney value={xr.sales.total} />} sub={`${xr.sales.count} ${L("إيصال", "receipts")}`} /> : null}
            {/* كل طريقة دفع غير الكاش لوحدها */}
            {(seeSales ? byPayMethod : []).map((m, i) => (
              <StatTile key={m.key} index={2 + i} icon={<ArrowDownToLine />} tone="info" label={m.label} value={<AnimatedMoney value={m.amount} />} sub={`${m.n} ${L("دفعة", "payments")}`} />
            ))}
            <StatTile index={2 + byPayMethod.length} icon={<ArrowUpFromLine />} tone="warn" label={L("مرتجعات وصرف", "Refunds & paid out")} value={<AnimatedMoney value={xr.cash.refunds + xr.cash.moveOut} />} sub={`${xr.returns.count} ${L("مرتجع", "returns")}`} />
          </div>
          <div className={cn("grid gap-4", seeSales && "lg:grid-cols-[1.4fr_1fr]")}>
            <Card>
              <CardHeader
                title={L("حركة الدرج", "Drawer activity")}
                subtitle={`${L("من", "since")} ${clock(shift.openedAt, lang)} · ${shift.openedBy ? names.get(shift.openedBy)?.name : ""}`}
                action={
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" icon={<ArrowDownToLine className="size-4" />} onClick={() => void askMove("in")}>
                      {L("إيداع", "Paid in")}
                    </Button>
                    <Button size="sm" variant="secondary" icon={<ArrowUpFromLine className="size-4" />} onClick={() => void askMove("out")}>
                      {L("صرف", "Paid out")}
                    </Button>
                    <Button size="sm" variant="secondary" icon={<PackageOpen className="size-4" />} onClick={() => void askMove("no_sale")}>
                      {L("بدون بيع", "No sale")}
                    </Button>
                    {deviceRow ? (
                      <>
                        <Button size="sm" variant="secondary" icon={<Vault className="size-4" />} onClick={() => setSafeDlg("toSafe")}>
                          {L("ترحيل للخزينة", "To safe")}
                        </Button>
                        <Button size="sm" variant="secondary" icon={<Vault className="size-4" />} onClick={() => setSafeDlg("fromSafe")}>
                          {L("استلام من الخزينة", "From safe")}
                        </Button>
                      </>
                    ) : null}
                  </div>
                }
              />
              {moves.length ? (
                <ul className="divide-y divide-line">
                  {moves.map((m) => (
                    <motion.li key={m.id} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-3 px-5 py-3">
                      <span className={cn("grid size-9 place-items-center rounded-xl", m.kind === "in" ? "bg-ok-soft text-ok" : m.kind === "out" ? "bg-warn-soft text-warn" : "bg-surface-3 text-ink-2")}>
                        {m.kind === "in" ? <ArrowDownToLine className="size-4" /> : m.kind === "out" ? <ArrowUpFromLine className="size-4" /> : <PackageOpen className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{m.reason}</span>
                        <span className="block text-[12.5px] text-muted">
                          {ago(m.createdAt, lang)} · {m.actorId ? names.get(m.actorId)?.name : ""}
                          {m.approvedBy ? ` · ✓ ${names.get(m.approvedBy)?.name ?? ""}` : ""}
                        </span>
                      </span>
                      {m.kind !== "no_sale" ? <span className={cn("num font-semibold", m.kind === "out" && "text-warn")}>{formatMoney(m.kind === "out" ? -m.amount : m.amount, { lang, signed: true })}</span> : <Badge size="sm">{L("مسجّل", "logged")}</Badge>}
                    </motion.li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact icon={<PackageOpen />} title={L("مفيش حركة لسه", "No drawer activity yet")} />
              )}
            </Card>
            {seeSales ? <Card>
              <CardHeader title={L("بطريقة الدفع", "By tender")} />
              <dl className="grid gap-2 px-5 pb-5">
                {Object.entries(xr.byMethod).filter(([m]) => seeCash || m !== "cash").map(([m, v]) => (
                  <div key={m} className="flex items-center justify-between">
                    <dt className="text-muted">{({ cash: L("كاش", "Cash"), card: L("فيزا", "Card"), wallet: L("محفظة", "Wallet"), instapay: L("إنستاباي", "InstaPay"), aggregator: L("تطبيقات", "Apps"), house: L("آجل", "House") } as Record<string, string>)[m] ?? m}</dt>
                    <dd className="num font-semibold">{formatMoney(v, { lang })}</dd>
                  </div>
                ))}
                <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                  <dt className="font-semibold">{L("ضريبة ق.م", "VAT")}</dt>
                  <dd className="num font-semibold">{formatMoney(xr.vatDue, { lang })}</dd>
                </div>
              </dl>
            </Card> : null}
            {seeSales ? <TipPoolCard shift={shift} tips={xr.tips} /> : null}
          </div>
        </>
      ) : shift && x && "error" in x ? (
        <Card className="p-6 text-danger">{x.error}</Card>
      ) : (
        <EmptyState icon={<Wallet />} title={L("مفيش وردية مفتوحة على الجهاز ده", "No open shift on this device")} body={L("افتح وردية بالفكة اللي في الدرج عشان تبدأ تقبض.", "Open a shift with the float in the drawer to start taking payments.")} action={<Button variant="brass" onClick={() => setDlg("open")}>{L("افتح وردية", "Open shift")}</Button>} />
      )}

      {history.length ? (
        <Card>
          <CardHeader title={L("ورديات سابقة", "Previous shifts")} subtitle={L("تقارير Z ليوم الشغل ده", "Z reports of this business day")} />
          <ul className="divide-y divide-line">
            {history.map((h) => (
              <li key={h.id} className="flex items-center gap-3 px-5 py-3">
                <span className="num grid size-10 place-items-center rounded-xl bg-surface-3 font-bold">Z{h.zNumber}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {clock(h.openedAt, lang)} → {h.closedAt ? clock(h.closedAt, lang) : ""}
                  </span>
                  <span className="block text-[12.5px] text-muted">{h.closedBy ? names.get(h.closedBy)?.name : ""}</span>
                </span>
                {h.difference != null ? <Badge tone={h.difference === 0 ? "ok" : h.difference > 0 ? "info" : "danger"}>{formatMoney(h.difference, { lang, signed: true })}</Badge> : null}
                <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} onClick={() => h.zReport && setReport({ z: h.zReport as unknown as ZReportU, kind: "Z", zNumber: h.zNumber, cashier: h.closedBy ? (names.get(h.closedBy)?.name ?? null) : null })}>
                  {L("اعرض", "View")}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* إقفال اليوم بيوم الشغل */}
      {seeDayClose ? <DayClosePanel branchId={sessionBranch ?? shift?.branchId ?? null} categoryName={catName} /> : null}

      <OpenShiftDialog open={dlg === "open"} onClose={() => setDlg(null)} device={device} onOpened={() => setDlg(null)} />
      <Dialog open={!!short} onClose={() => setShort(null)} size="sm" title={L("فيه مشكلة في العد", "The count does not match")}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => (setShort(null), setDlg("count"))}>{L("رجوع وعِد تاني", "Count again")}</Button><Button variant="danger" icon={<Lock className="size-4" />} onClick={() => short && void close(short.counted, short.counts, true)}>{L("اقفل الوردية", "Close shift")}</Button></div>}>
        <div className="grid gap-2">
          {short?.rows.map((r) => (
            <div key={r.label} className={cn("flex items-center justify-between rounded-xl border px-3 py-2", r.ok ? "border-ok/40 bg-ok-soft" : "border-danger/40 bg-danger-soft")}>
              <span className="text-[14px] font-semibold">{r.label}</span>
              <b className={cn("text-[15px]", r.ok ? "text-ok" : "text-danger")}>{r.ok ? L("✓ صح", "✓ OK") : L("✗ غلط", "✗ Wrong")}</b>
            </div>
          ))}
          <span className="text-[13px] text-muted">{L(`أي عجز هيترحّل على حساب الموظف صاحب الوردية: ${shift?.openedBy ? (names.get(shift.openedBy)?.name ?? "") : ""}، ويتخصم من مرتبه.`, "Any shortage is charged to the shift owner's employee account.")}</span>
        </div>
      </Dialog>
      <CountDialog open={dlg === "count"} onClose={() => setDlg(null)} methods={payExpects} onDone={(u, c) => void close(u, c)} onKick={() => void openCashDrawer(db, opsSetup, staff?.id ?? null).catch(() => undefined)} />
      <SafeMoveDialog dir={safeDlg} max={safeDlg === "toSafe" && xr ? xr.cash.expected : null} onClose={() => setSafeDlg(null)} onDone={(a, n) => safeDlg && void doSafe(safeDlg, a, n)} />
      <MoveDialog setReasons={drawerReasons} kind={dlg === "in" || dlg === "out" || dlg === "no_sale" ? dlg : null} onClose={() => setDlg(null)} onDone={(a, r) => void doMove(dlg as CashMoveKind, a, r)} />
      <Dialog
        open={dlg === "device"}
        onClose={() => setDlg(null)}
        size="sm"
        title={L("كود الجهاز", "Device code")}
        description={L("بيظهر على الإيصالات وبيفصل تسلسل كل جهاز. غيّره بس لو الجهاز ده جديد.", "Printed on receipts; each device has its own sequence. Change it only on a new device.")}
        footer={
          <Button
            onClick={() => {
              setDeviceCode(dev);
              setDlg(null);
              location.reload();
            }}
            disabled={!!shift}
          >
            {L("حفظ", "Save")}
          </Button>
        }
      >
        <Input value={dev} onChange={(e) => setDev(e.target.value.toUpperCase())} maxLength={8} dir="ltr" hint={shift ? L("اقفل الوردية الأول", "Close the shift first") : undefined} />
      </Dialog>
      <Dialog
        open={!!report}
        onClose={() => setReport(null)}
        size="md"
        title={report?.kind === "Z" ? L(`تقرير Z رقم ${report.zNumber}`, `Z report #${report.zNumber}`) : L("تقرير X", "X report")}
        description={seeCash && report?.kind === "Z" && report.z.cash.difference != null ? (report.z.cash.difference === 0 ? L("الدرج مظبوط", "Drawer balanced") : report.z.cash.difference > 0 ? L(`زيادة ${formatMoney(report.z.cash.difference, { lang })}`, `Over by ${formatMoney(report.z.cash.difference, { lang })}`) : L(`عجز ${formatMoney(-report.z.cash.difference, { lang })}`, `Short by ${formatMoney(-report.z.cash.difference, { lang })}`)) : undefined}
        footer={
          <Button size="lg" icon={<Printer className="size-5" />} onClick={print}>
            {L("اطبع", "Print")}
          </Button>
        }
      >
        <div className="rounded-2xl bg-surface-3 p-4">
          <div className="mx-auto w-fit shadow-sf-lg">{report && restaurant ? <ZReportView z={report.z} kind={report.kind} zNumber={report.zNumber} restaurant={restaurant.name} cashier={report.cashier} lang={lang} categoryName={catName} hideCash={!seeCash} methodNames={zMethodNames((finSettings?.data ?? {}) as never, shift?.branchId ?? sessionBranch)} /> : null}</div>
        </div>
      </Dialog>
    </div>
  );
}
