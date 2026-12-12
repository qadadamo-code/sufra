/** إقفال اليوم: الزرار في شاشة الوردية، رسالة التأكيد، التقرير النهائي وطباعته، وآخر الأيام المقفولة. */
import { useState } from "react";
import { CalendarCheck, Lock, Printer } from "lucide-react";
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { formatMoney } from "@/lib/money";
import { formatStamp } from "@/lib/receipt/model";
import { printNode } from "@/lib/receipt";
import { Badge, Button, Card, CardHeader, Dialog, useToast } from "@/ui";
import { listsOf } from "@/modules/cc/lib";
import { memberCan } from "@/modules/cc/perms";
import { printOf } from "@/modules/cc/print/setup";
import { queueNodePrint, viaStation } from "@/modules/cc/print/station";
import { closeDay, DayCloseError, openChecksOf } from "../dayClose";
import { addDay, fixedRange } from "@/lib/workDay";
import { dayCloseOf, isDeviceOf, openDayStart, useDayCloses, type DayCloseData } from "../workDays";
import { deviceCode } from "../sale";
import { useStaffNames } from "../usePos";
import { ZReportView } from "./ZReportView";
import { zMethodNames } from "@/modules/cc/finance/payMethods";
import { major, UNITS_PER_MAJOR, type Units } from "@/lib/money";
import { useDevices } from "@/modules/cc/devices/model";
import { boxOf } from "../safeMoves";
import { useSafeMoveFlow } from "./SafeParts";

/** ترحيل إقفال اليوم لكل جهاز رئيسي: المعدود في آخر وردية، واللي يفضل في الصندوق (افتراضي من اعدادات الجهاز) */
type BoxPlan = { row: StaffRequest; name: string; counted: Units; kept: string };

const dayLabel = (day: string) => day.split("-").reverse().join("/");

/** the printed day report */
export function DayReportView({ d, restaurant, names, hideCash, categoryName, methodNames }: { d: DayCloseData; methodNames?: { name: string; cash: boolean }[]; restaurant: { ar: string; en: string }; names: Map<string, { name: string }>; hideCash?: boolean; categoryName: (id: string) => string }) {
  const r = d.report;
  return (
    <ZReportView z={r} kind="Z" zNumber={null} restaurant={restaurant} cashier={null} lang="ar" categoryName={categoryName} hideCash={hideCash} methodNames={methodNames} title={`تقرير إقفال اليوم ${dayLabel(d.day)}${d.device ? ` · ${d.device}` : ""}${d.auto ? " (تلقائي)" : ""}`}>
      {r.shifts?.length ? (
        <>
          <h2>الورديات</h2>
          {r.shifts.map((s) => (
            <div key={s.id} className="row">
              <span>
                {s.device} Z{s.zNumber ?? ""} · {s.by ? (names.get(s.by)?.name ?? "") : ""}
              </span>
              {hideCash || s.difference == null ? <span className="n">{formatStamp(s.closedAt ?? s.openedAt).slice(-5)}</span> : <span className="n">{formatMoney(s.difference, { lang: "ar", bare: true, signed: true })}</span>}
            </div>
          ))}
        </>
      ) : null}
      {r.openShifts ? <div className="row"><span>ورديات كانت مفتوحة</span><span className="n">{r.openShifts}</span></div> : null}
      {r.carried?.count ? <div className="row"><span>فواتير مفتوحة اترحلت ({r.carried.count})</span><span className="n">{formatMoney(r.carried.total, { lang: "ar", bare: true })}</span></div> : null}
      {r.top?.length ? (
        <>
          <h2>الأكتر بيعاً</h2>
          {r.top.map((t) => (
            <div key={t.name} className="row">
              <span>
                {t.qty}× {t.name}
              </span>
              <span className="n">{formatMoney(t.net, { lang: "ar", bare: true })}</span>
            </div>
          ))}
        </>
      ) : null}
    </ZReportView>
  );
}

