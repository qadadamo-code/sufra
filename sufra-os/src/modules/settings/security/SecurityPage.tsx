/**
 * الأمان (security centre, 0120/0121): two-step sign-in for the owner, the devices that use this restaurant,
 * PIN lockouts, security settings and the tamper-evident audit chain. Every action is checked again on the server
 * (owner/admin; with TOTP on, an aal2 session). Needs the cloud database.
 */
import { useCallback, useEffect, useState } from "react";
import { CloudOff, Fingerprint, KeyRound, Link2, MonitorSmartphone, ShieldAlert, ShieldCheck } from "lucide-react";
import { useSession } from "@/auth/session";
import { deviceId } from "@/auth/device";
import type { SecurityDevice, SecuritySettings } from "@/data/repo";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { ago } from "@/lib/time";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, EmptyState, Input, OtpInput, Segmented, Spinner, useToast } from "@/ui";
import { SettingsNav } from "../SettingsNav";
import { DeviceSignOut, SessionsCard, UnverifiedCard } from "./SessionsCard";

type Overview = Awaited<ReturnType<NonNullable<ReturnType<typeof useDb>["repo"]["security"]>["overview"]>>;

export default function SecurityPage() {
  const { L, lang } = useT();
  const db = useDb();
  const { role } = useSession();
  const { toast } = useToast();
  const api = db.repo.security;
  const mfa = db.repo.auth.mfa;
  const rid = db.restaurantId;
  const top = role === "owner" || role === "admin";

  const [ov, setOv] = useState<Overview | null>(null);
  const [devices, setDevices] = useState<SecurityDevice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!api || !rid || !top) return;
    try {
      const [o, d] = await Promise.all([api.overview(rid), api.devices(rid)]);
      setOv(o);
      setDevices(d);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api, rid, top]);
  useEffect(() => void load(), [load]);

  const fail = (e: unknown) => {
    const code = (e as { code?: string })?.code;
    toast({
      tone: "error",
      title: code === "mfa_required" ? L("محتاج تأكيد بخطوتين الأول", "Two-step check needed first") : L("ماقدرناش نحفظ", "Could not save"),
      description: code === "mfa_required" ? L("اكتب كود تطبيق المصادقة تحت في «الدخول بخطوتين».", "Enter your authenticator code below under two-step sign-in.") : undefined,
    });
  };

  const save = async (patch: SecuritySettings) => {
    if (!api || !rid) return;
    setBusy("settings");
    try {
      const s = await api.saveSettings(rid, patch);
      setOv((p) => (p ? { ...p, settings: s } : p));
      toast({ tone: "success", title: L("اتحفظ", "Saved") });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const setDevice = async (d: SecurityDevice, status: SecurityDevice["status"]) => {
    if (!api || !rid) return;
    setBusy(d.deviceId);
    try {
      await api.setDevice(rid, d.deviceId, status, d.label ?? undefined);
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const clearLocks = async () => {
    if (!api || !rid) return;
    setBusy("locks");
    try {
      const n = await api.clearLocks(rid);
      toast({ tone: "success", title: L(`اتفك القفل (${n})`, `Lockouts cleared (${n})`) });
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const verifyChain = async () => {
    if (!api || !rid) return;
    setBusy("chain");
    try {
      const r = await api.verifyAudit(rid);
      toast(
        r.ok
          ? { tone: "success", title: L(`السجل سليم: ${r.checked} حركة`, `Audit log intact: ${r.checked} entries`) }
          : { tone: "error", title: L(`السجل اتعدل عند الحركة ${r.broken_at}`, `Audit log altered at entry ${r.broken_at}`), description: r.reason ?? undefined },
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const st = ov?.settings ?? {};
  const mine = deviceId();

  return (
    <div className="grid gap-6">
      <SettingsNav />
      <PageHeader icon={<ShieldCheck />} title={L("الأمان", "Security")} subtitle={L("الدخول بخطوتين، الأجهزة، قفل الرقم السري، وسجل الحركات المحمي", "Two-step sign-in, devices, PIN lockouts and the protected audit log")} />

      {!api ? (
        <Card>
          <EmptyState icon={<CloudOff />} title={L("متاح مع قاعدة البيانات", "Needs the cloud database")} body={L("مركز الأمان بيشتغل لما النظام يكون متصل بقاعدة بيانات المطعم.", "The security centre works when the system is connected to the restaurant database.")} />
        </Card>
      ) : !top ? (
        <Card>
          <EmptyState icon={<ShieldAlert />} title={L("لصاحب المطعم والأدمن", "Owner and admin only")} />
        </Card>
      ) : (
        <>
          {mfa ? <MfaCard /> : null}

          {rid ? <UnverifiedCard api={api} rid={rid} onFail={fail} /> : null}

          <Card className="p-5">
            <CardHeader icon={<KeyRound />} title={L("ملخص آخر ٢٤ ساعة", "Last 24 hours")} />
            {failed ? (
              <p className="text-sm text-danger">{L("ماقدرناش نقرا الملخص", "Could not load the summary")}</p>
            ) : !ov ? (
              <Spinner />
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge tone={ov.misses24h > 20 ? "danger" : ov.misses24h ? "warn" : "ok"}>{L(`رقم سري غلط: ${ov.misses24h}`, `Wrong PINs: ${ov.misses24h}`)}</Badge>
                <Badge tone="neutral">{L(`دخول: ${ov.signins24h}`, `Sign-ins: ${ov.signins24h}`)}</Badge>
                <Badge tone="info">{L(`موافقات مدير: ${ov.grants24h}`, `Manager approvals: ${ov.grants24h}`)}</Badge>
                {ov.membersWithoutPin ? <Badge tone="warn">{L(`مستخدمين من غير رقم سري: ${ov.membersWithoutPin}`, `Users without a PIN: ${ov.membersWithoutPin}`)}</Badge> : null}
                <Button size="sm" variant="secondary" disabled={busy === "locks"} onClick={() => void clearLocks()}>
                  {L("فك قفل الرقم السري", "Clear PIN lockouts")}
                </Button>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <CardHeader icon={<ShieldCheck />} title={L("إعدادات الأمان", "Security settings")} />
            <div className="mt-3 grid gap-4">
              <Row label={L("الأجهزة الجديدة", "New devices")} hint={L("«محتاجة موافقة»: أي جهاز جديد ما يدخلش بالرقم السري لحد ما توافق عليه هنا", "“Need approval”: a new device can't use PINs until you approve it here")}>
                <Segmented
                  label={L("الأجهزة الجديدة", "New devices")}
                  value={st.deviceApproval ?? "off"}
                  onChange={(v) => void save({ deviceApproval: v })}
                  options={[
                    { value: "off", label: L("تدخل على طول", "Allowed") },
                    { value: "required", label: L("محتاجة موافقة", "Need approval") },
                  ]}
                />
              </Row>
              <Row label={L("الدخول بخطوتين إجباري", "Require two-step sign-in")} hint={L("صاحب المطعم والأدمن لازم يستخدموا تطبيق مصادقة عشان يغيروا الناس والإعدادات", "Owner and admins must use an authenticator app to change people and settings")}>
                <Segmented
                  label={L("الدخول بخطوتين", "Two-step")}
                  value={st.mfaRequired ? "on" : "off"}
                  onChange={(v) => void save({ mfaRequired: v === "on" })}
                  options={[
                    { value: "off", label: L("اختياري", "Optional") },
                    { value: "on", label: L("إجباري", "Required") },
                  ]}
                />
              </Row>
              <NumberRow label={L("موافقة المدير صالحة لمدة (دقيقة)", "Manager approval lasts (minutes)")} value={st.stepUpTtlMin ?? 15} min={1} max={240} disabled={busy === "settings"} onSave={(n) => void save({ stepUpTtlMin: n })} />
              <NumberRow label={L("قفل الشاشة بعد (دقيقة من غير استخدام)", "Lock the screen after (idle minutes)")} value={st.idleLockMin ?? 30} min={1} max={720} disabled={busy === "settings"} onSave={(n) => void save({ idleLockMin: n })} />
            </div>
          </Card>

          <Card className="p-5">
            <CardHeader icon={<MonitorSmartphone />} title={L("الأجهزة", "Devices")} subtitle={L("كل جهاز فتح السيستم بحساب المطعم", "Every device that opened the system for this restaurant")} />
            {!devices ? (
              <Spinner />
            ) : !devices.length ? (
              <p className="mt-2 text-sm text-ink-3">{L("لسه مفيش أجهزة", "No devices yet")}</p>
            ) : (
              <ul className="mt-3 grid gap-2">
                {devices.map((d) => (
                  <li key={d.deviceId} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">
                        {d.label || d.userAgent || d.deviceId}
                        {d.deviceId === mine ? <span className="ms-2 text-xs text-primary">{L("(الجهاز ده)", "(this device)")}</span> : null}
                      </div>
                      <div className="text-xs text-ink-3">
                        {L("آخر ظهور", "Last seen")} {ago(d.lastSeen, lang)}
                        {d.lastIp ? ` · ${d.lastIp}` : ""}
                      </div>
                    </div>
                    <Badge tone={d.status === "active" ? "ok" : d.status === "pending" ? "warn" : "danger"}>
                      {d.status === "active" ? L("شغال", "Active") : d.status === "pending" ? L("مستني موافقة", "Pending") : L("موقوف", "Blocked")}
                    </Badge>
                    {d.status !== "active" ? (
                      <Button size="sm" variant="soft" disabled={busy === d.deviceId} onClick={() => void setDevice(d, "active")}>
                        {L("وافق", "Approve")}
                      </Button>
                    ) : null}
                    {d.deviceId !== mine && rid ? <DeviceSignOut api={api} rid={rid} deviceId={d.deviceId} onFail={fail} onDone={() => void load()} /> : null}
                    {d.status !== "blocked" && d.deviceId !== mine ? (
                      <Button size="sm" variant="danger-soft" disabled={busy === d.deviceId} onClick={() => void setDevice(d, "blocked")}>
                        {L("أوقف", "Block")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {rid ? <SessionsCard api={api} rid={rid} onFail={fail} onChanged={() => void load()} /> : null}

          <Card className="p-5">
            <CardHeader icon={<Link2 />} title={L("سجل الحركات المحمي", "Tamper-evident audit log")} subtitle={L("كل حركة فلوس وخصم ومرتبات وصلاحيات متسلسلة ببصمة؛ لو حد عدل حاجة في قاعدة البيانات هتبان هنا", "Every money, discount, payroll and permission change is hash-chained; any edit in the database shows here")} />
            <Button className="mt-3" variant="secondary" disabled={busy === "chain"} onClick={() => void verifyChain()}>
              {L("افحص السجل", "Verify the log")}
            </Button>
          </Card>
        </>
      )}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="font-semibold">{label}</div>
        {hint ? <div className="text-xs text-ink-3">{hint}</div> : null}
      </div>
      {children}
    </div>
  );
}

function NumberRow({ label, value, min, max, disabled, onSave }: { label: string; value: number; min: number; max: number; disabled?: boolean; onSave: (n: number) => void }) {
  const { L } = useT();
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const n = Math.round(Number(v));
  const ok = Number.isFinite(n) && n >= min && n <= max;
  return (
    <Row label={label}>
      <div className="flex items-center gap-2">
        <Input className="w-24" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/[^\d]/g, "").slice(0, 4))} aria-label={label} />
        <Button size="sm" variant="secondary" disabled={disabled || !ok || n === value} onClick={() => onSave(n)}>
          {L("حفظ", "Save")}
        </Button>
      </div>
    </Row>
  );
}

/** الدخول بخطوتين: add an authenticator app (QR), or lift this session to aal2 with a code */
function MfaCard() {
  const { L } = useT();
  const db = useDb();
  const { toast } = useToast();
  const mfa = db.repo.auth.mfa!;
  const [st, setSt] = useState<Awaited<ReturnType<typeof mfa.status>> | null>(null);
  const [enrol, setEnrol] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void mfa.status().then(setSt).catch(() => setSt(null)), [mfa]);
  useEffect(load, [load]);

  const start = async () => {
    setBusy(true);
    try {
      const r = await mfa.enroll("Sufra " + new Date().toISOString().slice(0, 10));
      setEnrol(r);
      setCode("");
    } catch {
      toast({ tone: "error", title: L("ماقدرناش نبدأ", "Could not start") });
    } finally {
      setBusy(false);
    }
  };
  const check = async (factorId: string, c: string) => {
    setBusy(true);
    try {
      await mfa.verify(factorId, c);
      setEnrol(null);
      setCode("");
      toast({ tone: "success", title: L("تمام، الدخول بخطوتين شغال", "Two-step sign-in is on") });
      load();
    } catch {
      setCode("");
      toast({ tone: "error", title: L("الكود غلط أو قديم", "Wrong or expired code") });
    } finally {
      setBusy(false);
    }
  };

  const factor = st?.factors[0];
  const needsCode = !!factor && st?.current !== "aal2";
  return (
    <Card className="p-5">
      <CardHeader
        icon={<Fingerprint />}
        title={L("الدخول بخطوتين", "Two-step sign-in")}
        subtitle={L("كود من تطبيق مصادقة (Google Authenticator / Microsoft Authenticator) فوق كلمة السر", "A code from an authenticator app on top of the password")}
        action={factor ? <Badge tone={needsCode ? "warn" : "ok"}>{needsCode ? L("محتاج كود", "Code needed") : L("شغال", "On")}</Badge> : <Badge tone="neutral">{L("مش مفعل", "Off")}</Badge>}
      />
      {enrol ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm">{L("امسح الكود ده بتطبيق المصادقة، وبعدين اكتب الـ٦ أرقام اللي ظاهرين", "Scan this with your authenticator app, then type the 6 digits it shows")}</p>
          <img src={enrol.qr} alt="" className="size-44 rounded-lg bg-white p-2" />
          <code className="select-all break-all text-xs text-ink-3" dir="ltr">
            {enrol.secret}
          </code>
          <OtpInput value={code} onChange={setCode} onComplete={(c) => void check(enrol.factorId, c)} disabled={busy} label={L("الكود", "Code")} autoFocus />
        </div>
      ) : needsCode && factor ? (
        <div className="mt-3 grid gap-2">
          <p className="text-sm">{L("اكتب الكود عشان تقدر تغير الناس والإعدادات من الجلسة دي", "Enter a code to change people and settings in this session")}</p>
          <OtpInput value={code} onChange={setCode} onComplete={(c) => void check(factor.id, c)} disabled={busy} label={L("الكود", "Code")} />
        </div>
      ) : !factor ? (
        <Button className="mt-3" disabled={busy} onClick={() => void start()}>
          {L("فعّل الدخول بخطوتين", "Turn on two-step sign-in")}
        </Button>
      ) : null}
    </Card>
  );
}
