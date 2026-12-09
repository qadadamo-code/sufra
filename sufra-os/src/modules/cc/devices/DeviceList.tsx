/**
 * قائمة الأجهزة في كل خانة من اعدادات التشغيل (Saqr 2026-12-08): جدول بفلتر النوع والفرع، «جهاز جديد»، والضغط على
 * أي جهاز يفتح إعداداته (الاسم، الفرع، النوع، الكود، طابعة الفواتير بتاعته، إقفال اليوم والصندوق للكاشير الرئيسي).
 * الجهاز اللي بيتعمل من هنا بيستنى الجهاز الحقيقي يختاره من القائمة أول ما يتفتح.
 */
import { useMemo, useState } from "react";
import { Check, Copy, Link2, MonitorSmartphone, Plus, Printer, Trash2, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDbNow, useLive } from "@/data/hooks";
import type { MfgSettings, PrinterDef, StaffRequest } from "@/data/types";
import { uuid } from "@/lib/id";
import { nowIso } from "@/lib/time";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Switch, Table, useToast, type Column } from "@/ui";
import { deviceCode } from "@/modules/pos/sale";
import { Confirm } from "../finance/ui";
import { listsOf } from "../lib";
import { useDialogChanges, useDrafts } from "../Drafts";
import { Head, Help, HelpLabel } from "../Help";
import { allPrinters, savedPrintOf, withoutPrinter, withPrinter, withPrintFor } from "../print/setup";
import { BOX_LINK } from "../finance/posSync";
import { IssuesBadge, IssuesBox, TestPrintButton } from "../print/TestPrint";
import { AskBoxAccount, BoxSettingsRow } from "./BoxSettings";
import { StationPanel } from "../print/StationPanel";
import { DeviceReport } from "./DevicesCard";
import { askRegister, bindDevice, defineDevice, DEVICE_KINDS, deviceOf, kindLabel, nextCode, PRINTS_RECEIPTS, setDevice, thisDeviceId, useDevices, type DeviceKind } from "./model";

/** الإعدادات المطلوبة عشان الجهاز يشتغل صح (Saqr 2026-12-08: علامة حمرا مع السبب) */
function deviceIssues(x: { kind: DeviceKind; branchId: string | null; code: string | null; printer: { ip?: string } | null; stationOn: boolean; hasBox: boolean | null }): string[] {
  const out: string[] = [];
  if (!x.branchId) out.push("مالوش فرع");
  if (x.kind === "main" && !x.code) out.push("مالوش كود (بادئة أرقام الفواتير والوردية)");
  if ((x.kind === "main" || x.kind === "kiosk") && !x.printer) out.push("مالوش طابعة فواتير، فالفاتورة مش هتطلع");
  if (x.printer && x.stationOn && !x.printer.ip?.trim()) out.push("طابعة الفواتير مالهاش IP ومحطة الطباعة شغالة، فمش هتطبع");
  if (x.kind === "main" && x.hasBox === false) out.push("مالوش حساب صندوق في الحسابات، فنقدية الوردية مش هتترحل عليه");
  return out;
}

type LockKey = "posDevicesOnly" | "kitchenDevicesOnly" | "ccDevicesOnly";
const ALL = "__all";

