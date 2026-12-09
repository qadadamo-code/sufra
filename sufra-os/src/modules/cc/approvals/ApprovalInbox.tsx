/**
 * موبايل المدير (Saqr 2026-12-04): طلب موافقة جاله بيظهر على أي صفحة مع رنة كل 3 ثواني (وإشعار لو الموبايل مقفول):
 * مين طلب، الطلب، السبب، والوقت، ويوافق بالرقم السري بتاعه أو يرفض.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useSession } from "@/auth/session";
import { approversFor, type Action } from "@/auth/permissions";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { Button, Dialog, PinPad, useToast } from "@/ui";
import { pushSupported, subscribeStaff } from "../hall/staffPush";
import { listsOf } from "../lib";
import { memberCan } from "../perms";
import { approvalOf, fresh } from "./remote";
import type { Repo } from "@/data/repo";
import type { Membership, MfgLists } from "@/data/types";
import { approverIdsFor, permFor } from "@/auth/approval";

/** the PIN of anyone allowed to approve this action (not the one who asked) */
export async function verifyApprover(repo: Repo, restaurantId: string, lists: MfgLists | null | undefined, action: Action, requesterId: string | null, selfId: string | null, pin: string): Promise<Membership | null> {
  const everyone = await repo.auth.pinRoster(restaurantId).catch(() => [] as Membership[]);
  const ids = approverIdsFor(everyone, lists ?? null, action, [requesterId]);
  let m: Membership | null = null;
  if (repo.auth.verifyApproverPin && ids.length) m = await repo.auth.verifyApproverPin(restaurantId, pin, ids).catch(() => null);
  if (!m && selfId && ids.includes(selfId)) m = await repo.auth.verifyPin(restaurantId, selfId, pin).catch(() => null);
  if (!m || m.id === requesterId || !approversFor(action).includes(m.role as never)) return null;
  const perm = permFor(action);
  if (perm && !memberCan(m, lists ?? null, perm)) return null;
  return m;
}

// one shared sound context, resumed on the first touch (a fresh page can't play before that)
let audio: AudioContext | null = null;
function ctxOf() {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  audio ??= new Ctx();
  return audio;
}
if (typeof window !== "undefined") window.addEventListener("pointerdown", () => { try { void ctxOf().resume(); } catch { /* */ } }, { passive: true });

function ring() {
  try {
    const ctx = ctxOf();
    void ctx.resume();
    [1175, 880, 1175, 880, 1568].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.15);
      g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + i * 0.15 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.15 + 0.13);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.15);
      o.stop(ctx.currentTime + i * 0.15 + 0.14);
    });
  } catch {
    /* no sound */
  }
}

/** the screen is in the background or can't play yet: the phone's own notification sound (same tag re-alerts) */
function notifyLocal(req: StaffRequest, me: string | null) {
  try {
    if (!("serviceWorker" in navigator) || Notification.permission !== "granted") return;
    if (document.visibilityState === "visible" && audio?.state === "running") return;
    const d = approvalOf(req);
    void navigator.serviceWorker.ready.then((reg) =>
      reg.showNotification(`🔔 ${d.by} طالب موافقتك`, { body: `${d.label}${d.reason ? ` · ${d.reason}` : ""}`, tag: `approval-${req.id}`, renotify: true, silent: false, requireInteraction: true, actions: [{ action: "approve", title: "✅ موافقة" }, { action: "decline", title: "❌ رفض" }], data: { url: `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/approvals?id=${req.id}`, approval: me ? { id: req.id, member: me } : null } } as NotificationOptions),
    );
  } catch {
    /* no notification */
  }
}

const hm = (iso: string) => new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** answered on this phone: a poll a second old must not ring it again */
const answered = new Set<string>();

