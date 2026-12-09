/**
 * إشارة حالة الطباعة (Saqr 2026-12-09) على شاشة الكاشير وأجهزة الإدخال وشاشة المطبخ: الإنترنت، محطة الطباعة، وكل
 * طابعة في الفرع (من آخر شغل اتبعتلها). أخضر = كله تمام، أحمر = فيه مشكلة، والضغط عليها بيوضح المشكلة وفين وإيه الحل.
 * وكمان جهاز الكاشير الرئيسي بيربط المحطة اللي شغالة عليه لوحده أول ما يلاقيها (من غير خطوة الربط).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Printer, WifiOff, XCircle } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo, useSync } from "@/data/hooks";
import type { PrintJob } from "@/data/types";
import { cn } from "@/lib/cn";
import { Button, Dialog } from "@/ui";
import { StationSetup } from "./StationSetup";
import { listsOf } from "../lib";
import { useThisDevice } from "../devices/model";
import { printOf, withPrintAll } from "./setup";
import { notifyMembers } from "../hall/staffPush";
import { drawJob, helperInfo, linkStation, listStations, removeStation, stationAlive, type StationRow } from "./station";

type Level = "ok" | "warn" | "bad";
interface Row { label: string; level: Level; note: string }

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "دلوقتي" : m < 60 ? `من ${m} دقيقة` : `من ${Math.round(m / 60)} ساعة`;
};
const jobProblem = (j: PrintJob): string | null => {
  const age = Date.now() - Date.parse(j.updatedAt ?? j.createdAt);
  if (j.status === "failed") return /not reachable|timed out|refused|unreachable|No route|Errno 11[0-3]/i.test(j.error ?? "") ? "الطابعة مش متوصلة بالشبكة أو مقفولة أو الـ IP غلط" : `خطأ في الطباعة${j.error ? `: ${j.error}` : ""}`;
  if ((j.status === "queued" || j.status === "rendering") && age > 45_000) return "الشغل مستني من بدري وما اتطبعش (المحطة مش بتستلم)";
  if (j.status === "printing" && age > 90_000) return "المحطة استلمت الشغل وما ردتش";
  return null;
};

export function usePrintHealth() {
  const db = useDb();
  const sync = useSync();
  const repo = useRepo();
  const { branchId, branches } = useSession();
  const mfg = useLive("mfgSettings").data[0];
  const setup = printOf(listsOf(mfg), branchId);
  const me = useThisDevice();
  const [stations, setStations] = useState<StationRow[] | null>(null);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const linking = useRef(false);
  const on = !!setup.stationOn;
  // الجهاز المتحدد كمحطة بيتربط حتى لو المحطة لسه مقفولة، وأول ما يتربط بتتفعل لوحدها (Saqr 2026-12-09 19:41)
  const explicitHost = !!setup.stationHostId && me.id === setup.stationHostId;
  useEffect(() => {
    if (!on && !explicitHost) return;
    let off = false;
    const look = async () => {
      const since = new Date(Date.now() - 3 * 3600_000).toISOString();
      const [s, j] = await Promise.all([listStations(db).catch(() => null), db.list("printJobs", { where: { branchId }, gte: { createdAt: since } }).catch(() => null)]);
      if (off) return;
      const mineS = s ? s.filter((x) => !x.branchId || !branchId || x.branchId === branchId) : null;
      if (mineS) setStations(mineS);
      if (j) setJobs(j);
      // جهاز المحطة (أو الكاشير الرئيسي لو مفيش جهاز متحدد): المحطة شغالة عليه ومش مربوطة؟ تتربط لوحدها
      const isHost = setup.stationHostId ? me.id === setup.stationHostId : me.data?.deviceKind === "main";
      if (mineS && !mineS.some(stationAlive) && isHost && me.data && !linking.current) {
        const info = await helperInfo();
        if (info?.ok && (!info.linked || !mineS.length)) {
          linking.current = true;
          // المحطة بتتنقل: بعد ما الجديدة تتربط، القديمة في نفس الفرع بتتشال فما تطبعش تاني (ولا يحصل تكرار)
          const ok = await linkStation(db, branchId, me.data.name || "الكاشير الرئيسي", info.os ?? "windows").then(() => true, () => false);
          if (ok && !on && mfg) await db.update("mfgSettings", mfg.id, { lists: withPrintAll(listsOf(mfg), branches.map((b) => b.id), { stationOn: true }) }).catch(() => undefined);
          if (ok) {
            const now = await listStations(db).catch(() => [] as StationRow[]);
            for (const x of now) if (x.branchId === branchId && x.name !== (me.data.name || "الكاشير الرئيسي")) await removeStation(db, x.id).catch(() => undefined);
          }
          linking.current = false;
        }
      }
      // تنبيه وقوف المحطة على موبايلات اللي اتحددوا (مرة واحدة لكل وقفة، من أي شاشة مفتوحة)
      const al = setup.stationAlert;
      if (mineS && mineS.length && al?.on && al.to.length && !mineS.some(stationAlive)) {
        const last = mineS.map((x) => x.lastSeen).filter(Boolean).sort().pop() ?? null;
        const down = last ? Date.now() - Date.parse(last) : Infinity;
        const key = `westeros.stationAlert.${branchId}`;
        let sent: string | null = null;
        try { sent = localStorage.getItem(key); } catch { /* private mode */ }
        if (down >= al.minutes * 60_000 && sent !== (last ?? "never")) {
          try { localStorage.setItem(key, last ?? "never"); } catch { /* private mode */ }
          const bn = branches.find((b) => b.id === branchId)?.name.ar ?? "";
          void notifyMembers(repo, db.restaurantId, al.to, {
            title: "🖨️ محطة الطباعة واقفة", body: `محطة الطباعة${bn ? ` في فرع ${bn}` : ""} واقفة${Number.isFinite(down) ? ` من ${Math.round(down / 60_000)} دقيقة` : ""}: الفواتير وطلبيات المطبخ مش هتتطبع لحد ما ترجع. اتأكد إن جهاز المحطة مفتوح ومتصل بالإنترنت.`,
            url: `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/ops-settings`, tag: `station-down-${branchId}`,
          });
        }
      }
      // الطابعة الاحتياطية: شغل ما اتطبعش في المدة المحددة بيتحول لوحده
      if (j) for (const job of j) {
        if (job.status === "done" || (job.payload as { fallbackFrom?: string }).fallbackFrom) continue;
        const p = setup.printers.find((x) => x.id === job.printerId);
        const b = p?.backupId ? setup.printers.find((x) => x.id === p.backupId) : null;
        if (!p || !b?.ip?.trim() || Date.now() - Date.parse(job.createdAt) < (p.backupAfterSec ?? 30) * 1000) continue;
        const fresh = await db.get("printJobs", job.id).catch(() => null);
        if (!fresh || fresh.status === "done" || fresh.printerId !== p.id) continue;
        const [ip, port] = b.ip.includes(":") ? b.ip.split(":") : [b.ip, "9100"];
        const redrawn = job.kind === "kitchen" && Array.isArray((job.payload as { lines?: unknown }).lines) ? await drawJob("kitchen", job.payload, b, setup) : null;
        const data = redrawn ?? (fresh.data ?? []).map((c) => ({ ...c, ip: ip.trim(), port: Number(port) || 9100 }));
        if (!data.length) continue;
        await db.update("printJobs", job.id, { printerId: b.id, status: "queued", error: null, data, payload: { ...job.payload, fallbackFrom: p.id } }).catch(() => undefined);
      }
    };
    void look();
    const t = setInterval(() => void look(), 10_000);
    return () => ((off = true), clearInterval(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, branchId, on, explicitHost, me.id, me.data?.deviceKind, me.data?.name, setup.stationHostId, JSON.stringify(setup.stationAlert), JSON.stringify(setup.printers)]);

  return useMemo(() => {
    const rows: Row[] = [];
    rows.push(sync.online ? { label: "الإنترنت", level: "ok", note: "متصل" } : { label: "الإنترنت", level: "bad", note: "الجهاز ده مش متصل بالإنترنت: الطلبات بتتحفظ عليه وبتتبعت أول ما النت يرجع، والطباعة مش هتوصل للمحطة لحد ما يرجع." });
    if (!on) {
      rows.push({ label: "محطة الطباعة", level: "warn", note: "مقفولة: كل جهاز بيطبع من المتصفح على الطابعة المتعرفة عليه، وطلبيات المطبخ مش بتتطبع لوحدها. شغّل برنامج المحطة على الجهاز المتحدد كمحطة وهي تتفعل لوحدها، أو فعّلها من إعدادات الجهاز ده في اعدادات التشغيل > الأجهزة." });
    } else if (stations) {
      const alive = stations.find(stationAlive);
      const last = stations.map((s) => s.lastSeen).filter(Boolean).sort().pop();
      rows.push(alive ? { label: "محطة الطباعة", level: "ok", note: `شغالة على «${alive.name}»` }
        : { label: "محطة الطباعة", level: "bad", note: stations.length ? `مش شغالة${last ? ` (آخر مرة ${ago(last)})` : ""}: اتأكد إن جهاز المحطة («${stations[0].name}») مفتوح ومتصل بالإنترنت. لو اتقفل، شغّله تاني والمحطة بتشتغل لوحدها معاه.` : "مفيش محطة متربطة بالفرع: نزّل برنامج المحطة على الجهاز المتحدد كمحطة (من إعدادات الجهاز في اعدادات التشغيل > الأجهزة)." });
    }
    if (on) {
      for (const p of setup.printers) {
        const mine = jobs.filter((j) => j.printerId === p.id).sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt));
        const where = `${p.name}${p.ip ? ` (${p.ip})` : ""}`;
        if (!p.ip?.trim()) { rows.push({ label: where, level: "bad", note: "مالهاش IP: اكتبه في اعدادات التشغيل." }); continue; }
        const bad = mine.find((j) => jobProblem(j));
        const lastOk = mine.find((j) => j.status === "done");
        if (bad && (!lastOk || (bad.updatedAt ?? bad.createdAt) > (lastOk.updatedAt ?? lastOk.createdAt))) rows.push({ label: where, level: "bad", note: jobProblem(bad)! });
        else if (lastOk) rows.push({ label: where, level: "ok", note: `آخر طباعة تمام ${ago(lastOk.updatedAt ?? lastOk.createdAt)}` });
        else rows.push({ label: where, level: "warn", note: "ما اتبعتلهاش حاجة لسه النهارده: جرّبها من اعدادات التشغيل (تجربة طباعة)." });
      }
    }
    const level: Level = rows.some((r) => r.level === "bad") ? "bad" : rows.some((r) => r.level === "warn") ? "warn" : "ok";
    return { rows, level, on };
  }, [sync.online, on, stations, jobs, setup.printers]);
}

