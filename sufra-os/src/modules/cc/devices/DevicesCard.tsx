/**
 * اعدادات التشغيل > الكاشير > أجهزة الكاشير والكول سنتر (Saqr 2026-12-04): القفل على الأجهزة المسجلة، طلبات التسجيل
 * وموافقتها، فرع ونوع وكود كل جهاز، الإيقاف والحذف، وتقرير الطلبات على كل جهاز.
 */
import { useMemo, useState } from "react";
import { Check, MonitorSmartphone, Trash2, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { MfgSettings, StaffRequest } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { Badge, Button, Card, CardHeader, IconButton, Input, Segmented, Select, Switch, useToast } from "@/ui";
import { deviceCode } from "@/modules/pos/sale";
import { Confirm } from "../finance/ui";
import { listsOf } from "../lib";
import { AskBoxAccount, BoxSettingsRow } from "./BoxSettings";
import { BOX_LINK } from "../finance/posSync";
import { askRegister, CASHIER_KINDS, DEVICE_KINDS, deviceOf, kindLabel, nextCode, setDevice, thisDeviceId, useDevices, type DeviceKind } from "./model";

const dayStart = (daysBack: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return d.toISOString();
};

const SECTION_OF: Record<DeviceKind, string> = { main: "الكاشير", entry: "الكاشير", callcenter: "الكول سنتر", kitchen: "المطبخ", captain: "الصالة", host: "الصالة", services: "الصالة", kiosk: "الكشك" };
type LockKey = "posDevicesOnly" | "kitchenDevicesOnly" | "ccDevicesOnly";
/** one section's devices (Saqr 2026-12-04 19:03): الكاشير (رئيسي ومساعد)، الكول سنتر، المطبخ، كابتن الأوردر في الصالة */
export function DevicesCard({ settings, readOnly, kinds = CASHIER_KINDS, title = "أجهزة الكاشير", subtitle = "كل جهاز له اسم وفرع ونوع: كاشير رئيسي أو مساعد إدخال طلبات. اسم الجهاز بيتسجل على كل طلب.", lock, report = true }: {
  settings: MfgSettings;
  readOnly: boolean;
  kinds?: DeviceKind[];
  title?: string;
  subtitle?: string;
  lock?: { key: LockKey; label: string; description: string } | null;
  report?: boolean;
}) {
  const db = useDb();
  const { toast } = useToast();
  const { staff, branches, branchId } = useSession();
  const lists = listsOf(settings);
  const all = useDevices();
  const rows = all.filter((r) => kinds.includes(deviceOf(r).deviceKind));
  const kOpts = DEVICE_KINDS.filter((k) => kinds.includes(k.value)).map((k) => ({ value: k.value, label: k.label }));
  const me = thisDeviceId();
  const mine = all.find((r) => r.id === me);
  const tills = branches.filter((b) => !b.isCentral);
  const bOpts = tills.map((b) => ({ value: b.id, label: b.name.ar || b.name.en }));
  const bName = (id: string | null) => tills.find((b) => b.id === id)?.name.ar ?? "—";
  const [del, setDel] = useState<StaffRequest | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DeviceKind>(kinds[0]);
  const [busy, setBusy] = useState(false);
  const pending = rows.filter((r) => r.status === "pending");
  const listed = rows.filter((r) => r.status === "active" || r.status === "off");

  const setLock = (on: boolean) => {
    if (!lock) return;
    if (on && !rows.some((r) => r.status === "active")) toast({ tone: "warn", title: "سجّل الأجهزة الأول", description: "أي جهاز مش متسجل هيطلب التسجيل وهيستنى موافقتك." });
    void db.update("mfgSettings", settings.id, { lists: { ...lists, [lock.key]: on } });
  };
  const finAccounts = useLive("finAccounts").data;
  const [askBox, setAskBox] = useState<StaffRequest | null>(null);
  /** a main cashier device without a box account: ask to open one (Saqr 2026-12-08) */
  const offerBox = (r: StaffRequest) => {
    if (readOnly || finAccounts.some((a) => a.linkType === BOX_LINK && a.linkId === r.id)) return;
    setAskBox(r);
  };
  const approve = (r: StaffRequest) => {
    const d = deviceOf(r);
    void setDevice(db, r, { approvedBy: staff?.name ?? "", approvedAt: nowIso(), ...(d.deviceKind === "main" ? { code: nextCode(all, d.code ?? d.currentCode, r.id) } : {}) }, { status: "active" });
    if (d.deviceKind === "main") offerBox(r);
  };
  const changeKind = (r: StaffRequest, k: DeviceKind) => {
    if (!kinds.includes(k)) toast({ tone: "success", title: `الجهاز بقى ${kindLabel(k)}`, description: `اتنقل لقسم ${SECTION_OF[k]} في اعدادات التشغيل.` });
    changeKindNow(r, k);
  };
  const changeKindNow = (r: StaffRequest, k: DeviceKind) => {
    void setDevice(db, r, { deviceKind: k, code: k === "main" ? nextCode(all, deviceOf(r).code ?? deviceOf(r).currentCode, r.id) : null });
    if (k === "main") offerBox(r);
  };
  const registerMe = async () => {
    if (!name.trim()) return toast({ tone: "warn", title: "اكتب اسم الجهاز" });
    setBusy(true);
    try {
      await askRegister(db, { id: me, name, kind, branchId: tills.some((b) => b.id === branchId) ? branchId : tills[0]?.id ?? null, who: staff?.name ?? "", approve: true, rows: all, currentCode: deviceCode() });
      setName("");
      toast({ tone: "success", title: "الجهاز ده اتسجل" });
      if (kind === "main") { const row = await db.get("staffRequests", me).catch(() => null); if (row) offerBox(row); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="grid gap-3 p-4">
      <CardHeader title={title} subtitle={subtitle} />
      {lock ? <Switch checked={!!lists[lock.key]} disabled={readOnly} onChange={setLock} label={lock.label} description={lock.description} /> : null}

      {!mine && !readOnly ? (
        <div className="grid gap-2 rounded-2xl border border-dashed border-line p-3">
          <div className="flex items-center gap-2 text-[14px] font-semibold"><MonitorSmartphone className="size-4 text-primary" /> الجهاز ده مش متسجل</div>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <Input label="اسم الجهاز" placeholder="مثلاً: كاشير 1" value={name} onChange={(e) => setName(e.target.value)} />
            {kOpts.length > 1 ? <Select label="النوع" value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)} options={kOpts} /> : <span />}
            <Button loading={busy} onClick={() => void registerMe()}>سجّل الجهاز ده</Button>
          </div>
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

      {listed.length ? (
        <div className="grid gap-2">
          {listed.map((r) => {
            const d = deviceOf(r);
            return (
              <div key={r.id} className={`grid items-end gap-2 rounded-2xl border border-line p-3 sm:grid-cols-[1.3fr_1fr_1fr_0.7fr_auto_auto] ${r.status === "off" ? "opacity-60" : ""}`}>
                <Input label={r.id === me ? "الاسم (الجهاز ده)" : "الاسم"} defaultValue={d.name} disabled={readOnly} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== d.name) void setDevice(db, r, { name: v }); }} />
                <Select label="النوع" value={d.deviceKind} disabled={readOnly} onChange={(e) => changeKind(r, e.target.value as DeviceKind)} options={DEVICE_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
                <Select label="الفرع" value={r.branchId ?? ""} disabled={readOnly} onChange={(e) => void db.update("staffRequests", r.id, { branchId: e.target.value || null })} options={bOpts} />
                {d.deviceKind === "main" ? (
                  <Input label="الكود" dir="ltr" defaultValue={d.code ?? ""} disabled={readOnly} hint="بادئة الفواتير والوردية" onBlur={(e) => { const v = e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8); if (v && v !== d.code) { if (nextCode(all, v, r.id) !== v) toast({ tone: "warn", title: "الكود ده على جهاز تاني" }); else void setDevice(db, r, { code: v }); } }} />
                ) : d.deviceKind === "kitchen" ? (
                  <Switch checked={!!d.interactive} disabled={readOnly} onChange={(on) => void setDevice(db, r, { interactive: on })} label="تفاعلي" />
                ) : <span />}
                <Switch checked={r.status === "active"} disabled={readOnly} onChange={(on) => void db.update("staffRequests", r.id, { status: on ? "active" : "off" })} label="شغال" />
                {!readOnly ? <IconButton label={`حذف ${d.name}`} onClick={() => setDel(r)}><Trash2 /></IconButton> : <span />}
                {d.deviceKind === "main" && r.status !== "pending" ? <div className="sm:col-span-6"><BoxSettingsRow row={r} readOnly={readOnly} /></div> : null}
              </div>
            );
          })}
        </div>
      ) : !pending.length ? <p className="text-[13px] text-muted">مفيش أجهزة متسجلة لسه.</p> : null}

      {listed.length && report ? <DeviceReport names={listed.map((r) => deviceOf(r).name)} /> : null}

      <AskBoxAccount row={askBox} onDone={() => setAskBox(null)} />
      <Confirm open={!!del} onClose={() => setDel(null)} danger confirmLabel="حذف" title={`حذف ${del ? deviceOf(del).name : ""}؟`}
        description="الجهاز هيتشال من القائمة؛ لو القفل شغال هيطلب التسجيل تاني. الطلبات القديمة بتفضل باسمه."
        onConfirm={() => { if (del) void db.update("staffRequests", del.id, { status: "cancelled" }); setDel(null); }} />
    </Card>
  );
}

