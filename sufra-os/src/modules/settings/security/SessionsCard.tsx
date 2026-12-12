/**
 * Settings → Security: who is signed in where, remote sign-out (per session, per person, per device), and the writes a
 * device queued offline that the server could not verify (0170_security_sessions.sql). Owner / admin only; every action
 * is checked again on the server (owner/admin, aal2 when two-step sign-in is on).
 */
import { useCallback, useEffect, useState } from "react";
import { History, LogOut, MonitorSmartphone, UserX } from "lucide-react";
import type { SecurityApi, SecuritySession, UnverifiedWrite } from "@/data/repo";
import { useT } from "@/i18n/i18n";
import { ago } from "@/lib/time";
import { Badge, Button, Card, CardHeader, Spinner, useToast } from "@/ui";

type Fail = (e: unknown) => void;

export function SessionsCard({ api, rid, onFail, onChanged }: { api: SecurityApi; rid: string; onFail: Fail; onChanged?: () => void }) {
  const { L, lang } = useT();
  const { toast } = useToast();
  const [rows, setRows] = useState<SecuritySession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!api.sessions) return;
    try {
      setRows(await api.sessions(rid));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api, rid]);
  useEffect(() => void load(), [load]);

  if (!api.sessions) return null;

  const run = async (key: string, f: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await f();
      toast({ tone: "success", title: done });
      await load();
      onChanged?.();
    } catch (e) {
      const code = (e as { code?: string; message?: string })?.code ?? (e as { message?: string })?.message;
      if (code === "account_shared") toast({ tone: "error", title: L("الحساب ده شغال في مطعم تاني", "This login also works at another restaurant"), description: L("اقفل الجهاز أو امنع الشخص من هنا بدل الخروج من الحساب.", "Block the device or the person here instead of signing the login out.") });
      else onFail(e);
    } finally {
      setBusy(null);
    }
  };

  // one "sign out everywhere" per person shown in the list
  const people = new Map<string, { id: string; name: string; role: string }>();
  for (const s of rows ?? []) for (const m of s.members) people.set(m.id, m);

  return (
    <Card className="p-5">
      <CardHeader icon={<LogOut />} title={L("الدخول المفتوح", "Signed-in sessions")} subtitle={L("كل حساب داخل على السيستم دلوقتي؛ تقدر تخرّجه من هنا", "Every login signed in right now; sign any of them out from here")} />
      {failed ? (
        <p className="mt-2 text-sm text-danger">{L("ماقدرناش نقرا الجلسات", "Could not load the sessions")}</p>
      ) : !rows ? (
        <Spinner />
      ) : !rows.length ? (
        <p className="mt-2 text-sm text-ink-3">{L("مفيش جلسات", "No sessions")}</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">
                  {s.members.map((m) => m.name).join("، ") || s.userId.slice(0, 8)}
                  {s.current ? <span className="ms-2 text-xs text-primary">{L("(إنت)", "(you)")}</span> : null}
                </div>
                <div className="truncate text-xs text-ink-3">
                  {s.userAgent ?? L("جهاز غير معروف", "Unknown device")}
                  {s.ip ? ` · ${s.ip}` : ""}
                  {s.lastActiveAt ? ` · ${L("آخر نشاط", "last active")} ${ago(s.lastActiveAt, lang)}` : ""}
                  {s.devices.length ? ` · ${s.devices.map((d) => d.label || d.deviceId).join("، ")}` : ""}
                </div>
              </div>
              {s.aal === "aal2" ? <Badge tone="ok">{L("بخطوتين", "Two-step")}</Badge> : null}
              {s.actors ? <Badge tone="info">{L(`شغال عليه ${s.actors}`, `${s.actors} acting`)}</Badge> : null}
              {s.revoked ? <Badge tone="danger">{L("اتقفل", "Signed out")}</Badge> : null}
              {s.shared ? (
                <Badge tone="warn">{L("حساب مشترك مع مطعم تاني", "Shared with another restaurant")}</Badge>
              ) : !s.revoked && api.revokeSession ? (
                <Button size="sm" variant="danger-soft" disabled={busy === s.id} onClick={() => void run(s.id, () => api.revokeSession!(rid, s.id), L("اتعمل خروج للجلسة", "Session signed out"))}>
                  {L("خروج", "Sign out")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {people.size && api.revokeMember ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {[...people.values()].map((m) => (
            <Button key={m.id} size="sm" variant="secondary" icon={<UserX />} disabled={busy === m.id} onClick={() => void run(m.id, () => api.revokeMember!(rid, m.id), L(`${m.name}: اتعمل خروج من كل الأجهزة`, `${m.name}: signed out everywhere`))}>
              {L(`خروج ${m.name} من كل حاجة`, `Sign ${m.name} out everywhere`)}
            </Button>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

/** the device's sign-out button (tokens end; its session ends unless the login is shared) */
export function DeviceSignOut({ api, rid, deviceId, onFail, onDone }: { api: SecurityApi; rid: string; deviceId: string; onFail: Fail; onDone: () => void }) {
  const { L } = useT();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!api.revokeDevice) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={<MonitorSmartphone />}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api.revokeDevice!(rid, deviceId, false);
          toast({ tone: "success", title: r.signedOut ? L("الجهاز اتعمل له خروج", "Device signed out") : L("اللي شغال على الجهاز اتقفل له", "The person on the device was locked out") });
          onDone();
        } catch (e) {
          onFail(e);
        } finally {
          setBusy(false);
        }
      }}
    >
      {L("خروج", "Sign out")}
    </Button>
  );
}

const TABLE_LABEL: Record<UnverifiedWrite["table"], [string, string]> = {
  order_items: ["صنف في طلب", "Order line"],
  payments: ["دفع / مرتجع", "Payment / refund"],
  cash_movements: ["حركة درج", "Drawer move"],
  checks: ["فاتورة", "Bill"],
};

/** writes made offline that the server could not verify (expired token, approval typed offline): approve or reject */
export function UnverifiedCard({ api, rid, onFail }: { api: SecurityApi; rid: string; onFail: Fail }) {
  const { L, lang } = useT();
  const { toast } = useToast();
  const [rows, setRows] = useState<UnverifiedWrite[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!api.unverified) return;
    try {
      setRows(await api.unverified(rid));
    } catch {
      setRows([]);
    }
  }, [api, rid]);
  useEffect(() => void load(), [load]);

  if (!api.unverified || !rows?.length) return null;

  const decide = async (w: UnverifiedWrite, approve: boolean) => {
    setBusy(w.id);
    try {
      await api.resolveUnverified!(rid, w.id, approve);
      toast({ tone: "success", title: approve ? L("اتسجلت", "Applied") : L("اترفضت", "Rejected") });
      await load();
    } catch (e) {
      onFail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-5">
      <CardHeader icon={<History />} title={L("حركات مستنية مراجعتك", "Waiting for your review")} subtitle={L("حركات حساسة اتعملت والجهاز من غير نت، وماقدرناش نتأكد مين عملها أو مين وافق عليها", "Sensitive writes made offline whose person or approval could not be verified")} />
      <ul className="mt-3 grid gap-2">
        {rows.map((w) => (
          <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                {L(...TABLE_LABEL[w.table])} · {w.op}
                {typeof w.data.amount === "number" ? <span className="num ms-2">{String(w.data.amount)}</span> : null}
              </div>
              <div className="truncate text-xs text-ink-3">
                {w.actor ?? L("مش معروف", "unknown person")} · {w.reason} · {ago(w.queuedAt ?? w.flaggedAt, lang)}
                {typeof w.data.reason === "string" ? ` · ${w.data.reason}` : ""}
              </div>
            </div>
            <Button size="sm" variant="soft" disabled={busy === w.id} onClick={() => void decide(w, true)}>
              {L("سجّلها", "Apply")}
            </Button>
            <Button size="sm" variant="danger-soft" disabled={busy === w.id} onClick={() => void decide(w, false)}>
              {L("ارفض", "Reject")}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
