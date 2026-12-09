/**
 * شاشة الاستدعاء (كيو) /queue (Saqr 2026-11-29): a smart TV in the hall. Today's dine-in orders of the branch in two
 * columns, preparing and ready, with the expected minutes; a sound when one turns ready; meal photos and the
 * restaurant's info from اعدادات التشغيل > الصالة. One order number across every screen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BellRing, ChefHat, Volume2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { listsOf } from "@/modules/cc/lib";
import { cn } from "@/lib/cn";
import { startOfDay } from "@/lib/time";
import { keepAwake, ring, unlockAudio } from "./alert";
import { hallOf, pickupStage, type PickupStage } from "./setup";
import { isVideo } from "./media";

type Row = { id: string; number: number; pager: string | null; stage: PickupStage; due: string | null; readyAt: string | null };

export default function QueuePage() {
  const { branchId } = useSession();
  const settings = useLive("mfgSettings").data[0] ?? null;
  const q = hallOf(listsOf(settings), branchId).queue;
  const since = useMemo(() => startOfDay().toISOString(), []);
  const orders = useLive("orders", { where: { mode: "dine_in", ...(branchId ? { branchId } : {}) }, gte: { openedAt: since } }).data;
  const live = orders.filter((o) => o.status !== "void");
  const items = useLive("orderItems", { where: { orderId: live.length ? live.map((o) => o.id) : ["-"] } }, { enabled: live.length > 0 }).data;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const o of live) {
      const its = items.filter((i) => i.orderId === o.id);
      // only what reached the kitchen (paid / sent), and not handed over yet
      if (!its.some((i) => i.status !== "new" && i.status !== "void")) continue;
      const stage = pickupStage(its);
      if (stage === "picked") continue;
      const due = its.filter((i) => i.status === "sent" || i.status === "preparing").map((i) => i.dueAt).filter((x): x is string => !!x).sort().pop() ?? null;
      const readyAt = its.map((i) => i.readyAt).filter((x): x is string => !!x).sort().pop() ?? null;
      out.push({ id: o.id, number: o.number, pager: o.pager ?? null, stage, due, readyAt });
    }
    return out.sort((a, b) => a.number - b.number);
  }, [live, items]);
  const preparing = rows.filter((r) => r.stage !== "ready");
  const ready = rows.filter((r) => r.stage === "ready").sort((a, b) => (b.readyAt ?? "").localeCompare(a.readyAt ?? ""));

  // the call: ring when a new order turns ready (browsers allow sound only after one tap on the screen)
  const [armed, setArmed] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const ids = new Set(ready.map((r) => r.id));
    if (seen.current) {
      const fresh = ready.find((r) => !seen.current!.has(r.id));
      if (fresh) {
        if (armed) ring(q.sound, 2);
        setFlash(fresh.id);
        setTimeout(() => setFlash((f) => (f === fresh.id ? null : f)), 8000);
      }
    }
    seen.current = ids;
  }, [ready.map((r) => r.id).join(","), armed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => (armed ? keepAwake() : undefined), [armed]);
  const media = q.images;
  const at = q.mediaAt ?? "end";
  const size = q.mediaSize ?? "m";

  const dark = q.theme !== "light";
  const mins = (due: string | null) => (due ? Math.max(1, Math.round((Date.parse(due) - Date.now()) / 60_000)) : null);

  return (
    <div dir="rtl" onClick={() => !armed && (unlockAudio(), setArmed(true), ring("chime", 1))} className={cn("flex h-dvh flex-col overflow-hidden", dark ? "bg-[#0b0b0c] text-white" : "bg-[#f7f5ef] text-[#141414]")}>
      <header className={cn("relative flex items-center justify-center px-8 py-4", dark ? "border-b border-white/10" : "border-b border-black/10")}>
        <h1 className="text-center text-[clamp(22px,2.6vw,40px)] font-black">{q.title || "الطلبات"}</h1>
        {!armed && q.sound !== "none" ? <span className="absolute end-6 top-1/2 flex -translate-y-1/2 items-center gap-2 rounded-full bg-[#d4b46a] px-4 py-1.5 text-[15px] font-bold text-black"><Volume2 className="size-5" /> اضغط على الشاشة لتشغيل الصوت</span> : null}
      </header>

      <div className={cn("flex min-h-0 flex-1", at === "top" ? "flex-col-reverse" : at === "bottom" ? "flex-col" : at === "start" ? "flex-row-reverse" : "flex-row")}>
      <main className="grid min-h-0 min-w-0 flex-1 grid-cols-2 gap-0">
        <Column dark={dark} title="بيتحضر" icon={<ChefHat className="size-[1em]" />}>
          {preparing.map((r) => (
            <div key={r.id} className={cn("flex items-center justify-between rounded-2xl px-5 py-3", dark ? "bg-white/[0.06]" : "bg-black/[0.05]")}>
              <span className="num text-[clamp(32px,4vw,64px)] font-black leading-none">{r.number}</span>
              <span className={cn("text-end text-[clamp(13px,1.2vw,20px)]", dark ? "text-white/60" : "text-black/55")}>
                {r.pager ? <span className="block">بيجر {r.pager}</span> : null}
                {mins(r.due) ? <span className="block">~{mins(r.due)} دقيقة</span> : r.stage === "received" ? "استلمنا" : null}
              </span>
            </div>
          ))}
        </Column>
        <Column dark={dark} title="جاهز للاستلام" icon={<BellRing className="size-[1em]" />} gold>
          {ready.map((r) => (
            <div key={r.id} className={cn("flex items-center justify-between rounded-2xl border-2 border-[#d4b46a] px-5 py-3", flash === r.id ? "animate-pulse bg-[#d4b46a] text-black" : "bg-[#d4b46a]/15")}>
              <span className="num text-[clamp(40px,5vw,84px)] font-black leading-none">{r.number}</span>
              {r.pager ? <span className="text-[clamp(14px,1.4vw,24px)] font-bold">بيجر {r.pager}</span> : null}
            </div>
          ))}
        </Column>
      </main>
        {media.length ? <MediaPane media={media} className={at === "top" || at === "bottom" ? (size === "s" ? "h-[22%]" : size === "l" ? "h-[50%]" : "h-[34%]") : (size === "s" ? "w-[24%]" : size === "l" ? "w-[46%]" : "w-[33%]")} /> : null}
      </div>

      {q.info ? <footer className={cn("whitespace-pre-line px-8 py-3 text-center text-[clamp(14px,1.3vw,22px)]", dark ? "border-t border-white/10 text-white/70" : "border-t border-black/10 text-black/60")}>{q.info}</footer> : null}
    </div>
  );
}

/** الصور كل 7 ثواني، والفيديو لحد ما يخلص (من غير صوت) */
function MediaPane({ media, className }: { media: string[]; className: string }) {
  const [i, setI] = useState(0);
  const cur = i % media.length;
  const next = () => setI((n) => (n + 1) % media.length);
  const video = isVideo(media[cur]);
  useEffect(() => {
    if (video || media.length < 2) return;
    const t = setTimeout(next, 7000);
    return () => clearTimeout(t);
  }, [cur, video, media.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <aside className={cn("relative shrink-0 overflow-hidden bg-black", className)}>
      {media.map((src, k) =>
        isVideo(src) ? (
          k === cur ? <video key={src + k} src={src} autoPlay muted playsInline loop={media.length === 1} onEnded={next} onError={next} className="absolute inset-0 size-full object-cover" /> : null
        ) : (
          <img key={src + k} src={src} alt="" referrerPolicy="no-referrer" className={cn("absolute inset-0 size-full object-cover transition-opacity duration-1000", k === cur ? "opacity-100" : "opacity-0")} />
        ),
      )}
    </aside>
  );
}

function Column({ title, icon, gold, dark, children }: { title: string; icon: React.ReactNode; gold?: boolean; dark: boolean; children: React.ReactNode }) {
  return (
    <section className={cn("flex min-h-0 flex-col gap-3 p-5", dark ? "border-e border-white/10" : "border-e border-black/10")}>
      <h2 className={cn("flex items-center gap-2 text-[clamp(20px,2.2vw,36px)] font-black", gold ? "text-[#d4b46a]" : "")}>{icon}{title}</h2>
      <div className="grid min-h-0 content-start gap-2.5 overflow-hidden">{children}</div>
    </section>
  );
}
