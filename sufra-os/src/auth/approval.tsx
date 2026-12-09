/**
 * Manager-PIN approvals for sensitive actions.
 *
 *   const approve = useApproval();
 *   const approver = await approve({ kind: "discount", pct: 15 }, L("خصم ١٥٪", "15% discount"));
 *   if (!approver) return;            // cancelled / denied
 *   // approver.id → store as discountApprovedBy; an audit_log row is already written
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BellRing, Hourglass, ShieldCheck } from "lucide-react";
import { useRepo, useScope, makeDb, useLive } from "@/data/hooks";
import type { Membership } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { Button, Dialog, Input, PinPad, useToast } from "@/ui";
import { listsOf } from "@/modules/cc/lib";
import { memberCan, type SupplyPerm } from "@/modules/cc/perms";
import { notifyMembers } from "@/modules/cc/hall/staffPush";
import { approvalOf, firstRing, ownersOf, ringOf, type ApprovalData } from "@/modules/cc/approvals/remote";
import { authorize, approversFor, type Action, type Policy } from "./permissions";
import { useSession } from "./session";

/** the users-list permission that lets a user do the action alone (and approve it for others) */
export const permFor = (a: Action): SupplyPerm | null =>
  a.kind === "void" ? (a.afterSend ? "pos.void" : null) : a.kind === "refund" ? "pos.closedRefund" : a.kind === "discount" || a.kind === "comp" ? "pos.discount" : a.kind === "safe.move" ? "pos.safeMove" : a.kind === "safe.receive" ? "pos.safeReceive" : a.kind === "customer.credit" ? "pos.customerCredit" : null;

/** who may approve the action with their PIN: allowed level + the users-list permission, owner first (Saqr 2026-12-08) */
export const approverIdsFor = (everyone: Membership[], lists: Parameters<typeof memberCan>[1], action: Action, except: (string | null | undefined)[]) => {
  const perm = permFor(action);
  return everyone.filter((x) => !except.includes(x.id) && x.active !== false && approversFor(action).includes(x.role) && (!perm || memberCan(x, lists, perm))).sort((a, b) => (a.role === "owner" ? -1 : b.role === "owner" ? 1 : 0)).map((x) => x.id);
};

type Request = { action: Action; label: string; why?: string; resolve: (m: Membership | null) => void };
const Ctx = createContext<((a: Action, label: string, policy?: Policy, why?: string) => Promise<Membership | null>) | null>(null);