/** «إقفال اليوم» on the shift screen: the button, the confirm, the report, and the last closed days */
/** the day-close flow (button action + its dialogs), shared by the shift screen panel and the cashier's lock button */
function useDayCloseFlow(branchId: string | null, categoryName: (id: string) => string) {
  const db = useDb();
  const { toast } = useToast();
  const { restaurant, staff } = useSession();
  const names = useStaffNames();
  const approve = useApproval();
  const mfgSettings = useLive("mfgSettings").data[0] ?? null;
  const lists = listsOf(mfgSettings);
  const setup = printOf(lists, branchId);
  const can = memberCan(staff, lists, "pos.dayClose");
  const seeCash = memberCan(staff, lists, "pos.expected");
  const finSettings = useLive("finSettings").data[0];
  // كل جهاز كاشير بيقفل يومه ووردياته لوحده 
  const device = deviceCode();
  const closes = useDayCloses(branchId, device);
  const openDay = openDayStart(closes);
  const openShifts = useLive("shifts", { where: { status: "open", device, ...(branchId ? { branchId } : {}) } }, { enabled: !!branchId }).data;
  const [ask, setAsk] = useState<null | { open: number; total: number; shorts: { name: string; amount: number; z: number | null }[]; companies?: { name: string; count: number; total: number; debt: number; max: number; level: "ok" | "near" | "over" }[] }>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<DayCloseData | null>(null);
  // يقدر يقفل باسم اليوم اللي قبله لو ما اتقفلش
  const prevDay = addDay(openDay.day, -1);
  const canPrev = !closes.some((r) => dayCloseOf(r).day >= prevDay);
  const [pick, setPick] = useState<string | null>(null);
  const devices = useDevices();
  const safeFlow = useSafeMoveFlow();
  const [plans, setPlans] = useState<BoxPlan[]>([]);
  const loadPlans = async () => {
    const mains = devices.filter((r) => r.status === "active" && r.branchId === branchId && boxOf(r)?.deviceKind === "main" && boxOf(r)?.code && isDeviceOf(boxOf(r)!.code, device));
    const out: BoxPlan[] = [];
    for (const r of mains) {
      const d = boxOf(r)!;
      const [last] = await db.list("shifts", { where: { device: d.code!, status: "closed", ...(branchId ? { branchId } : {}) }, orderBy: [{ field: "closedAt", dir: "desc" }], limit: 1 });
      if (!last || last.countedCash == null || (lastToAt && (last.closedAt ?? "") < lastToAt)) continue;
      const counted = last.countedCash;
      const kept = Math.min(counted, d.keepInBox ?? 0);
      out.push({ row: r, name: d.name, counted, kept: String(kept / UNITS_PER_MAJOR) });
    }
    setPlans(out);
  };
  const closeAs = pick && (pick === openDay.day || (pick === prevDay && canPrev)) ? pick : openDay.day;
  const lastTo = closes.length ? dayCloseOf(closes[0]).toAt : null;
  const lastToAt = lastTo;
  const closeFrom = closeAs === openDay.day ? openDay.fromAt : (lastTo ?? fixedRange(closeAs).from);

  // الزرار ظاهر للكل، ومن غير صلاحية «إقفال اليوم» بيفتح بالرقم السري للمدير
  const start = async () => {
    if (!branchId) return;
    if (!can && !(await approve({ kind: "shift.other" }, "إقفال اليوم"))) return;
    if (openShifts.length) return toast({ tone: "error", title: "اقفل وردية الجهاز ده الأول", description: `${openShifts.length} وردية مفتوحة على ${device}` });
    const open = await openChecksOf(db, branchId, device);
    if (setup.dayBlockOpen && open.length) return toast({ tone: "error", title: `فيه ${open.length} فاتورة مفتوحة`, description: "لازم تتقفل الأول (اعدادات التشغيل > الكاشير)." });
    setPick(null);
    await loadPlans().catch(() => setPlans([]));
    // عجز ورديات اليوم على حساب صاحب كل وردية 
    const done = (await db.list("shifts", { where: { device, status: "closed", branchId } })).filter((x) => (x.closedAt ?? "") >= openDay.fromAt && (x.difference ?? 0) < 0);
    const shorts = done.map((x) => ({ name: x.openedBy ? (names.get(x.openedBy)?.name ?? "") : "", amount: -(x.difference ?? 0), z: x.zNumber }));
    // delivery companies with collections still due are listed by the logistics module (not part of the till)
    const companies: NonNullable<typeof ask>["companies"] = [];
    setAsk({ open: open.length, total: open.reduce((a, c) => a + Math.max(0, c.total - c.paid), 0), shorts, companies });
  };
  const confirm = async () => {
    if (!branchId) return;
    setBusy(true);
    try {
      const row = await closeDay(db, { branchId, closes, blockOpen: !!setup.dayBlockOpen, day: closeAs, device });
      setAsk(null);
      // الترحيل للخزينة بعد الإقفال: صندوق الجهاز ده بس
      const moves = plans.map((p) => ({ p, kept: Math.min(p.counted, major(Number(p.kept) || 0)) })).map((x) => ({ ...x, amount: (x.p.counted - x.kept) as Units })).filter((x) => x.amount > 0);
      if (moves.length) {
        const who = await approve({ kind: "safe.move" }, `ترحيل إقفال يوم ${dayLabel(dayCloseOf(row).day)} للخزينة`);
        if (who) for (const [i, m] of moves.entries())
          await safeFlow({ dir: "toSafe", amount: m.amount, device: m.p.row, shift: null, source: "dayclose", day: dayCloseOf(row).day, counted: m.p.counted, kept: m.kept as Units, note: "", kick: i === 0, approver: { id: who.id, name: who.name } });
        else toast({ tone: "warn", title: "الترحيل للخزينة ما اتسجلش", description: "تقدر تسجله من زرار «ترحيل للخزينة» في الوردية الجاية أو من شاشة حركة الصناديق." });
      }
      setView(dayCloseOf(row));
      toast({ tone: "success", title: `اتقفل يوم ${dayLabel(dayCloseOf(row).day)} للجهاز ${device}`, description: "يوم الجهاز الجديد بدأ من دلوقتي." });
    } catch (e) {
      toast({ tone: "error", title: e instanceof DayCloseError ? e.message : "تعذر إقفال اليوم", description: e instanceof DayCloseError ? undefined : String((e as Error).message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  const printer = viaStation(setup, setup.receiptPrinterId);
  const print = (d: DayCloseData) => {
    if (!restaurant) return;
    const node = <DayReportView d={d} restaurant={restaurant.name} names={names} hideCash={!seeCash} categoryName={categoryName} methodNames={zMethodNames((finSettings?.data ?? {}) as never, branchId)} />;
    if (!printer) return void printNode(node, "80");
    void queueNodePrint(db, printer, node, staff?.id ?? null).then(
      () => toast({ title: `التقرير اتبعت للطباعة على ${printer.name}`, tone: "success", duration: 1800 }),
      () => printNode(node, printer.paper ?? "80"),
    );
  };

  const dialogs = (
    <>
      <Dialog open={!!ask} onClose={() => (busy ? undefined : setAsk(null))} size="sm" title={`إقفال يوم ${dayLabel(closeAs)} للجهاز ${device}؟`}
        description={`فواتير الجهاز ${device} من ${formatStamp(closeFrom)} لحد دلوقتي بتتحسب على يوم ${dayLabel(closeAs)}، ويومه الجديد بيبدأ من لحظة الإقفال. الأجهزة التانية ليها إقفالها.`}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>رجوع</Button><Button variant="danger" loading={busy} icon={<CalendarCheck className="size-4" />} onClick={() => void confirm()}>اقفل اليوم</Button></div>}>
        {canPrev ? (
          <div className="mb-3">
            <p className="mb-1.5 text-[13px] text-muted">الشغل الحالي يتحسب على يوم:</p>
            <div className="flex gap-2">
              {[openDay.day, prevDay].map((d) => (
                <Button key={d} size="sm" variant={closeAs === d ? "primary" : "outline"} onClick={() => setPick(d)}>{dayLabel(d)}</Button>
              ))}
            </div>
          </div>
        ) : null}
        {plans.length ? (
          <div className="mb-3 grid gap-2 rounded-xl bg-surface-2 p-3">
            <p className="text-[13px] font-semibold">الترحيل للخزينة</p>
            {plans.map((p, i) => {
              const kept = Math.min(p.counted, major(Number(p.kept) || 0));
              return (
                <div key={p.row.id} className="grid grid-cols-[1fr_auto] items-center gap-2 text-[13px]">
                  <span><b>{p.name}</b> · المعدود {formatMoney(p.counted, { lang: "ar" })}<br /><span className="text-muted">يترحّل {formatMoney(p.counted - kept, { lang: "ar" })}</span></span>
                  <label className="grid gap-0.5 text-[12px] text-muted">يفضل في الصندوق
                    <input type="number" inputMode="decimal" dir="ltr" className="num w-28 rounded-lg border border-line bg-surface px-2 py-1 text-ink" value={p.kept}
                      onChange={(e) => setPlans((xs) => xs.map((x, j) => (j === i ? { ...x, kept: e.target.value } : x)))} />
                  </label>
                </div>
              );
            })}
          </div>
        ) : null}
        {ask?.shorts.length ? (
          <div className="mb-3 grid gap-1 rounded-xl border border-danger/40 bg-danger-soft p-3 text-[13px]">
            <b className="text-danger">عجز في الصندوق بيترحّل على حساب الموظف صاحب الوردية:</b>
            {ask.shorts.map((x, i) => <span key={i}>Z{x.z ?? ""} · {x.name || "صاحب الوردية"}: <b className="num">{formatMoney(x.amount as Units, { lang: "ar" })}</b></span>)}
          </div>
        ) : null}
        {ask?.companies?.length ? (
          <div className="mb-3 grid gap-1 rounded-xl border border-warn/40 bg-warn-soft p-3 text-[13px]">
            <b className="text-warn">فلوس مع شركات التوصيل لسه ما اتحصّلتش:</b>
            {ask.companies.map((x, i) => (
              <span key={i} className={x.level === "over" ? "font-semibold text-danger" : ""}>
                {x.name}: {x.count ? <>{x.count} فاتورة لسه ما اترحّلتش (<b className="num">{formatMoney(x.total as Units, { lang: "ar" })}</b>) · </> : null}الرصيد عليهم <b className="num">{formatMoney(x.debt as Units, { lang: "ar" })}</b>
                {x.max ? <> من حد <span className="num">{formatMoney(x.max as Units, { lang: "ar" })}</span>{x.level === "over" ? " (عدّى الحد)" : x.level === "near" ? " (قرب من الحد)" : ""}</> : null}
              </span>
            ))}
          </div>
        ) : null}
        {ask?.open ? <p className="text-[14px]">فيه {ask.open} فاتورة مفتوحة ({formatMoney(ask.total, { lang: "ar" })}) هتترحل لليوم الجديد.</p> : <p className="text-[14px] text-muted">مفيش فواتير مفتوحة.</p>}
      </Dialog>
      <Dialog open={!!view} onClose={() => setView(null)} size="md" title={view ? `تقرير إقفال يوم ${dayLabel(view.day)}${view.device ? ` · ${view.device}` : ""}` : ""}
        footer={<Button size="lg" icon={<Printer className="size-5" />} onClick={() => view && print(view)}>اطبع</Button>}>
        <div className="rounded-2xl bg-surface-3 p-4">
          <div className="mx-auto w-fit shadow-sf-lg">{view && restaurant ? <DayReportView d={view} restaurant={restaurant.name} names={names} hideCash={!seeCash} categoryName={categoryName} methodNames={zMethodNames((finSettings?.data ?? {}) as never, branchId)} /> : null}</div>
        </div>
      </Dialog>
    </>
  );
  return { start, dialogs, closes, openDay, names, setView, device };
}

/** زرار إقفال اليوم على شكل قفل في شاشة الكاشير جنب الوردية */
export function DayCloseLock({ branchId, categoryName = (id) => id }: { branchId: string | null; categoryName?: (id: string) => string }) {
  const f = useDayCloseFlow(branchId, categoryName);
  if (!branchId) return null;
  return (
    <>
      <button type="button" title="إقفال اليوم" aria-label="إقفال اليوم" onClick={() => void f.start()} className="hidden size-9 place-items-center rounded-full border border-danger/50 bg-danger-soft text-danger hover:bg-danger hover:text-white sm:grid">
        <Lock className="size-4" />
      </button>
      {f.dialogs}
    </>
  );
}

export function DayClosePanel({ branchId, categoryName }: { branchId: string | null; categoryName: (id: string) => string }) {
  const { start, dialogs, closes, openDay, names, setView, device } = useDayCloseFlow(branchId, categoryName);
  if (!branchId) return null;
  return (
    <>
      <Card>
        <CardHeader
          title={`إقفال اليوم · ${device}`}
          subtitle={`يوم الشغل ${dayLabel(openDay.day)} للجهاز ده مفتوح من ${formatStamp(openDay.fromAt)}`}
          action={<Button variant="danger" icon={<CalendarCheck className="size-4" />} onClick={() => void start()}>إقفال اليوم</Button>}
        />
        {closes.length ? (
          <ul className="divide-y divide-line">
            {closes.slice(0, 7).map((r: StaffRequest) => {
              const d = dayCloseOf(r);
              return (
                <li key={r.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-surface-3"><CalendarCheck className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{dayLabel(d.day)}{d.device ? <span className="ms-1 text-muted">· {d.device}</span> : null}{d.auto ? <Badge size="sm" className="ms-2">تلقائي</Badge> : null}</span>
                    <span className="block text-[12.5px] text-muted">{formatStamp(d.fromAt)} ← {formatStamp(d.toAt)}{r.createdBy ? ` · ${names.get(r.createdBy)?.name ?? ""}` : ""}</span>
                  </span>
                  <span className="num font-semibold">{formatMoney(d.report.sales.total, { lang: "ar" })}</span>
                  <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} onClick={() => setView(d)}>اعرض</Button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </Card>
      {dialogs}
    </>
  );
}

