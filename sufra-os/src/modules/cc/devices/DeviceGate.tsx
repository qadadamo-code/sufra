/**
 * بوابة الجهاز: لما «الكاشير يفتح على الأجهزة المسجلة بس» شغال، الجهاز اللي مش متسجل بيطلب التسجيل
 * ويستنى موافقة المدير. جهاز الكول سنتر بيروح لشاشة الكول سنتر، وجهاز الكاشير الرئيسي بياخد كود الفواتير بتاعه.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { Ban, Hourglass, MonitorSmartphone } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { Button, Card, Dialog, Input, Segmented, Select, Skeleton, useToast } from "@/ui";
import { deviceCode, setDeviceCode } from "@/modules/pos/sale";
import { listsOf } from "../lib";
import { printOf } from "../print/setup";
import { askRegister, bindDevice, DEVICE_KINDS, deviceOf, kindLabel, useDevices, useThisDevice, type DeviceKind } from "./model";
import { useApproval } from "@/auth/approval";
import { backendConfig } from "@/data";

type Where = "pos" | "callcenter" | "kitchen" | "kiosk";
const HOME: Partial<Record<DeviceKind, string>> = { callcenter: "/callcenter", kitchen: "/kitchen", kiosk: "/kiosk" };

// الإدارة بس (المالك والأدمن) تسجيلها بيتوافق عليه على طول؛ أي حد تاني طلبه بيستنى الموافقة
const isManager = (role: string | null | undefined) => role === "owner" || role === "admin";

/** where: the screen being opened (the cashier, or the call center) */
export function DeviceGate({ where, children }: { where: Where; children: ReactNode }) {
  const me = useThisDevice();
  const settings = useLive("mfgSettings").data[0] ?? null;
  const lists = listsOf(settings);
  // تسجيل جهاز الكاشير والكشك والكول سنتر إجباري
  const { branchId, switchBranch, branches } = useSession();
  // المطبخ: إجباري في نظام شاشة KDS بس؛ في نظام الطابعات الشاشة للعرض وتفتح على أي جهاز
  const only = where === "kitchen" ? !printOf(lists, branchId).kitchenPrint : true;
  const d = me.active ? me.data : null;
  // the device works at its own branch
  const devBranch = me.active ? me.row?.branchId ?? null : null;
  useEffect(() => {
    if (devBranch && devBranch !== branchId && branches.some((b) => b.id === devBranch)) switchBranch(devBranch);
  }, [devBranch]); // eslint-disable-line react-hooks/exhaustive-deps
  // the main cashier takes its receipt and shift code
  useEffect(() => {
    if (d?.deviceKind === "main" && d.code && d.code !== deviceCode()) setDeviceCode(d.code);
  }, [d?.deviceKind, d?.code]);

  if (me.loading && !settings) return <Skeleton className="m-6 h-40" />;
  if (where === "callcenter" && settings && lists.callCenterOn === false)
    return (
      <Card className="mx-auto mt-12 grid max-w-md gap-3 p-6 text-center">
        <Ban className="mx-auto size-10 text-muted" />
        <h2 className="text-[18px] font-bold">الكول سنتر مش مفعّل</h2>
        <p className="text-[14px] text-muted">المدير يفعّله من اعدادات التشغيل ← الكول سنتر.</p>
      </Card>
    );
  // كل جهاز بيروح لشاشته: الكول سنتر لشاشة الكول سنتر، وجهاز المطبخ للمطبخ (لما قفل الأجهزة شغال)
  if (where === "pos" && d && HOME[d.deviceKind]) return <Navigate to={HOME[d.deviceKind]!} replace />;
  if (where === "callcenter" && d && d.deviceKind !== "callcenter") return <Navigate to={HOME[d.deviceKind] ?? "/pos"} replace />;
  // تسجيل الجهاز من شاشته: من غير قفل، الجهاز اللي مش متسجل بيشوف زرار «سجّل الجهاز ده» فوق
  // جهاز طلب التسجيل أو اتوقف: ما يفتحش لحد ما الإدارة توافق، حتى لو القفل مش شغال
  if (!d && (me.row?.status === "pending" || me.row?.status === "off")) return <Register where={where} />;
  if (!only) return <>{!d && !me.loading && where !== "kitchen" ? <RegisterBar where={where} status={me.row?.status ?? null} name={me.data?.name ?? ""} /> : null}{children}</>;
  if (where === "kiosk") {
    if (d?.deviceKind === "kiosk") return <>{children}</>;
    if (d) return <Navigate to={HOME[d.deviceKind] ?? "/pos"} replace />;
  } else if (where === "kitchen") {
    if (d?.deviceKind === "kitchen") return <>{children}</>;
    if (d)
      return (
        <Card className="mx-auto mt-12 grid max-w-md gap-3 p-6 text-center">
          <Ban className="mx-auto size-10 text-muted" />
          <h2 className="text-[18px] font-bold">الجهاز ده مش جهاز مطبخ</h2>
          <p className="text-[14px] text-muted">الجهاز «{d.name}» متسجل كـ {kindLabel(d.deviceKind)}. شاشة المطبخ بتفتح على أجهزة المطبخ المحددة من اعدادات التشغيل ← المطبخ.</p>
        </Card>
      );
  } else if (d) return <>{children}</>;
  return <Register where={where} />;
}

