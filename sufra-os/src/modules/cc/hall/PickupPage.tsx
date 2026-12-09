/**
 * شاشة الزبون /p/:orderId (QR على فاتورة الخدمة الذاتية, Saqr 2026-11-29). Full screen on the customer's phone:
 * asks for notifications first, shows the order's stages, rings and notifies when ready, then after pickup an optional
 * 3-question survey (its reward is a one-use code for the next order) and a Google review button (no reward on that).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { Bell, BellRing, Check, ChefHat, Copy, Gift, PartyPopper, Star } from "lucide-react";
import { useRepo } from "@/data/hooks";
import { cn } from "@/lib/cn";
import { askNotify, buzz, keepAwake, notify, notifyState, ring, unlockAudio } from "./alert";
import { fetchPickup, qrOf, subscribePickup, submitPickupSurvey, type PickupInfo, type PickupReward } from "./pickup";
import type { PickupStage } from "./setup";

const STEPS: { stage: PickupStage; label: string }[] = [
  { stage: "received", label: "استلمنا طلبك" },
  { stage: "preparing", label: "بيتحضر" },
  { stage: "ready", label: "جاهز، اتفضل استلمه" },
  { stage: "picked", label: "استلمته" },
];
const RANK: Record<PickupStage, number> = { received: 0, preparing: 1, ready: 2, picked: 3 };

export default function PickupPage() {
  const { orderId = "" } = useParams();
  const repo = useRepo();
  const [info, setInfo] = useState<PickupInfo | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [perm, setPerm] = useState(notifyState());
  const [dismissed, setDismissed] = useState(false);
  // armed = the customer tapped «فعّل التنبيه» on this visit: the sound is open and the screen stays on
  const [armed, setArmed] = useState(false);
  const [calling, setCalling] = useState(false);
  // the phone is subscribed to the restaurant's push: it is called even with the screen locked
  const [pushed, setPushed] = useState(false);
  const last = useRef<PickupStage | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await fetchPickup(repo, orderId);
      setInfo(v);
      setState(v ? "ok" : "missing");
    } catch {
      setState((s) => (s === "loading" ? "missing" : s));
    }
  }, [repo, orderId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    const vis = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", vis);
    return () => (clearInterval(t), document.removeEventListener("visibilitychange", vis));
  }, [load]);

  // the call: sound + vibration + a notification (works with the screen locked once allowed)
  useEffect(() => {
    if (!info) return;
    const prev = last.current;
    last.current = info.stage;
    if (prev && prev !== "ready" && info.stage === "ready") {
      setCalling(true);
      void notify(`طلبك رقم ${info.number} جاهز`, info.pager ? `اتفضل استلمه (بيجر ${info.pager})` : "اتفضل استلمه من الاستلام", `pickup-${info.orderId}`);
    }
  }, [info]);

  useEffect(() => {
    if (notifyState() === "granted") void subscribePickup(repo, orderId).then((ok) => ok && (setPushed(true), setArmed(true)));
  }, [repo, orderId]);

  // keeps ringing and vibrating until the customer taps «تمام» (at most 3 minutes)
  useEffect(() => {
    if (!calling) return;
    const go = () => (ring("bell", 2), buzz());
    go();
    const t = setInterval(go, 4000);
    const stop = setTimeout(() => setCalling(false), 180_000);
    return () => (clearInterval(t), clearTimeout(stop));
  }, [calling]);
  useEffect(() => {
    if (info && info.stage !== "ready") setCalling(false);
  }, [info?.stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // the screen stays on while waiting, so the page stays awake to call (phones stop a page's work when they lock)
  const waiting = !!info && RANK[info.stage] < 2;
  useEffect(() => (armed && waiting ? keepAwake() : undefined), [armed, waiting]);

  useEffect(() => {
    document.title = info ? `طلب ${info.number}` : "طلبك";
  }, [info]);

  if (state === "loading") return <Shell><div className="grid flex-1 place-items-center text-white/60">جاري التحميل…</div></Shell>;
  if (state === "missing" || !info) return <Shell><div className="grid flex-1 place-items-center px-6 text-center text-white/70">الطلب ده مش موجود أو اتلغى.</div></Shell>;

  const qr = qrOf(info);
  const rank = RANK[info.stage];
  const showAsk = !armed && !dismissed && rank < 2;
  const arm = async () => {
    unlockAudio();
    setArmed(true);
    ring("chime", 1);
    buzz();
    const p = perm === "default" ? await askNotify() : perm;
    setPerm(p);
    if (p === "granted") setPushed(await subscribePickup(repo, orderId));
  };
  const mins = info.dueAt ? Math.max(1, Math.round((Date.parse(info.dueAt) - Date.now()) / 60_000)) : null;

  return (
    <Shell>
      <header className="px-5 pt-6 text-center">
        <p className="text-[13px] font-semibold tracking-wide text-[#d4b46a]">{info.restaurant}</p>
        <h1 className="mt-1 text-[20px] font-bold text-white">{qr.title || "طلبك"}</h1>
      </header>

      {armed && rank < 2 ? <p className="mx-4 mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-[#d4b46a]"><BellRing className="size-4" /> {pushed ? "التنبيه شغال، هنبلغك حتى لو قفلت الموبايل" : "التنبيه شغال، سيب الصفحة مفتوحة"}</p> : null}
      {calling ? (
        <button type="button" onClick={() => setCalling(false)} className="fixed inset-0 z-50 grid place-items-center bg-[#d4b46a] p-6 text-center text-black">
          <span className="grid gap-3">
            <BellRing className="mx-auto size-20 animate-bounce" />
            <span className="text-[26px] font-black">طلبك جاهز!</span>
            <span className="num text-[96px] font-black leading-none">{info.number}</span>
            {info.pager ? <span className="text-[18px] font-bold">بيجر {info.pager}</span> : null}
            <span className="mt-4 rounded-2xl bg-black px-8 py-4 text-[18px] font-bold text-[#d4b46a]">تمام، جاي أستلمه</span>
          </span>
        </button>
      ) : null}
      {showAsk ? (
        <div className="mx-4 mt-4 rounded-2xl border border-[#d4b46a]/50 bg-[#d4b46a]/10 p-4 text-center">
          <Bell className="mx-auto size-7 text-[#d4b46a]" />
          <p className="mt-2 text-[15px] font-bold text-white">فعّل التنبيه علشان نناديك بصوت واهتزاز أول ما طلبك يجهز</p>
          <p className="mt-1 text-[12.5px] text-white/60">سيب الصفحة دي مفتوحة، والشاشة هتفضل منورة لحد ما طلبك يجهز</p>
          <div className="mt-3 flex justify-center gap-2">
            <button type="button" onClick={() => void arm()} className="h-11 rounded-xl bg-[#d4b46a] px-5 text-[15px] font-bold text-black">فعّل التنبيه</button>
            <button type="button" onClick={() => setDismissed(true)} className="h-11 rounded-xl px-4 text-[14px] text-white/60">مش دلوقتي</button>
          </div>
        </div>
      ) : null}

      <section className="mx-4 mt-5 grid place-items-center rounded-3xl border border-white/10 bg-white/[0.04] px-5 py-7 text-center">
        <span className="text-[13px] text-white/60">رقم الطلب</span>
        <span className={cn("num font-black leading-none", rank === 2 ? "animate-pulse text-[88px] text-[#d4b46a]" : "text-[72px] text-white")}>{info.number}</span>
        {info.pager ? <span className="mt-2 rounded-full bg-white/10 px-3 py-1 text-[13px] text-white/80">بيجر {info.pager}</span> : null}
        {rank === 2 ? (
          <p className="mt-4 flex items-center gap-2 text-[20px] font-black text-[#d4b46a]"><BellRing className="size-6" /> طلبك جاهز، اتفضل استلمه</p>
        ) : rank < 2 ? (
          <p className="mt-4 text-[15px] text-white/80">{qr.welcome}{mins && rank === 1 ? <span className="block text-[13px] text-white/55">متوقع يجهز خلال {mins} دقيقة تقريبًا</span> : null}</p>
        ) : null}
      </section>

      <ol className="mx-6 mt-6 grid gap-0">
        {STEPS.map((s, i) => {
          const done = RANK[s.stage] < rank || (s.stage === "picked" && rank === 3);
          const now = RANK[s.stage] === rank && s.stage !== "picked";
          return (
            <li key={s.stage} className="relative flex items-center gap-3 pb-5 last:pb-0">
              {i < STEPS.length - 1 ? <span className={cn("absolute start-[15px] top-8 h-[calc(100%-1.5rem)] w-0.5", RANK[s.stage] < rank ? "bg-[#d4b46a]" : "bg-white/15")} /> : null}
              <span className={cn("grid size-8 shrink-0 place-items-center rounded-full border-2", done ? "border-[#d4b46a] bg-[#d4b46a] text-black" : now ? "border-[#d4b46a] text-[#d4b46a]" : "border-white/20 text-white/30")}>
                {done ? <Check className="size-4" /> : s.stage === "preparing" ? <ChefHat className="size-4" /> : <span className="size-2 rounded-full bg-current" />}
              </span>
              <span className={cn("text-[15px]", done || now ? "font-bold text-white" : "text-white/40")}>{s.label}</span>
            </li>
          );
        })}
      </ol>

      {rank >= 2 ? <After info={info} onDone={load} /> : null}
      <div className="h-10" />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div dir="rtl" onPointerDown={unlockAudio} className="flex min-h-dvh flex-col bg-[#0b0b0c] font-sans">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">{children}</div>
    </div>
  );
}

/** after the order is ready: the survey (optional), then the reward code, then the Google review button */
function After({ info, onDone }: { info: PickupInfo; onDone: () => void }) {
  const repo = useRepo();
  const qr = qrOf(info);
  const questions = qr.survey.questions.slice(0, 3);
  const [answers, setAnswers] = useState<number[]>(questions.map(() => 0));
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reward, setReward] = useState<PickupReward | null>(info.reward);
  const [sent, setSent] = useState(info.surveyDone);
  useEffect(() => setReward((r) => r ?? info.reward), [info.reward]);

  const survey = qr.on && qr.survey.on && questions.length > 0;
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await submitPickupSurvey(repo, info.orderId, answers.map((a) => a || 5), comment);
      setReward(r);
      setSent(true);
      onDone();
    } catch (e) {
      setErr(String((e as Error).message).includes("not_ready") ? "الاستطلاع بيفتح بعد ما طلبك يجهز" : "حصلت مشكلة، جرب تاني");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-4 mt-6 grid gap-4">
      {survey && !sent ? (
        <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <h2 className="text-[16px] font-bold text-white">رأيك يهمنا</h2>
          <p className="text-[12.5px] text-white/55">{qr.reward.on ? `جاوب على ${questions.length} أسئلة سريعة وخد ${rewardText(qr.reward)} على طلبك الجاي` : "اختياري، ثواني بس"}</p>
          <div className="mt-3 grid gap-3">
            {questions.map((q, i) => (
              <div key={i} className="grid gap-1">
                <span className="text-[14px] text-white/90">{q}</span>
                <div className="flex gap-1.5" role="radiogroup" aria-label={q}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={answers[i] === n} aria-label={`${n} من 5`} onClick={() => setAnswers((a) => a.map((x, j) => (j === i ? n : x)))} className="p-0.5">
                      <Star className={cn("size-8", n <= answers[i] ? "fill-[#d4b46a] text-[#d4b46a]" : "text-white/25")} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} maxLength={500} placeholder="ملاحظة (اختياري)" className="rounded-xl border border-white/10 bg-black/30 p-3 text-[14px] text-white outline-none placeholder:text-white/35 focus:border-[#d4b46a]" />
            {err ? <p className="text-[13px] text-red-400">{err}</p> : null}
            <button type="button" disabled={busy || answers.some((a) => !a)} onClick={() => void send()} className="h-12 rounded-xl bg-[#d4b46a] text-[16px] font-bold text-black disabled:opacity-40">ابعت</button>
          </div>
        </section>
      ) : null}

      {sent && survey ? <p className="flex items-center justify-center gap-2 text-[14px] text-white/80"><PartyPopper className="size-5 text-[#d4b46a]" /> شكرًا على رأيك</p> : null}

      {reward ? <RewardCard reward={reward} /> : null}

      {qr.on && qr.googleUrl && (sent || !survey) ? (
        <a href={qr.googleUrl} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white text-[15px] font-bold text-black">
          <Star className="size-5 fill-[#f4b400] text-[#f4b400]" /> قيّمنا على جوجل
        </a>
      ) : null}
    </div>
  );
}

const rewardText = (r: { kind: "pct" | "amount"; value: number }) => (r.kind === "pct" ? `خصم ${r.value}%` : `خصم ${r.value} جنيه`);

function RewardCard({ reward }: { reward: PickupReward }) {
  const [copied, setCopied] = useState(false);
  const exp = new Date(reward.expiresAt);
  return (
    <section className="rounded-3xl border-2 border-dashed border-[#d4b46a] bg-[#d4b46a]/10 p-5 text-center">
      <Gift className="mx-auto size-8 text-[#d4b46a]" />
      <p className="mt-1 text-[18px] font-black text-white">{rewardText(reward)}</p>
      {reward.note ? <p className="text-[13px] text-white/70">{reward.note}</p> : null}
      <button type="button" onClick={() => void navigator.clipboard?.writeText(reward.code).then(() => setCopied(true), () => undefined)} className="num mx-auto mt-3 flex items-center gap-2 rounded-xl bg-black/40 px-5 py-2 text-[30px] font-black tracking-[0.3em] text-[#d4b46a]" dir="ltr">
        {reward.code} <Copy className="size-5 opacity-60" />
      </button>
      <p className="mt-2 text-[12.5px] text-white/60">{copied ? "اتنسخ" : "ورّي الكود للكاشير في طلبك الجاي"} · مرة واحدة · لحد {exp.toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}</p>
      {reward.usedAt ? <p className="mt-1 text-[12.5px] font-bold text-red-300">الكود ده اتستخدم</p> : null}
    </section>
  );
}