/** تقرير الطلبات على كل جهاز: عددها ومبيعاتها */
export function DeviceReport({ names }: { names: string[] }) {
  const [range, setRange] = useState<"0" | "6" | "29">("0");
  const since = useMemo(() => dayStart(Number(range)), [range]);
  const orders = useLive("orders", { gte: { openedAt: since } }).data.filter((o) => o.device && o.status !== "void");
  const checks = useLive("checks", { where: { id: orders.length ? [...new Set(orders.map((o) => o.checkId).filter(Boolean) as string[])] : ["-"] } }, { enabled: orders.length > 0 }).data;
  const rows = useMemo(() => {
    const total = new Map(checks.map((c) => [c.id, c.total]));
    const by = new Map<string, { n: number; sum: number }>();
    const seen = new Set<string>();
    for (const o of orders) {
      const k = o.device as string;
      const r = by.get(k) ?? { n: 0, sum: 0 };
      r.n++;
      if (o.checkId && !seen.has(o.checkId)) (seen.add(o.checkId), (r.sum += total.get(o.checkId) ?? 0));
      by.set(k, r);
    }
    const all = [...new Set([...names, ...by.keys()])];
    return all.map((k) => ({ k, ...(by.get(k) ?? { n: 0, sum: 0 }) })).sort((a, b) => b.n - a.n);
  }, [orders, checks, names]);
  return (
    <div className="grid gap-2 rounded-2xl bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[14px] font-bold">الطلبات على كل جهاز</span>
        <Segmented size="sm" label="الفترة" value={range} onChange={setRange} options={[{ value: "0", label: "النهارده" }, { value: "6", label: "آخر 7 أيام" }, { value: "29", label: "آخر 30 يوم" }]} />
      </div>
      <table className="w-full text-[14px]">
        <thead><tr className="text-muted"><th className="py-1 text-start font-medium">الجهاز</th><th className="text-start font-medium">الطلبات</th><th className="text-start font-medium">المبيعات</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.k} className="border-t border-line"><td className="py-1.5">{r.k}</td><td className="num">{r.n}</td><td className="num">{formatMoney(r.sum as Units, { lang: "ar" })}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