function RegisterBar({ where, status, name }: { where: Where; status: string | null; name: string }) {
  const [open, setOpen] = useState(false);
  const [hide, setHide] = useState(false);
  if (status === "off") return null;
  if (status === "pending")
    return (
      <div className="fixed bottom-24 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-warn-soft px-4 py-2 text-[13.5px] font-semibold text-warn shadow-lg">
        <Hourglass className="size-4" /> الجهاز «{name}» مستني موافقة المدير على التسجيل
      </div>
    );
  return (
    <>
      {hide ? null : <div className="fixed bottom-24 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface py-1.5 pe-1.5 ps-4 text-[13.5px] shadow-lg">
        <MonitorSmartphone className="size-4 text-primary" />
        <span className="font-semibold">الجهاز ده مش متسجل</span>
        <Button size="sm" onClick={() => setOpen(true)}>سجّل الجهاز ده</Button>
        <button type="button" aria-label="إخفاء" className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-2" onClick={() => setHide(true)}>×</button>
      </div>}
      <Dialog open={open} onClose={() => setOpen(false)} size="sm" title="تسجيل الجهاز">
        <Register where={where} inline onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function Register({ where, inline = false, onDone }: { where: Where; inline?: boolean; onDone?: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const { staff, branchId, branches } = useSession();
  const me = useThisDevice();
  const rows = useDevices();
  const [name, setName] = useState("");
  const kinds: DeviceKind[] = where === "callcenter" ? ["callcenter"] : where === "kitchen" ? ["kitchen"] : where === "kiosk" ? ["kiosk"] : ["main", "entry", "captain"];
  const [kind, setKind] = useState<DeviceKind>(kinds[0]);
  const tills = branches.filter((b) => !b.isCentral);
  const [branch, setBranch] = useState(branchId && tills.some((b) => b.id === branchId) ? branchId : tills[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  // the demo (no backend configured: everything in this browser) registers any device at once, so every role can try the till
  const boss = isManager(staff?.role) || backendConfig().kind === "local";
  const approve = useApproval();
  // الأجهزة المعرّفة من اعدادات التشغيل ولسه ما اتربطتش: الجهاز يختار نفسه منها
  const defined = rows.filter((r) => r.status === "active" && deviceOf(r).unbound && kinds.includes(deviceOf(r).deviceKind));
  const [pick, setPick] = useState("");
  const bName = (id: string | null) => branches.find((b) => b.id === id)?.name.ar ?? "";
  const choose = async () => {
    const r = defined.find((x) => x.id === pick);
    if (!r) return;
    // اختيار الجهاز للإدارة: أي حد تاني محتاج رقم المدير
    const who = boss ? { name: staff?.name ?? "" } : await approve({ kind: "shift.other" }, `الجهاز ده هو «${deviceOf(r).name}»`);
    if (!who) return;
    setBusy(true);
    try {
      await bindDevice(db, r, who.name);
      toast({ tone: "success", title: `الجهاز ده بقى «${deviceOf(r).name}»` });
      setTimeout(() => location.reload(), 700);
    } catch (e) {
      toast({ tone: "error", title: "تعذر اختيار الجهاز", description: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  if (me.row?.status === "pending")
    return (
      <Card className="mx-auto mt-12 grid max-w-md gap-3 p-6 text-center">
        <Hourglass className="mx-auto size-10 animate-pulse text-warn" />
        <h2 className="text-[18px] font-bold">مستني موافقة المدير</h2>
        <p className="text-[14px] text-muted">الجهاز «{me.data?.name}» ({kindLabel(me.data?.deviceKind ?? "main")}) طلب يتسجل. المدير يوافق من اعدادات التشغيل (الكاشير، الكول سنتر، المطبخ، أو الصالة).</p>
      </Card>
    );
  if (me.row?.status === "off")
    return (
      <Card className="mx-auto mt-12 grid max-w-md gap-3 p-6 text-center">
        <Ban className="mx-auto size-10 text-danger" />
        <h2 className="text-[18px] font-bold">الجهاز ده موقوف</h2>
        <p className="text-[14px] text-muted">الجهاز «{me.data?.name}» اتوقف من اعدادات التشغيل. كلم المدير يشغله تاني.</p>
      </Card>
    );

  const send = async () => {
    if (!name.trim()) return toast({ tone: "warn", title: "اكتب اسم الجهاز" });
    setBusy(true);
    try {
      const r = await askRegister(db, { id: me.id, name, kind, branchId: branch || null, who: staff?.name ?? "", approve: boss, rows, currentCode: deviceCode(), old: me.row });
      toast({ tone: "success", title: boss ? "الجهاز اتسجل" : "طلب التسجيل اتبعت للمدير" });
      onDone?.();
      if (r.renewed) setTimeout(() => location.reload(), 900);
    } catch (e) {
      const msg = e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
      toast({ tone: "error", title: "تعذر تسجيل الجهاز", description: msg });
    } finally {
      setBusy(false);
    }
  };
  const body = (
    <>
      {inline ? null : <div className="flex items-center gap-3">
        <MonitorSmartphone className="size-9 text-primary" />
        <div>
          <h2 className="text-[18px] font-bold">الجهاز ده مش متسجل</h2>
          <p className="text-[13.5px] text-muted">{where === "callcenter" ? "شاشة الكول سنتر" : where === "kitchen" ? "شاشة المطبخ" : where === "kiosk" ? "الكشك" : "الكاشير"} بيفتح على الأجهزة المسجلة بس. سجّل الجهاز{boss ? "" : " والمدير يوافق"}.</p>
        </div>
      </div>}
      {defined.length ? (
        <div className="grid gap-2 rounded-2xl border border-primary/40 bg-primary-soft/30 p-3">
          <p className="text-[14px] font-bold">الجهاز ده معرّف في اعدادات التشغيل؟ اختاره</p>
          <Select aria-label="الجهاز ده هو" value={pick} onChange={(e) => setPick(e.target.value)} options={[{ value: "", label: "اختار الجهاز…" }, ...defined.map((r) => ({ value: r.id, label: `${deviceOf(r).name} · ${kindLabel(deviceOf(r).deviceKind)}${bName(r.branchId) ? ` · ${bName(r.branchId)}` : ""}` }))]} />
          <Button block loading={busy} disabled={!pick} onClick={() => void choose()}>{boss ? "الجهاز ده هو ده" : "الجهاز ده هو ده (برقم المدير)"}</Button>
          <p className="text-center text-[12.5px] text-muted">أو سجّله كجهاز جديد تحت</p>
        </div>
      ) : null}
      <Input label="اسم الجهاز" placeholder="مثلاً: كاشير 1، تابلت الصالة، كول سنتر 1" value={name} onChange={(e) => setName(e.target.value)} />
      {kinds.length > 1 ? <Segmented label="نوع الجهاز" value={kind} onChange={setKind} options={DEVICE_KINDS.filter((k) => kinds.includes(k.value)).map((k) => ({ value: k.value, label: k.label }))} /> : null}
      <p className="-mt-2 text-[12.5px] text-muted">{DEVICE_KINDS.find((k) => k.value === kind)?.note}</p>
      {tills.length > 1 ? <Select label="الفرع" value={branch} onChange={(e) => setBranch(e.target.value)} options={tills.map((b) => ({ value: b.id, label: b.name.ar || b.name.en }))} /> : null}
      <Button block size="lg" loading={busy} onClick={() => void send()}>{boss ? "سجّل الجهاز" : "ابعت طلب التسجيل"}</Button>
    </>
  );
  return inline ? <div className="grid gap-4">{body}</div> : <Card className="mx-auto mt-10 grid max-w-lg gap-4 p-6">{body}</Card>;
}