export function ApprovalProvider({ children }: { children: ReactNode }) {
  const repo = useRepo();
  const scope = useScope();
  const session = useSession();
  const { t, lang } = useT();
  const { toast } = useToast();
  const [req, setReq] = useState<Request | null>(null);
  const [, setRoster] = useState<Membership[]>([]);
  const [picked, setPicked] = useState<Membership | null>(null);
  const reqRef = useRef<Request | null>(null);
  // موافقة المدير من موبايله (Saqr 2026-12-04)
  const lists = listsOf(useLive("mfgSettings", undefined, { enabled: !!session.staff }).data[0] ?? null);
  const [everyone, setEveryone] = useState<Membership[]>([]);
  const [remoteId, setRemoteId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [remoteMsg, setRemoteMsg] = useState<string | null>(null);
  const remote = useLive("staffRequests", { where: { id: remoteId ?? "-" } }, { enabled: !!remoteId }).data.find((r) => r.id === remoteId) ?? null;
  const db = () => makeDb(repo, scope.restaurantId!, scope.branchId, scope.actorId);
  const appUrl = () => `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/`;

  const request = useCallback(
    async (action: Action, label: string, policy?: Policy, why?: string) => {
      const staff = session.staff;
      if (!staff || !scope.restaurantId) return null;
      // صلاحيات الدور من قائمة المستخدمين (Saqr 2026-12-08): a cashier without «إلغاء» / «الخصم» asks a manager, whatever the built-in level
      const perm = permFor(action);
      const d = authorize(staff.role, action, policy);
      const denied = !d.ok && d.needs === "denied";
      if (perm && staff.role !== "owner" && !denied) {
        if (memberCan(staff, lists, perm)) return staff;
      } else if (d.ok) return staff;
      if (denied) {
        toast({ title: t("approval.denied"), tone: "error" });
        return null;
      }
      const all = await repo.auth.pinRoster(scope.restaurantId).catch(() => [] as Membership[]); // the PIN pad shows even if the names fail to load
      const allowed = approversFor(action);
      const list = all.filter((m) => allowed.includes(m.role) && m.id !== staff.id);
      setRoster(list);
      setEveryone(all);
      setRemoteId(null);
      setRemoteMsg(null);
      setReason("");
      setPicked(list.length === 1 ? list[0] : null);
      return new Promise<Membership | null>((resolve) => {
        const r = { action, label, why: why?.trim() || undefined, resolve };
        reqRef.current = r;
        setReq(r);
      });
    },
    [repo, scope.restaurantId, session.staff, toast, t, lists],
  );

  const finish = (m: Membership | null) => {
    if (!m && remote && remote.status === "pending" && scope.restaurantId) void db().update("staffRequests", remote.id, { status: "cancelled" }).catch(() => undefined);
    setRemoteId(null);
    reqRef.current?.resolve(m);
    reqRef.current = null;
    setReq(null);
    setPicked(null);
  };

  const check = async (pin: string) => {
    if (!scope.restaurantId || !req) return false;
    // the PIN says who approves (Saqr 2026-12-04): no need to pick the name first; a picked name is only a fallback
    // for an old short PIN two people share
    // only the people allowed to approve this action are checked (a PIN another employee shares can't block it) (Saqr 2026-12-08)
    const perm = permFor(req.action);
    const ids = approverIdsFor(everyone, lists, req.action, [session.staff?.id]);
    const locked = (e: { code?: string }) => {
      if (e?.code === "pin_locked") toast({ title: lang === "ar" ? "محاولات كتير غلط، استنى 30 ثانية" : "Too many wrong tries, wait 30 seconds", tone: "warn" });
      return null;
    };
    let m = repo.auth.verifyApproverPin && ids.length
      ? await repo.auth.verifyApproverPin(scope.restaurantId, pin, ids).catch((e: { code?: string; message?: string }) => (/verify_approver_pin|function/i.test(e?.message ?? "") ? repo.auth.verifyAnyPin(scope.restaurantId!, pin).catch(locked) : locked(e)))
      : await repo.auth.verifyAnyPin(scope.restaurantId, pin).catch(locked);
    if (!m && picked) m = await repo.auth.verifyPin(scope.restaurantId, picked.id, pin);
    // not one of the approvers: say why instead of «الرقم غلط» (Saqr 2026-12-08 13:22)
    if (!m && ids.length && repo.auth.verifyApproverPin) {
      const any = await repo.auth.verifyAnyPin(scope.restaurantId, pin).catch((e: { code?: string; message?: string }) => {
        if (e?.code === "pin_shared" || /pin_shared/.test(e?.message ?? "")) toast({ title: lang === "ar" ? "الرقم السري ده متسجل لأكتر من مستخدم" : "This PIN belongs to more than one user", description: lang === "ar" ? "غيّر الرقم السري من المستخدمين وجرب تاني." : "Change it in Users and try again.", tone: "warn" });
        return null;
      });
      if (any && any.id !== session.staff?.id) toast({ title: lang === "ar" ? `${any.name}: مش عنده صلاحية الموافقة على ده` : `${any.name} can't approve this`, tone: "warn" });
      return false;
    }
    if (!m || m.id === session.staff?.id || !approversFor(req.action).includes(m.role)) return false;
    // the approver must hold that permission too (a cashier can't approve another cashier)
    if (perm && !memberCan(m, lists, perm)) {
      toast({ title: lang === "ar" ? `${m.name}: مش عنده صلاحية الموافقة على ده` : `${m.name} can't approve this`, tone: "warn" });
      return false;
    }
    const db = makeDb(repo, scope.restaurantId, scope.branchId, scope.actorId);
    // the approval never waits on the log: a failed log write must not refuse a correct PIN (Saqr 2026-12-03)
    void db.audit(`approval.${req.action.kind}`, "approval", null, { action: req.action, label: req.label }, m.id).catch((e) => console.error("approval audit", e));
    setTimeout(() => finish(m), 350);
    return true;
  };

  // the phones that ring: only people who may approve this action (Saqr 2026-12-08)
  const targets = req && session.staff ? firstRing(everyone.filter((m) => { const p = permFor(req.action); return !p || memberCan(m, lists, p); }), lists, approversFor(req.action), session.staff.id) : [];
  const askRemote = async () => {
    const staff = session.staff;
    if (!req || !staff || !scope.restaurantId || !targets.length) return;
    const ring = ringOf(lists, staff);
    // السبب من الشاشة اللي قبلها، واللي الكاشير بيكتبه شرح إضافي (Saqr 2026-12-08 13:23)
    const data: ApprovalData = { label: req.label, reason: [req.why, reason.trim()].filter(Boolean).join(" · "), by: staff.name, byId: staff.id, to: targets, escalated: false, action: req.action as unknown as Record<string, unknown>, ringSec: ring.ringSec, onTimeout: ring.onTimeout, ringFrom: new Date().toISOString() };
    try {
      const row = await db().insert("staffRequests", { kind: "approval", memberId: staff.id, checkId: null, branchId: scope.branchId, status: "pending", amount: 0, data: data as unknown as Record<string, unknown>, createdBy: staff.id });
      setRemoteMsg(null);
      setRemoteId(row.id);
      void notifyMembers(repo, scope.restaurantId, targets, { title: `🔔 ${staff.name} طالب موافقتك`, body: `${req.label}${data.reason ? ` · ${data.reason}` : ""}`, url: `${appUrl()}approvals?id=${row.id}`, tag: `approval-${row.id}`, approvalId: row.id });
    } catch (e) {
      toast({ title: lang === "ar" ? "تعذر إرسال الطلب" : "Could not send", description: e instanceof Error ? e.message : String(e), tone: "error" });
    }
  };
  // the manager answered on his phone (live, and polled every 3 s in case the live update is late: Saqr 2026-12-08 13:21)
  const settle = (row: { status: string; data: Record<string, unknown> } | null) => {
    if (!row || !reqRef.current) return false;
    const d = approvalOf(row);
    if (row.status === "approved" && d.approvedBy) {
      const m = everyone.find((x) => x.id === d.approvedBy!.id) ?? ({ id: d.approvedBy.id, name: d.approvedBy.name, role: d.approvedBy.role } as Membership);
      finish(m);
      return true;
    }
    if (row.status === "declined") {
      setRemoteMsg(lang === "ar" ? `${d.decidedBy ?? "المدير"} رفض الطلب` : "The manager declined");
      setRemoteId(null);
      return true;
    }
    return false;
  };
  useEffect(() => {
    if (!remote || !req) return;
    settle(remote);
  }, [remote?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!remoteId || !scope.restaurantId) return;
    const t = setInterval(() => void db().get("staffRequests", remoteId).then((row) => settle(row)).catch(() => undefined), 1000);
    return () => clearInterval(t);
  }, [remoteId]); // eslint-disable-line react-hooks/exhaustive-deps
  // الإشعار بيرن كل 3 ثواني على موبايل المدير لحد ما يرد (Saqr 2026-12-08 11:39): the same tag re-alerts (renotify)
  useEffect(() => {
    if (!remote || remote.status !== "pending" || !scope.restaurantId) return;
    const d = approvalOf(remote);
    const until = Date.parse(d.ringFrom) + d.ringSec * 1000;
    let n = 0;
    const t = setInterval(() => {
      if (Date.now() > until || ++n > 60) return clearInterval(t);
      void notifyMembers(repo, scope.restaurantId!, d.to, { title: `🔔 ${d.by} طالب موافقتك${d.escalated ? " (المديرين ما ردوش)" : ""}`, body: `${d.label}${d.reason ? ` · ${d.reason}` : ""}`, url: `${appUrl()}approvals?id=${remote.id}`, tag: `approval-${remote.id}`, approvalId: remote.id });
    }, 3000);
    return () => clearInterval(t);
  }, [remote?.id, remote?.status, (remote?.data as { ringFrom?: string } | undefined)?.ringFrom]); // eslint-disable-line react-hooks/exhaustive-deps
  // nobody answered within the role's ring time: on to the owner, or cancelled
  useEffect(() => {
    if (!remote || remote.status !== "pending" || !scope.restaurantId) return;
    const d = approvalOf(remote);
    // 20 s grace after the ring: an answer typed at the last second still counts (Saqr 2026-12-08 13:21)
    const left = Date.parse(d.ringFrom) + d.ringSec * 1000 + 20_000 - Date.now();
    const t = setTimeout(async () => {
      // the answer may have arrived just now: never cancel an approved request
      const cur = await db().get("staffRequests", remote.id).catch(() => null);
      if (settle(cur) || (cur && cur.status !== "pending")) return;
      const owners = ownersOf(everyone, session.staff?.id ?? "").filter((id) => !d.to.includes(id));
      if (d.onTimeout === "owner" && !d.escalated && owners.length) {
        void db().update("staffRequests", remote.id, { data: { ...remote.data, to: owners, escalated: true, ringFrom: new Date().toISOString() } });
        void notifyMembers(repo, scope.restaurantId!, owners, { title: `🔔 ${d.by} طالب موافقة (المديرين ما ردوش)`, body: `${d.label}${d.reason ? ` · ${d.reason}` : ""}`, url: `${appUrl()}approvals?id=${remote.id}`, tag: `approval-${remote.id}`, approvalId: remote.id });
        setRemoteMsg(lang === "ar" ? "المديرين ما ردوش، الطلب اتبعت للمالك" : "No answer, sent to the owner");
      } else {
        // جهاز الكاشير ما بيرفضش لوحده (Saqr 2026-12-08 13:40): بيقول إن الطلب لسه ما اتوافقش عليه، ولو حد وافق بعدها بيتنفذ
        setRemoteMsg(lang === "ar" ? "طلبك غير موافق عليه لحد دلوقتي (محدش رد). لو حد وافق هيتنفذ على طول." : "Not approved yet (no answer). It goes through as soon as someone approves.");
      }
    }, Math.max(0, left));
    return () => clearTimeout(t);
  }, [remote?.id, remote?.status, (remote?.data as { ringFrom?: string } | undefined)?.ringFrom]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Ctx.Provider value={request}>
      {children}
      <Dialog open={!!req} onClose={() => finish(null)} size="sm" title={t("approval.title")} description={req ? t("approval.body", { action: req.label }) : undefined}>
        <div className="grid gap-5 pt-2">
          {/* الـ PIN بس، من غير اختيار اسم المدير (Saqr 2026-12-07): the PIN says who approves */}
          <div className="grid gap-3">
            <p className="flex items-center justify-center gap-2 text-[14px] font-semibold">
              <ShieldCheck className="size-4 text-primary" aria-hidden />
              {picked ? picked.name : lang === "ar" ? "المدير يكتب الرقم السري بتاعه" : "A manager types their PIN"}
            </p>
            <PinPad key={picked?.id ?? "any"} onComplete={check} size="md" />
          </div>
          {targets.length ? (
            <div className="grid gap-2 border-t border-line pt-4">
              {remote && remote.status === "pending" ? (
                <>
                  <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[13.5px] font-semibold text-warn">
                    <Hourglass className="size-4 shrink-0 animate-pulse" />
                    {lang === "ar" ? `مستني ${approvalOf(remote).escalated ? "المالك" : "المدير"} يوافق من موبايله…` : "Waiting for the manager's phone…"}
                  </p>
                  <Button variant="ghost" size="sm" onClick={() => { void db().update("staffRequests", remote.id, { status: "cancelled" }); setRemoteId(null); }}>{lang === "ar" ? "إلغاء الطلب" : "Cancel the request"}</Button>
                </>
              ) : (
                <>
                  {req?.why ? <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]"><span className="text-muted">{lang === "ar" ? "السبب: " : "Reason: "}</span>{req.why}</p> : null}
                  <Input label={req?.why ? (lang === "ar" ? "شرح إضافي (اختياري)" : "More detail (optional)") : lang === "ar" ? "السبب (بيظهر للمدير)" : "Reason (the manager sees it)"} value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button variant="secondary" icon={<BellRing />} onClick={() => void askRemote()}>{lang === "ar" ? "اطلب من المدير على موبايله" : "Ask the manager on their phone"}</Button>
                </>
              )}
              {remoteMsg ? <p className="text-center text-[13px] font-semibold text-muted">{remoteMsg}</p> : null}
            </div>
          ) : null}
        </div>
      </Dialog>
    </Ctx.Provider>
  );
}

export function useApproval() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApproval outside ApprovalProvider");
  return c;
}