/** النقطة نفسها في هيدر الشاشة؛ الضغط يفتح التفاصيل */
export function PrintStatusChip({ className }: { className?: string }) {
  const h = usePrintHealth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [open]);
  const tone = h.level === "bad" ? "border-danger/50 bg-danger-soft text-danger" : h.level === "warn" ? "border-warn/50 bg-warn-soft text-warn" : "border-line bg-surface text-ok";
  const offline = h.rows[0]?.level === "bad";
  return (
    <div ref={ref} className={cn("relative", className)} data-print-status={h.level}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label="حالة الطباعة" aria-expanded={open}
        className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[12.5px] font-semibold", tone, h.level === "bad" && "animate-pulse")}>
        {offline ? <WifiOff className="size-4" /> : <Printer className="size-4" />}
        <span className={cn("size-2 rounded-full", h.level === "bad" ? "bg-danger" : h.level === "warn" ? "bg-warn" : "bg-ok")} />
        <span className="hidden sm:inline">{h.level === "bad" ? "مشكلة طباعة" : !h.on ? "المحطة مقفولة" : h.level === "warn" ? "الطباعة" : "الطباعة تمام"}</span>
      </button>
      {open ? (
        <div dir="rtl" className="absolute top-full z-50 mt-2 grid w-80 max-w-[85vw] gap-2 rounded-2xl border border-line bg-surface p-3 text-[13px] text-ink shadow-sf-lg [inset-inline-end:0]">
          <b className="text-[14px]">حالة الشبكة والطباعة</b>
          {h.rows.map((r) => (
            <div key={r.label} className="flex items-start gap-2">
              {r.level === "ok" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className={cn("mt-0.5 size-4 shrink-0", r.level === "bad" ? "text-danger" : "text-warn")} />}
              <div className="min-w-0"><div className="font-semibold">{r.label}</div><div className="text-muted">{r.note}</div></div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** رسالة تثبيت المحطة (Saqr 2026-12-09): بتظهر على الجهاز اللي متحدد عليه محطة الطباعة بس، لحد ما المحطة تشتغل عليه */
export function StationInstallPrompt() {
  const { branchId } = useSession();
  const mfg = useLive("mfgSettings").data[0];
  const setup = printOf(listsOf(mfg), branchId);
  const me = useThisDevice();
  const isHost = !!setup.stationHostId && me.id === setup.stationHostId && me.active;
  const [missing, setMissing] = useState(false);
  const [later, setLater] = useState(() => { try { return sessionStorage.getItem("westeros.stationLater") === "1"; } catch { return false; } });
  useEffect(() => {
    if (!isHost) return setMissing(false);
    let off = false;
    const look = () => void helperInfo().then((i) => !off && setMissing(!i?.ok));
    look();
    const t = setInterval(look, 20_000);
    return () => ((off = true), clearInterval(t));
  }, [isHost]);
  if (!isHost || !missing || later) return null;
  const ios = typeof navigator !== "undefined" && /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent) && "ontouchend" in document;
  const close = () => { setLater(true); try { sessionStorage.setItem("westeros.stationLater", "1"); } catch { /* private mode */ } };
  return (
    <Dialog open onClose={close} size="lg" title="ثبّت محطة الطباعة على الجهاز ده"
      footer={<div className="flex justify-end"><Button variant="ghost" onClick={close}>بعدين</Button></div>}>
      {ios ? (
        <p className="text-[14px] leading-relaxed">الجهاز ده آيفون أو آيباد، وده ما ينفعش يبقى محطة طباعة. من اعدادات التشغيل اختار جهاز ويندوز أو أندرويد في الفرع يكون عليه المحطة.</p>
      ) : (
        <div className="grid gap-3 text-[14px] leading-relaxed">
          <p>الجهاز ده هو جهاز محطة الطباعة في الفرع: هو اللي بيطبع فواتير وطلبيات كل الأجهزة على الطابعات بالـ IP. التثبيت مرة واحدة بس، وبعد كده المحطة بتشتغل لوحدها مخفية مع كل تشغيل للجهاز وبتتربط بالفرع لوحدها.</p>
          <StationSetup showOpen={false} autoLink />
          {!setup.stationOn ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">المحطة لسه مقفولة، وهتتفعل لوحدها أول ما البرنامج يتربط على الجهاز ده.</p> : null}
        </div>
      )}
    </Dialog>
  );
}
