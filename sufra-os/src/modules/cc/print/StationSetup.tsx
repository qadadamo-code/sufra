/**
 * تشغيل محطة الطباعة على ويندوز أو أندرويد (Saqr 2026-11-25). Android runs the same small helper inside the free
 * Termux app (public/westeros-station.sh). iPhone cannot be a station; it prints through one.
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Copy, Download, ExternalLink, Link2, Monitor, Smartphone, Trash2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb } from "@/data/hooks";
import { Badge, Button, useToast } from "@/ui";
import { helperInfo, linkStation, listStations, removeStation, stationAlive, STATION_FILE, type HelperInfo, type StationRow } from "./station";

export const ANDROID_FILE = "westeros-station.sh";
export const APK_FILE = "westeros-station.apk";
const TERMUX = "https://f-droid.org/packages/com.termux/";
const TERMUX_BOOT = "https://f-droid.org/packages/com.termux.boot/";

export function StationSetup({ showOpen = true, autoLink = false }: { showOpen?: boolean; /** جهاز المحطة بيربط نفسه لوحده (Saqr 2026-12-09) */ autoLink?: boolean }) {
  const isAndroid = typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
  const { toast } = useToast();
  const [os, setOs] = useState<"windows" | "android">(isAndroid ? "android" : "windows");
  const base = import.meta.env.BASE_URL;
  const cmd = `curl -fsSL ${typeof location !== "undefined" ? location.origin : ""}${base}${ANDROID_FILE} | sh`;
  const copy = () => void navigator.clipboard?.writeText(cmd).then(() => toast({ title: "اتنسخ الأمر", tone: "success", duration: 1500 }), () => toast({ title: "انسخه يدوي", tone: "error" }));
  const tab = (k: "windows" | "android", label: string, icon: React.ReactNode) => (
    <button type="button" onClick={() => setOs(k)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold ${os === k ? "bg-ink text-bg" : "hover:bg-surface"}`}>{icon}{label}</button>
  );
  const open = showOpen ? <a href={`${base}print-station`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 font-semibold hover:bg-surface"><ExternalLink className="size-4" />فتح شاشة المحطة</a> : null;
  return (
    <div className="grid gap-2 text-[13.5px]" data-station-setup>
      <div className="flex w-fit gap-1 rounded-xl border border-line p-1">
        {tab("windows", "كمبيوتر ويندوز", <Monitor className="size-4" />)}
        {tab("android", "تابلت أو موبايل أندرويد", <Smartphone className="size-4" />)}
      </div>
      {os === "windows" ? (
        <>
          <ol className="list-decimal space-y-1 ps-5">
            <li>نزّل برنامج المحطة وافتحه مرة واحدة (بيشتغل لوحده بعد كده كل ما الكمبيوتر يفتح).</li>
            <li>{autoLink ? "خلاص: الصفحة دي هتربط المحطة بالفرع لوحدها خلال ثواني، والرسالة دي هتختفي." : "افتح شاشة المحطة في كروم على نفس الكمبيوتر واضغط «ربط الجهاز ده كمحطة». بعدها البرنامج بيطبع لوحده في الخلفية من غير أي شاشة."}</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <a href={`${base}${STATION_FILE}`} download className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 font-semibold text-bg"><Download className="size-4" />تنزيل برنامج المحطة</a>
            {open}
          </div>
        </>
      ) : (
        <>
          {/* برنامج أندرويد بدل Termux (Saqr 2026-12-09 19:32) */}
          <ol className="list-decimal space-y-1 ps-5">
            <li>نزّل برنامج المحطة على التابلت، وافتح الملف واضغط «تثبيت» (لو طلب السماح بالتثبيت من كروم وافق).</li>
            <li>افتح «محطة وستروس» مرة واحدة، ووافق على الإشعارات، واضغط زرار البطارية عشان ما يتقفلش.</li>
            <li>{autoLink ? "ارجع للصفحة دي، والمحطة هتتربط بالفرع لوحدها خلال ثواني. سيب الجهاز على الشاحن." : "افتح الكاشير على نفس التابلت (لازم يكون هو الجهاز المتحدد عليه محطة الطباعة) وهيتربط لوحده، أو اضغط «ربط الجهاز ده كمحطة»."}</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <a href={`${base}${APK_FILE}`} download className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 font-semibold text-bg"><Download className="size-4" />تنزيل برنامج المحطة لأندرويد</a>
            {open}
          </div>
          <p className="text-[12.5px] text-muted">البرنامج بيشتغل لوحده في الخلفية ومع تشغيل الجهاز. في أجهزة هونر وهواوي: من الإعدادات &gt; البطارية &gt; تشغيل التطبيقات، خلي «محطة وستروس» يدوي وفعّل كل الاختيارات.</p>
          <details className="text-[12.5px] text-muted">
            <summary className="cursor-pointer">طريقة تانية بتطبيق Termux</summary>
            <p className="mt-1">نزّل <a href={TERMUX} target="_blank" rel="noreferrer" className="underline">Termux من F-Droid</a> (مش من متجر تاني)، والصق الأمر ده واضغط Enter:</p>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
              <code dir="ltr" className="flex-1 break-all text-[12px]">{cmd}</code>
              <button type="button" onClick={copy} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-bg"><Copy className="size-3.5" />نسخ</button>
            </div>
            <p className="mt-1">ولتشغيله مع الجهاز نزّل <a href={TERMUX_BOOT} target="_blank" rel="noreferrer" className="underline">Termux:Boot</a>.</p>
          </details>
        </>
      )}
      <p className="text-[12.5px] text-muted">المحطة والطابعات لازم يكونوا على نفس شبكة المطعم. باقي الأجهزة (أندرويد، آيفون، ويندوز) تطبع من خلال المحطة من أي مكان عن طريق الإنترنت. الآيفون مينفعش يبقى محطة.</p>
    </div>
  );
}

/**
 * ربط المحطة: on the station device itself, links its program to the branch. After that the program prints by itself in
 * the background and this screen can be closed. Also lists the branch's stations and whether each is printing now.
 */
export function StationLink() {
  const db = useDb();
  const { branchId, branches } = useSession();
  const { toast } = useToast();
  const [info, setInfo] = useState<HelperInfo | null | undefined>(undefined);
  const [rows, setRows] = useState<StationRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void helperInfo().then(setInfo);
    void listStations(db).then(setRows);
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 8_000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const branchName = branches.find((b) => b.id === branchId)?.name.ar ?? "";
  const link = async () => {
    setBusy(true);
    try {
      const os = info?.os ?? (/android/i.test(navigator.userAgent) ? "android" : "windows");
      await linkStation(db, branchId, `${os === "android" ? "أندرويد" : "ويندوز"}${branchName ? ` - ${branchName}` : ""}`, os);
      toast({ title: "اتربطت المحطة، وشغالة في الخلفية", tone: "success" });
      refresh();
    } catch (e) {
      toast({ title: "الربط ما نجحش", description: (e as Error).message, tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const mine = (rows ?? []).filter((r) => r.branchId === branchId);
  // The program keeps its old link after the station is deleted from the system: treat it as not linked.
  const linked = !!info?.linked && (rows === null || mine.length > 0);
  return (
    <div className="grid gap-2 text-[13.5px]" data-station-link>
      <div className="flex flex-wrap items-center gap-2">
        {info === undefined ? <Badge>بيدور على برنامج المحطة على الجهاز ده…</Badge>
          : !info ? <Badge>برنامج المحطة مش على الجهاز ده</Badge>
          : linked ? <Badge tone="ok" icon={<CheckCircle2 className="size-3.5" />}>الجهاز ده محطة مربوطة وشغالة في الخلفية</Badge>
          : info.linked ? <Badge tone="warn">المحطة اتحذفت من النظام: اربط الجهاز ده من جديد</Badge>
          : <Badge tone="warn">برنامج المحطة شغال على الجهاز ده ومستني الربط</Badge>}
        {info && (info.v ?? 1) < 2 ? <Badge tone="warn">نسخة قديمة من البرنامج: نزّل الجديدة وشغلها</Badge> : null}
      </div>
      {info && !linked && (info.v ?? 1) >= 2 ? (
        <Button className="w-fit" icon={<Link2 />} loading={busy} onClick={() => void link()}>ربط الجهاز ده كمحطة {branchName ? `لفرع ${branchName}` : "للفرع"}</Button>
      ) : null}
      {linked ? <p className="text-muted">تقدر تقفل الشاشة دي. البرنامج بيطبع لوحده في الخلفية، وبيشتغل لوحده كل ما الجهاز يفتح.</p> : null}
      {mine.length ? (
        <div className="grid gap-1.5">
          <p className="font-semibold">محطات الفرع:</p>
          {mine.map((r) => (
            <div key={r.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5">
              <span className={`size-2.5 rounded-full ${stationAlive(r) ? "bg-ok" : "bg-line"}`} />
              <span className="flex-1 font-semibold">{r.name || "محطة"}</span>
              <span className="text-[12.5px] text-muted">{stationAlive(r) ? "شغالة دلوقتي" : r.lastSeen ? `آخر ظهور ${new Date(r.lastSeen).toLocaleString("ar-EG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" })}` : "لسه ما اشتغلتش"}</span>
              <button type="button" title="إلغاء ربط المحطة" onClick={() => void removeStation(db, r.id).then(refresh)} className="rounded-lg p-1 text-muted hover:bg-surface hover:text-danger"><Trash2 className="size-4" /></button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