export function DeviceList({ settings, readOnly, kinds, title, help, lock, report = false }: {
  settings: MfgSettings;
  readOnly: boolean;
  kinds: DeviceKind[];
  title: string;
  help: string;
  lock?: { key: LockKey; label: string; help: string } | null;
  report?: boolean;
}) {
  const db = useDbNow();
  const drafts = useDrafts();
  const { toast } = useToast();
  const { staff, branches, branchId } = useSession();
  const lists = listsOf(settings);
  const all = useDevices();
  const me = thisDeviceId();
  const mine = all.find((r) => r.id === me);
  const tills = branches.filter((b) => !b.isCentral);
  const bName = (id: string | null) => branches.find((b) => b.id === id)?.name.ar ?? "—";
  const [fKind, setFKind] = useState<string>(ALL);
  const [fBranch, setFBranch] = useState<string>(ALL);
  const [open, setOpen] = useState<StaffRequest | "new" | null>(null);
  const [del, setDel] = useState<StaffRequest | null>(null);
  const [askBox, setAskBox] = useState<StaffRequest | null>(null);
  const finAccounts = useLive("finAccounts").data;
  const mineRows = all.filter((r) => kinds.includes(deviceOf(r).deviceKind));
  const pending = mineRows.filter((r) => r.status === "pending");
  const rows = mineRows.filter((r) => (r.status === "active" || r.status === "off") && (fKind === ALL || deviceOf(r).deviceKind === fKind) && (fBranch === ALL || r.branchId === fBranch));
  const unbound = mineRows.filter((r) => r.status === "active" && deviceOf(r).unbound);
  const printers = useMemo(() => allPrinters(lists, branches.map((b) => b.id)), [lists, branches]);
  const printerName = (r: StaffRequest) => printers.find((p) => p.id === deviceOf(r).printerId)?.name ?? null;
  const issuesOf = (r: StaffRequest) => {
    const d = deviceOf(r);
    const s = savedPrintOf(lists, r.branchId);
    const printer = printers.find((p) => p.id === d.printerId) ?? s.printers.find((p) => p.id === s.receiptPrinterId) ?? null;
    return deviceIssues({ kind: d.deviceKind, branchId: r.branchId, code: d.code ?? null, printer, stationOn: !!s.stationOn, hasBox: finAccounts.length ? finAccounts.some((a) => a.linkType === BOX_LINK && a.linkId === r.id) : null });
  };

  const offerBox = (r: StaffRequest) => {
    if (readOnly || deviceOf(r).deviceKind !== "main" || finAccounts.some((a) => a.linkType === BOX_LINK && a.linkId === r.id)) return;
    setAskBox(r);
  };
  const approve = (r: StaffRequest) => {
    const d = deviceOf(r);
    void setDevice(db, r, { approvedBy: staff?.name ?? "", approvedAt: nowIso(), ...(d.deviceKind === "main" ? { code: nextCode(all, d.code ?? d.currentCode, r.id) } : {}) }, { status: "active" });
    offerBox(r);
  };
  const setLock = async (on: boolean) => {
    if (!lock) return;
    if (on && !mineRows.some((r) => r.status === "active")) toast({ tone: "warn", title: "عرّف الأجهزة الأول", description: "أي جهاز مش متسجل هيطلب التسجيل وهيستنى موافقتك." });
    if (drafts?.dirty && !(await drafts.save())) return;
    await db.update("mfgSettings", settings.id, { lists: { ...lists, [lock.key]: on } });
  };
  const bindHere = async (r: StaffRequest) => {
    await bindDevice(db, r, staff?.name ?? "");
    toast({ tone: "success", title: `الجهاز ده بقى «${deviceOf(r).name}»` });
    setTimeout(() => location.reload(), 700);
  };
  const registerHere = async () => {
    const kind = kinds[0];
    await askRegister(db, { id: me, name: `${kindLabel(kind)} ${mineRows.length + 1}`, kind, branchId: tills.some((b) => b.id === branchId) ? branchId : tills[0]?.id ?? null, who: staff?.name ?? "", approve: true, rows: all, currentCode: deviceCode() });
    toast({ tone: "success", title: "الجهاز ده اتسجل", description: "دوس عليه في القائمة وغيّر اسمه وإعداداته." });
  };

  const cols: Column<StaffRequest>[] = [
    {
      key: "name", header: "الجهاز", cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <b>{deviceOf(r).name}</b>
          {r.id === me ? <Badge size="sm" tone="info">الجهاز ده</Badge> : null}
          {deviceOf(r).unbound ? <Badge size="sm" tone="warn">مستني الجهاز يختاره</Badge> : null}
          {r.status === "active" ? <IssuesBadge issues={issuesOf(r)} /> : null}
        </span>
      ),
    },
    ...(kinds.length > 1 ? [{ key: "kind", header: "النوع", cell: (r: StaffRequest) => kindLabel(deviceOf(r).deviceKind) }] : []),
    { key: "branch", header: "الفرع", cell: (r) => bName(r.branchId) },
    ...(kinds.includes("main") ? [{ key: "code", header: "الكود", hideOnMobile: true, cell: (r: StaffRequest) => <span className="num" dir="ltr">{deviceOf(r).code ?? "—"}</span> }] : []),
    ...(kinds.some((k) => PRINTS_RECEIPTS.includes(k)) ? [{ key: "printer", header: "طابعة الفواتير", hideOnMobile: true, cell: (r: StaffRequest) => printerName(r) ?? <span className="text-muted">—</span> }] : []),
    ...(kinds.includes("kitchen") ? [{ key: "inter", header: "تفاعلي", hideOnMobile: true, cell: (r: StaffRequest) => (deviceOf(r).interactive ? "تفاعلي" : "للعرض") }] : []),
    { key: "st", header: "الحالة", cell: (r) => <Badge size="sm" tone={r.status === "active" ? "ok" : "neutral"}>{r.status === "active" ? "شغال" : "موقوف"}</Badge> },
  ];

  return (
    <Card className="grid gap-3 p-4">
      <Head title={title} help={help} action={readOnly ? null : <Button size="sm" icon={<Plus />} onClick={() => setOpen("new")}>جهاز جديد</Button>} />
      {lock ? (
        <Switch checked={!!lists[lock.key]} disabled={readOnly} onChange={(on) => void setLock(on)} label={<HelpLabel label={lock.label} help={lock.help} />} />
      ) : null}

      {!mine && !readOnly ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-line p-3 text-[14px]">
          <MonitorSmartphone className="size-4 text-primary" />
          <span className="font-semibold">الجهاز ده مش متسجل</span>
          <Help>لو الجهاز اللي فاتح منه دلوقتي هو واحد من الأجهزة المعرّفة، اختاره من القائمة. أو سجّله كجهاز جديد وبعدين عدّل اسمه وإعداداته.</Help>
          <span className="flex-1" />
          {unbound.length ? (
            <Select aria-label="الجهاز ده هو" value="" onChange={(e) => { const r = unbound.find((x) => x.id === e.target.value); if (r) void bindHere(r); }}
              options={[{ value: "", label: "الجهاز ده هو…" }, ...unbound.map((r) => ({ value: r.id, label: `${deviceOf(r).name} · ${bName(r.branchId)}` }))]} />
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void registerHere()}>سجّله جهاز جديد</Button>
        </div>
      ) : null}

      {pending.length ? (
        <div className="grid gap-2 rounded-2xl bg-warn-soft p-3">
          <div className="text-[14px] font-bold text-warn">طلبات تسجيل مستنية موافقتك ({pending.length})</div>
          {pending.map((r) => {
            const d = deviceOf(r);
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface px-3 py-2 text-[14px]">
                <b>{d.name}</b><Badge>{kindLabel(d.deviceKind)}</Badge><span className="text-muted">{bName(r.branchId)}{d.askedBy ? ` · طلبه ${d.askedBy}` : ""}</span>
                <span className="flex-1" />
                {!readOnly ? <><Button size="sm" icon={<Check />} onClick={() => approve(r)}>موافقة</Button><Button size="sm" variant="ghost" icon={<X />} onClick={() => setDel(r)}>رفض</Button></> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {kinds.length > 1 || branches.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {kinds.length > 1 ? <div className="w-48"><Select aria-label="النوع" value={fKind} onChange={(e) => setFKind(e.target.value)} options={[{ value: ALL, label: "كل الأنواع" }, ...DEVICE_KINDS.filter((k) => kinds.includes(k.value)).map((k) => ({ value: k.value, label: k.label }))]} /></div> : null}
          {branches.length > 1 ? <div className="w-48"><Select aria-label="الفرع" value={fBranch} onChange={(e) => setFBranch(e.target.value)} options={[{ value: ALL, label: "كل الفروع" }, ...branches.map((b) => ({ value: b.id, label: b.name.ar }))]} /></div> : null}
        </div>
      ) : null}

      {rows.length ? (
        <div className="overflow-hidden rounded-2xl border border-line"><Table columns={cols} rows={rows} rowKey={(r) => r.id} onRowClick={(r) => setOpen(r)} rowClassName={(r) => (r.status === "off" ? "opacity-60" : "")} /></div>
      ) : <EmptyState compact icon={<MonitorSmartphone />} title={mineRows.length ? "مفيش أجهزة بالفلتر ده" : "مفيش أجهزة لسه"} body={readOnly ? undefined : "دوس «جهاز جديد» وعرّف الجهاز، وأول ما الجهاز الحقيقي يتفتح يختار نفسه من القائمة."} />}

      {report && rows.length ? <DeviceReport names={rows.map((r) => deviceOf(r).name)} /> : null}

      {open ? <DeviceDialog settings={settings} row={open === "new" ? null : open} kinds={kinds} readOnly={readOnly} onClose={() => setOpen(null)} onCreated={offerBox} /> : null}
      <AskBoxAccount row={askBox} onDone={() => setAskBox(null)} />
      <Confirm open={!!del} onClose={() => setDel(null)} danger confirmLabel="رفض" title={`رفض ${del ? deviceOf(del).name : ""}؟`}
        description="طلب التسجيل هيتشال. الجهاز يقدر يطلب التسجيل تاني."
        onConfirm={() => { if (del) void db.update("staffRequests", del.id, { status: "cancelled" }); setDel(null); }} />
    </Card>
  );
}

const hourLabel = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "صباحاً" : "مساءً"}`;

/** إعدادات جهاز واحد: بتتحفظ مرة واحدة بزر «حفظ التعديلات» */
function DeviceDialog({ settings, row, kinds, readOnly, onClose, onCreated }: { settings: MfgSettings; row: StaffRequest | null; kinds: DeviceKind[]; readOnly: boolean; onClose: () => void; onCreated: (r: StaffRequest) => void }) {
  const db = useDbNow();
  const drafts = useDrafts();
  const { toast } = useToast();
  const { staff, branches, branchId } = useSession();
  const all = useDevices();
  const lists = listsOf(settings);
  const tills = branches.filter((b) => !b.isCentral);
  const d = row ? deviceOf(row) : null;
  const [name, setName] = useState(d?.name ?? "");
  const [kind, setKind] = useState<DeviceKind>(d?.deviceKind ?? kinds[0]);
  const [branch, setBranch] = useState(row?.branchId ?? (tills.some((b) => b.id === branchId) ? branchId! : tills[0]?.id ?? ""));
  const [on, setOn] = useState(row ? row.status === "active" : true);
  const [code, setCode] = useState(d?.code ?? "");
  const [interactive, setInteractive] = useState(!!d?.interactive);
  // طابعة الجهاز: بتاعته هو؛ جهاز قديم من غير طابعة بيبدأ من طابعة فواتير الفرع القديمة (وبتتعمل له نسخة لوحده)
  const printers = allPrinters(lists, branches.map((b) => b.id));
  const own = printers.find((p) => p.id === d?.printerId) ?? null;
  const legacy = !own && row ? savedPrintOf(lists, row.branchId).printers.find((p) => p.id === savedPrintOf(lists, row.branchId).receiptPrinterId) ?? null : null;
  const start = own ?? legacy;
  const [hasPrinter, setHasPrinter] = useState(own ? true : legacy ? true : !row && (kinds[0] === "main" || kinds[0] === "kiosk"));
  const [pName, setPName] = useState(start?.name ?? (d?.name ? `طابعة ${d.name}` : ""));
  const [pIp, setPIp] = useState(start?.ip ?? "");
  const [paper, setPaper] = useState<PrinterDef["paper"]>(start?.paper ?? "80");
  // إقفال اليوم (لكل الفرع)
  const bset = savedPrintOf(lists, branch);
  const [dayHour, setDayHour] = useState<string>(bset.dayAutoHour == null ? "" : String(bset.dayAutoHour));
  const [dayBlock, setDayBlock] = useState(!!bset.dayBlockOpen);
  // محطة الطباعة على الجهاز ده + تنبيه وقوفها (Saqr 2026-12-09)
  const [host, setHost] = useState(!!row && bset.stationHostId === row.id);
  const [hostAsk, setHostAsk] = useState(false);
  const oldHost = bset.stationHostId && bset.stationHostId !== row?.id ? bset.stationHostId : null;
  const oldHostRow = useLive("staffRequests", { where: { id: oldHost ?? "-" } }, { enabled: !!oldHost }).data.find((r) => r.id === oldHost);
  const oldHostName = String((oldHostRow?.data as { name?: string } | undefined)?.name ?? "جهاز تاني");
  const [alertOn, setAlertOn] = useState(!!bset.stationAlert?.on);
  const [alertMin, setAlertMin] = useState(String(bset.stationAlert?.minutes ?? 2));
  const [alertTo, setAlertTo] = useState<string[]>(bset.stationAlert?.to ?? []);
  const members = useLive("memberships").data.filter((m) => m.active);
  // طابعة احتياطية لطابعة الفواتير
  const [backup, setBackup] = useState(start?.backupId ?? "");
  const [backupSec, setBackupSec] = useState(String(start?.backupAfterSec ?? 30));
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const prints = PRINTS_RECEIPTS.includes(kind);
  const main = kind === "main";
  const bName = branches.find((b) => b.id === branch)?.name.ar ?? "";
  const finAccounts = useLive("finAccounts").data;
  const [copying, setCopying] = useState(false);
  const formPrinter: PrinterDef | null = prints && hasPrinter ? { id: own?.id ?? "test", name: pName.trim() || `طابعة ${name.trim()}`, ip: pIp.trim(), paper, kind: "receipt" } : null;
  const issues = deviceIssues({
    kind, branchId: branch || null, code: main ? (code.trim() || (row ? null : "auto")) : null, printer: formPrinter, stationOn: !!bset.stationOn,
    hasBox: row && main && finAccounts.length ? finAccounts.some((a) => a.linkType === BOX_LINK && a.linkId === row.id) : null,
  });

  const save = async () => {
    if (!name.trim()) return void toast({ tone: "warn", title: "اكتب اسم الجهاز" });
    if (!branch) return void toast({ tone: "warn", title: "اختار فرع الجهاز" });
    const cleanCode = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8);
    if (main && row && cleanCode && nextCode(all, cleanCode, row.id) !== cleanCode) return void toast({ tone: "warn", title: "الكود ده على جهاز تاني" });
    setBusy(true);
    try {
      // التعديلات المعلقة في الصفحة بتتحفظ الأول عشان ما تضيعش
      if (drafts?.dirty && !(await drafts.save())) return;
      let l = lists;
      let printerId: string | null = own?.id ?? null;
      if (prints && hasPrinter) {
        printerId = own?.id ?? uuid();
        l = withPrinter(l, { id: printerId, name: pName.trim() || `طابعة ${name.trim()}`, ip: pIp.trim(), paper, kind: "receipt", branchId: branch, backupId: backup || null, backupAfterSec: Math.max(10, Number(backupSec) || 30) });
      } else if (own) {
        l = withoutPrinter(l, printers.find((p) => p.id === own.id)!.branchId, own.id);
        printerId = null;
      }
      if (main) l = withPrintFor(l, branch, { dayAutoHour: dayHour === "" ? null : Number(dayHour), dayBlockOpen: dayBlock });
      if (row && (kind === "main" || kind === "entry")) {
        const cur = savedPrintOf(l, branch).stationHostId ?? null;
        l = withPrintFor(l, branch, {
          stationHostId: host ? row.id : cur === row.id ? null : cur,
          ...(host ? { stationAlert: { on: alertOn, minutes: Math.max(1, Number(alertMin) || 2), to: alertTo } } : {}),
        });
      }
      if (l !== lists) await db.update("mfgSettings", settings.id, { lists: l });
      if (row) {
        await setDevice(db, row, { name: name.trim(), deviceKind: kind, code: main ? cleanCode || nextCode(all, d?.code ?? d?.currentCode, row.id) : null, interactive, printerId }, { status: on ? "active" : "off", branchId: branch });
      } else {
        const r = await defineDevice(db, { name, kind, branchId: branch, who: staff?.name ?? "", rows: all, extra: { interactive, printerId } });
        if (!on) await db.update("staffRequests", r.id, { status: "off" });
        onCreated(r);
      }
      toast({ tone: "success", title: row ? "تم حفظ الجهاز" : `اتعرف جهاز «${name.trim()}»`, description: row ? undefined : "أول ما الجهاز الحقيقي يتفتح، يختار نفسه من القائمة." });
      onClose();
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  // «نسخ الجهاز»: جهاز جديد بنفس النوع والفرع والإعدادات، وطابعة فواتير جديدة بنفس الورق (الـ IP بيتكتب للطابعة الجديدة)
  const copy = async () => {
    if (!row || !d) return;
    setCopying(true);
    try {
      if (drafts?.dirty && !(await drafts.save())) return;
      const newName = `${d.name} (نسخة)`;
      let printerId: string | null = null;
      if (own) {
        printerId = uuid();
        await db.update("mfgSettings", settings.id, { lists: withPrinter(lists, { id: printerId, name: `طابعة ${newName}`, ip: "", paper: own.paper, kind: "receipt", branchId: row.branchId ?? branch }) });
      }
      const r = await defineDevice(db, { name: newName, kind: d.deviceKind, branchId: row.branchId ?? branch, who: staff?.name ?? "", rows: all, extra: { interactive: !!d.interactive, printerId } });
      toast({ tone: "success", title: `اتعمل «${newName}»`, description: "غيّر اسمه واكتب IP طابعته، وأول ما الجهاز الحقيقي يتفتح يختاره من القائمة." });
      onClose();
      onCreated(r);
    } catch (e) {
      toast({ tone: "error", title: "تعذر النسخ", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setCopying(false);
    }
  };
  const remove = async () => {
    if (!row) return;
    if (drafts?.dirty && !(await drafts.save())) return;
    if (own) await db.update("mfgSettings", settings.id, { lists: withoutPrinter(lists, printers.find((p) => p.id === own.id)!.branchId, own.id) });
    await db.update("staffRequests", row.id, { status: "cancelled" });
    toast({ tone: "success", title: `اتشال ${d?.name ?? "الجهاز"}` });
    onClose();
  };
  const guard = useDialogChanges(readOnly ? {} : { الاسم: name, النوع: kind, الفرع: branch, "شغال": on, الكود: code, "تفاعلي": interactive, "طابعة الفواتير": hasPrinter, "اسم الطابعة": pName, "IP الطابعة": pIp, "ورق الطابعة": paper, "إقفال تلقائي": dayHour, "منع الإقفال مع فواتير مفتوحة": dayBlock, "محطة الطباعة على الجهاز ده": host, "تنبيه وقوف المحطة": alertOn, "مدة التنبيه": alertMin, "مين يوصله التنبيه": [...alertTo].sort(), "الطابعة الاحتياطية": backup, "التحويل للاحتياطية بعد": backupSec }, save, onClose);
  const kOpts = DEVICE_KINDS.filter((k) => kinds.includes(k.value));

  return (
    <Dialog open onClose={guard.close} size="lg" title={row ? `إعدادات ${d?.name}` : "جهاز جديد"}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {row && !readOnly ? <Button variant="ghost" icon={<Trash2 />} className="me-auto text-danger" onClick={() => setDel(true)}>حذف الجهاز</Button> : null}
          {formPrinter && branch ? <TestPrintButton lists={lists} branchId={branch} printer={formPrinter} /> : null}
          {row && !readOnly ? <Button variant="outline" size="sm" icon={<Copy />} loading={copying} onClick={() => void copy()}>نسخ الجهاز</Button> : null}
          <Button variant="ghost" onClick={guard.close}>{readOnly ? "إغلاق" : "إلغاء"}</Button>
          {readOnly ? null : <Button loading={busy} onClick={() => void save()}>حفظ التعديلات</Button>}
        </div>
      }>
      {guard.el}
      <IssuesBox issues={issues} />
      <fieldset disabled={readOnly} className="mt-3 grid gap-5">
        <section className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="اسم الجهاز" placeholder="مثلاً: كاشير 1" value={name} onChange={(e) => setName(e.target.value)} />
            <Select label={<HelpLabel label="الفرع" help="الجهاز بيشتغل على الفرع ده: طلباته وورديته وطابعته تبع الفرع." />} value={branch} onChange={(e) => setBranch(e.target.value)} options={tills.map((b) => ({ value: b.id, label: b.name.ar || b.name.en }))} />
          </div>
          {kOpts.length > 1 ? (
            <div className="grid gap-1">
              <span className="text-[13px] font-semibold text-ink-2"><HelpLabel label="النوع" help={kOpts.map((k) => `${k.label}: ${k.note}`).join(" — ")} /></span>
              <Segmented label="النوع" value={kind} onChange={setKind} options={kOpts.map((k) => ({ value: k.value, label: k.label }))} />
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
            {main ? <Input label={<HelpLabel label="الكود" help="بادئة أرقام الفواتير والوردية على الجهاز ده (مثلاً POS1). لازم يختلف من جهاز للتاني." />} dir="ltr" placeholder="POS1" value={code} onChange={(e) => setCode(e.target.value)} /> : null}
            {kind === "kitchen" ? <Switch checked={interactive} onChange={setInteractive} label={<HelpLabel label="جهاز تفاعلي" help="الشيف بيتعامل من الجهاز ده (بدأ، جاهز، خلصان) بصلاحية «التعامل مع شاشة المطبخ». الأجهزة التانية للعرض بس." />} /> : null}
            <Switch checked={on} onChange={setOn} label={<HelpLabel label="الجهاز شغال" help="الجهاز الموقوف ما بيفتحش لحد ما يتشغل تاني." />} />
          </div>
        </section>

        {prints ? (
          <section className="grid gap-3 rounded-2xl border border-line p-3">
            <Head title={<span className="inline-flex items-center gap-1.5"><Printer className="size-4 text-primary" />طابعة الفواتير بتاعة الجهاز ده</span>} help="الفواتير والتقارير اللي بتطلع من الجهاز ده بتتطبع على الطابعة دي. كل جهاز ليه طابعته." />
            <Switch checked={hasPrinter} onChange={setHasPrinter} label="الجهاز ده ليه طابعة فواتير" />
            {hasPrinter ? (
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_8rem]">
                <Input label="اسم الطابعة" value={pName} onChange={(e) => setPName(e.target.value)} />
                <Input label={<HelpLabel label="IP" help="عنوان الطابعة على الشبكة، محتاجه لما محطة الطباعة تكون شغالة. من غيرها الجهاز بيطبع على الطابعة المتعرفة عليه في ويندوز." />} dir="ltr" placeholder="192.168.1.50" value={pIp} onChange={(e) => setPIp(e.target.value)} />
                <Select label="الورق" value={paper} onChange={(e) => setPaper(e.target.value as PrinterDef["paper"])} options={[{ value: "80", label: "80 مم" }, { value: "58", label: "58 مم" }]} />
              </div>
            ) : null}
            {hasPrinter ? <BackupPicker printers={printers.filter((p) => p.branchId === branch && p.id !== own?.id)} value={backup} onChange={setBackup} sec={backupSec} onSec={setBackupSec} /> : null}
            {legacy && !own ? <p className="text-[12.5px] text-muted">البيانات دي من طابعة فواتير الفرع القديمة، ولما تحفظ هتبقى طابعة الجهاز ده لوحده.</p> : null}
          </section>
        ) : null}

        {main ? (
          <section className="grid gap-3 rounded-2xl border border-line p-3">
            <Head title="إقفال اليوم" help={`اليوم بيبدأ من آخر إقفال وبيخلص لما حد بصلاحية «إقفال اليوم» يقفله من شاشة الوردية. الإعداد ده بيتطبق على كل أجهزة فرع ${bName}.`} />
            <Select label={<HelpLabel label="إقفال تلقائي لو محدش قفل اليوم" help="لو اليوم ما اتقفلش، بيتقفل لوحده في الساعة دي من أي جهاز كاشير مفتوح، والفواتير المفتوحة بتترحل لليوم اللي بعده." />} value={dayHour} onChange={(e) => setDayHour(e.target.value)}
              options={[{ value: "", label: "من غير إقفال تلقائي" }, ...Array.from({ length: 24 }, (_, i) => (i + 5) % 24).map((h) => ({ value: String(h), label: `الساعة ${hourLabel(h)}` }))]} />
            <Switch checked={dayBlock} onChange={setDayBlock} label={<HelpLabel label="ممنوع إقفال اليوم لو فيه فواتير مفتوحة" help="شغال: لازم كل الفواتير المفتوحة في الفرع تتقفل الأول. مقفول: الفواتير المفتوحة بتترحل لليوم اللي بعده، وعددها وإجماليها بيظهر في تقرير الإقفال." />} />
          </section>
        ) : null}

        {row && (kind === "main" || kind === "entry") ? (
          <section className="grid gap-3 rounded-2xl border border-line p-3">
            <Head title="محطة الطباعة" help={`جهاز واحد في الفرع عليه محطة الطباعة، وهو اللي بيطبع شغل كل الأجهزة على الطابعات بالـ IP. أول ما الجهاز ده يتفتح بيطلب تنزيل المحطة لو مش متثبتة عليه، والأجهزة التانية ما بتطلبش. لو غيرت الجهاز، فعّلها على الجهاز الجديد وهو اللي هيطلب التنزيل.${bset.stationHostId && bset.stationHostId !== row.id ? " المحطة دلوقتي متحددة على جهاز تاني في الفرع، ولو فعلتها هنا هتتنقل للجهاز ده." : ""}`} />
            <Switch checked={host} onChange={(v) => (v && oldHost ? setHostAsk(true) : setHost(v))} label="محطة الطباعة على الجهاز ده" />
            {/* محطة واحدة بس في الفرع (Saqr 2026-12-09 18:20): جهاز تاني معرف كمحطة؟ احذفها منه أو إلغاء */}
            <Dialog open={hostAsk} onClose={() => setHostAsk(false)} size="sm" title="فيه محطة طباعة في الفرع" description={`الجهاز «${oldHostName}» معرّف كمحطة الطباعة في الفرع ده. الفرع فيه محطة واحدة بس.`}>
              <div className="grid gap-2">
                <Button block onClick={() => { setHost(true); setHostAsk(false); }}>احذف المحطة من «{oldHostName}» وخليها على الجهاز ده</Button>
                <Button variant="secondary" block onClick={() => setHostAsk(false)}>إلغاء</Button>
                <p className="text-[12.5px] text-muted">بعد الحفظ، المحطة القديمة بتبطل تطبع أول ما الجديدة تتثبت على الجهاز ده.</p>
              </div>
            </Dialog>
            {host ? (
              <div className="grid gap-3 rounded-xl bg-surface-2 p-3">
                <StationPanel branchId={branch} readOnly={readOnly} />
                <Switch checked={alertOn} onChange={setAlertOn} label={<HelpLabel label="تنبيه لو المحطة وقفت" help="لو المحطة وقفت المدة دي، بيوصل إشعار على موبايل المستخدمين اللي تختارهم (لازم يكونوا مفعلين إشعارات اللاسلكي على موبايلاتهم). التنبيه بيتبعت من أي شاشة كاشير أو مطبخ مفتوحة في الفرع." />} />
                {alertOn ? (
                  <>
                    <Select label="بعد" value={alertMin} onChange={(e) => setAlertMin(e.target.value)} options={[1, 2, 3, 5, 10, 15].map((m) => ({ value: String(m), label: `${m} دقيقة` }))} />
                    <div className="grid gap-1.5">
                      <span className="text-[13px] font-semibold text-ink-2">التنبيه يوصل لـ</span>
                      <div className="flex flex-wrap gap-1.5">
                        {members.map((m) => {
                          const on = alertTo.includes(m.id);
                          return (
                            <button key={m.id} type="button" onClick={() => setAlertTo(on ? alertTo.filter((x) => x !== m.id) : [...alertTo, m.id])}
                              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[13px] font-semibold ${on ? "border-brass bg-brass/15 text-brass-text" : "border-line text-muted"}`}>
                              {on ? <Check className="size-3.5" /> : null}{m.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
      </fieldset>

      {main && row && row.status !== "pending" ? (
        <section className="mt-5 grid gap-2">
          <Head title="صندوق الجهاز" help="حساب الصندوق في شجرة الحسابات، المبلغ اللي يفضل فيه عند الإقفال، حدود الكاش، والترحيل للخزينة. الخانات دي بتتحفظ أول ما تخرج منها." />
          <BoxSettingsRow row={row} readOnly={readOnly} />
        </section>
      ) : null}
      {row && deviceOf(row).unbound ? (
        <p className="mt-4 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn"><Link2 className="size-4" />الجهاز ده لسه ما اتربطش بجهاز حقيقي: افتح الكاشير على الجهاز واختار «{d?.name}» من القائمة.</p>
      ) : null}
      <Confirm open={del} onClose={() => setDel(false)} danger confirmLabel="حذف" title={`حذف ${d?.name ?? ""}؟`}
        description="الجهاز وطابعته هيتشالوا من القائمة؛ لو القفل شغال الجهاز هيطلب التسجيل تاني. الطلبات القديمة بتفضل باسمه."
        onConfirm={() => { setDel(false); void remove(); }} />
    </Dialog>
  );
}

/** طابعة احتياطية (Saqr 2026-12-09): لو الطابعة دي ما طبعتش في المدة دي، الشغل بيتحول للاحتياطية لوحده */
export function BackupPicker({ printers, value, onChange, sec, onSec }: { printers: { id: string; name: string }[]; value: string; onChange: (v: string) => void; sec: string; onSec: (v: string) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label={<HelpLabel label="طابعة احتياطية" help="لو الطابعة دي ما طبعتش (مقفولة أو مش متوصلة)، الطلبية أو الفاتورة بتتحول لوحدها للطابعة الاحتياطية بعد المدة اللي تحددها. محتاجة محطة الطباعة." />} value={value} onChange={(e) => onChange(e.target.value)}
        options={[{ value: "", label: "من غير احتياطية" }, ...printers.map((p) => ({ value: p.id, label: p.name }))]} />
      {value ? <Select label="التحويل بعد" value={sec} onChange={(e) => onSec(e.target.value)} options={[15, 30, 45, 60, 90, 120].map((x) => ({ value: String(x), label: x < 60 ? `${x} ثانية` : `${x / 60} دقيقة` }))} /> : null}
    </div>
  );
}