export function ApprovalInbox() {
  const { staff, restaurant, branchId } = useSession();
  const repo = useRepo();
  const lists = listsOf(useLive("mfgSettings").data[0] ?? null);
  const can = !!staff && (staff.role === "owner" || staff.role === "admin" || staff.role === "manager");
  const liveRows = useLive("staffRequests", { where: { kind: "approval", status: "pending" } }, { enabled: can }).data;
  // أسرع موافقة (Saqr 2026-12-09 16:20): besides the live update, a light check every 2 s while the screen is on
  const db = useDb();
  const [polled, setPolled] = useState<StaffRequest[] | null>(null);
  useEffect(() => {
    if (!can) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void db.list("staffRequests", { where: { kind: "approval", status: "pending" }, limit: 20 }).then(setPolled).catch(() => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [can, db]);
  const rows = polled ? [...new Map([...liveRows, ...polled].map((r) => [r.id, r])).values()].filter((r) => r.status === "pending" && !answered.has(r.id)) : liveRows;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!can) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [can]);
  const mine = rows.filter((r) => r.kind === "approval" && r.status === "pending" && staff && approvalOf(r).to.includes(staff.id) && approversFor(approvalOf(r).action as unknown as Action).includes(staff.role as never) && fresh(r, now));
  const req = mine.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
  // a manager who receives approvals gets the push on his phone even when it is locked
  const subbed = useRef(false);
  const receives = can && memberCan(staff, lists, "approve.remote");
  useEffect(() => {
    if (!receives || !staff || !restaurant || subbed.current || !pushSupported()) return;
    const go = () => {
      if (subbed.current || Notification.permission !== "granted") return;
      subbed.current = true;
      void subscribeStaff(repo, restaurant.id, branchId, staff.id, "radio").then((ok) => void (subbed.current = ok));
    };
    go();
    const ask = () => void (Notification.permission === "default" ? Notification.requestPermission().then(go) : go());
    window.addEventListener("pointerdown", ask, { once: true });
    return () => window.removeEventListener("pointerdown", ask);
  }, [receives, staff, restaurant, branchId, repo]);
  // hand the sign-in to the service worker so the notification's «موافقة» / «رفض» buttons work (Saqr 2026-12-08 13:40)
  useEffect(() => {
    // any signed-in staff: an employee answers a purchase on his account from the notification too (Saqr 2026-12-09)
    if (!staff || !("serviceWorker" in navigator)) return;
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    const client = (repo as unknown as { client?: { auth: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> } } }).client;
    if (!url || !key || !client) return;
    const send = () => void client.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token) void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: "sb-auth", url, key, token }));
    }).catch(() => undefined);
    send();
    const t = setInterval(send, 5 * 60_000);
    return () => clearInterval(t);
  }, [staff?.id, repo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!req) return;
    const go = () => (ring(), notifyLocal(req, staff?.id ?? null));
    go();
    const t = setInterval(go, 3000);
    return () => clearInterval(t);
  }, [req?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // صفحة «الموافقات المعلقة» بتعرض الطلب نفسه: ما نفتحش شاشتين فوق بعض (Saqr 2026-12-08 13:26)
  const onPage = /\/approvals\/?$/.test(useLocation().pathname);
  return req && !onPage ? <Ask key={req.id} req={req} more={mine.length - 1} /> : null;
}

function Ask({ req, more }: { req: StaffRequest; more: number }) {
  const lists = listsOf(useLive("mfgSettings").data[0] ?? null);
  const db = useDb();
  const repo = useRepo();
  const { staff, restaurant } = useSession();
  const { toast } = useToast();
  const d = approvalOf(req);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approve = async (pin: string) => {
    if (!staff || !restaurant) return false;
    // أي مدير عنده الصلاحية يقدر يوافق برقمه السري من الموبايل ده (Saqr 2026-12-08)
    const [m, cur] = await Promise.all([verifyApprover(repo, restaurant.id, lists, d.action as unknown as Action, d.byId, staff.id, pin), db.get("staffRequests", req.id).catch(() => null)]);
    if (!m) {
      setErr("الرقم السري غلط أو صاحبه مش عنده الصلاحية");
      return false;
    }
    if (cur && cur.status !== "pending") {
      toast({ title: "الطلب اتلغى أو حد تاني رد عليه", tone: "warn" });
      return true;
    }
    answered.add(req.id);
    await db.update("staffRequests", req.id, { status: "approved", data: { ...req.data, approvedBy: { id: m.id, name: m.name, role: m.role }, decidedBy: m.name, decidedAt: new Date().toISOString() } });
    void db.audit(`approval.${String(d.action.kind ?? "action")}`, "approval", null, { action: d.action, label: d.label, remote: true, requestedBy: d.by, reason: d.reason }, m.id).catch(() => undefined);
    toast({ tone: "success", title: "تمت الموافقة" });
    return true;
  };
  const decline = async () => {
    if (!staff) return;
    setBusy(true);
    try {
      answered.add(req.id);
      await db.update("staffRequests", req.id, { status: "declined", data: { ...req.data, decidedBy: staff.name, decidedAt: new Date().toISOString() } });
      void db.audit(`approval.declined`, "approval", null, { action: d.action, label: d.label, remote: true, requestedBy: d.by, reason: d.reason }, staff.id).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={() => undefined} size="sm" title="طلب موافقة" description={more > 0 ? `وفيه ${more} طلب تاني مستني` : undefined}>
      <div className="grid gap-4">
        <div className="grid gap-1.5 rounded-2xl border border-line bg-surface-2 p-3 text-[14.5px]">
          <div className="flex items-center gap-2 text-[16px] font-bold"><ShieldCheck className="size-5 text-primary" />{d.label}</div>
          <div><span className="text-muted">طلب من: </span><b>{d.by}</b> · <span className="num text-muted">{hm(req.createdAt)}</span></div>
          <div><span className="text-muted">السبب: </span>{d.reason || <span className="text-muted">ما اتكتبش سبب</span>}</div>
          {d.escalated ? <div className="text-[12.5px] font-semibold text-warn">المديرين ما ردوش فالطلب اتبعت للمالك</div> : null}
        </div>
        <p className="text-center text-[13.5px] font-semibold">اكتب الرقم السري بتاعك للموافقة</p>
        <PinPad onComplete={approve} error={err} size="md" />
        <Button variant="secondary" block loading={busy} onClick={() => void decline()}>رفض</Button>
      </div>
    </Dialog>
  );
}
