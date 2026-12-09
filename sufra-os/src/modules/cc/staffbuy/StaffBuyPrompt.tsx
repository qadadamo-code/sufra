/**
 * جهاز الموظف (Saqr 2026-12-04): فاتورة على حسابه مستنية موافقته. بتظهر على أي صفحة في البرنامج مع صوت كل 3 ثواني
 * (وإشعار على الموبايل لو مقفول)، فيها الأصناف والمبلغ والخصم والوجبة، ويوافق بالرقم السري بتاعه أو يرفض.
 */
import { useEffect, useRef, useState } from "react";
import { ShoppingBag } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";

const egp = (u: Units) => formatMoney(u, { lang: "ar" });
import { Button, Dialog, PinPad, useToast } from "@/ui";
import { pushSupported, subscribeStaff } from "../hall/staffPush";
import { requestOf } from "./model";
import { answerRequest } from "./ops";

function ring() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [988, 1319, 988].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.17);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* no sound */
  }
}

/** answered here: a poll a second old must not show it again */
const answered = new Set<string>();

export function StaffBuyPrompt() {
  const { staff, restaurant, branchId } = useSession();
  const me = staff?.id ?? "-";
  const livePending = useLive("staffRequests", { where: { kind: "request", memberId: me, status: "pending" } }, { enabled: !!staff }).data;
  // أسرع (Saqr 2026-12-09 16:20): a light check every 2 s while the screen is on, besides the live update
  const pdb = useDb();
  const [polled, setPolled] = useState<StaffRequest[] | null>(null);
  useEffect(() => {
    if (!staff) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void pdb.list("staffRequests", { where: { kind: "request", memberId: me, status: "pending" }, limit: 5 }).then(setPolled).catch(() => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [staff?.id, pdb]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = [...new Map([...livePending, ...(polled ?? [])].map((r) => [r.id, r])).values()].filter((r) => r.memberId === me && r.status === "pending" && !answered.has(r.id));
  const profile = useLive("staffRequests", { where: { kind: "profile", memberId: me } }, { enabled: !!staff }).data.find((r) => r.memberId === me && r.status === "active");
  const repo = useRepo();
  // the phone of an employee who can buy on his account gets the push even when locked
  const subbed = useRef(false);
  useEffect(() => {
    if (!profile || !staff || !restaurant || subbed.current || !pushSupported()) return;
    const go = () => {
      if (subbed.current || Notification.permission !== "granted") return;
      subbed.current = true;
      void subscribeStaff(repo, restaurant.id, branchId, staff.id, "radio").then((ok) => void (subbed.current = ok));
    };
    go();
    const ask = () => void (Notification.permission === "default" ? Notification.requestPermission().then(go) : go());
    window.addEventListener("pointerdown", ask, { once: true });
    return () => window.removeEventListener("pointerdown", ask);
  }, [profile, staff, restaurant, branchId, repo]);
  const req = pending.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  useEffect(() => {
    if (!req) return;
    ring();
    const t = setInterval(ring, 3000);
    return () => clearInterval(t);
  }, [req?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return req ? <Ask key={req.id} req={req} /> : null;
}

function Ask({ req }: { req: StaffRequest }) {
  const db = useDb();
  const repo = useRepo();
  const { staff, restaurant } = useSession();
  const { toast } = useToast();
  const d = requestOf(req);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approve = async (pin: string) => {
    if (!staff || !restaurant) return false;
    const m = await repo.auth.verifyPin(restaurant.id, staff.id, pin).catch(() => null);
    if (!m) {
      setErr("الرقم السري غلط");
      return false;
    }
    answered.add(req.id);
    await answerRequest(db, req, true);
    toast({ tone: "success", title: "تمت الموافقة", description: `${egp(req.amount)} على حسابك` });
    return true;
  };
  const decline = async () => {
    setBusy(true);
    try {
      answered.add(req.id);
      await answerRequest(db, req, false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={() => undefined} size="md" title="طلب شراء على حسابك" description={`الكاشير ${d.cashier || ""} بيطلب موافقتك`}>
      <div className="grid gap-4">
        <div className="rounded-2xl border border-line bg-surface-2 p-3">
          <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-muted"><ShoppingBag className="size-4" /> الأصناف</div>
          <ul className="grid gap-1 text-[14px]">
            {d.lines.map((l, i) => <li key={i} className="flex justify-between gap-2"><span>{l.name}</span><span className="num text-muted">× {l.qty}</span></li>)}
          </ul>
        </div>
        <dl className="grid gap-1 text-[14px]">
          <div className="flex justify-between"><dt className="text-muted">قبل الخصم</dt><dd className="num">{egp(d.gross)}</dd></div>
          {d.meal ? <div className="flex justify-between"><dt className="text-muted">وجبة الوردية (مجاناً)</dt><dd className="num">− {egp(d.meal)}</dd></div> : null}
          {d.discount ? <div className="flex justify-between"><dt className="text-muted">خصم الموظف {d.pct}%</dt><dd className="num">− {egp(d.discount)}</dd></div> : null}
          <div className="flex justify-between border-t border-line pt-1 text-[17px] font-bold"><dt>على حسابك</dt><dd className="num">{egp(req.amount)}</dd></div>
        </dl>
        <p className="text-center text-[13.5px] font-semibold">اكتب الرقم السري بتاعك للموافقة (المبلغ بيتخصم من مرتبك)</p>
        <PinPad onComplete={approve} error={err} size="md" />
        <Button variant="secondary" block loading={busy} onClick={() => void decline()}>رفض</Button>
      </div>
    </Dialog>
  );
}
