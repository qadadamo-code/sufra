/**
 * The voice waiter (spec headline 2): push-to-talk or hands-free, browser SpeechRecognition (or server STT), local
 * intents first, the smart waiter (/api/ai-waiter → local fallback, Guest team's API) for free questions, spoken
 * replies with barge-in, and a yes/no confirmation before anything changes the order. No audio is ever kept.
 * Needs a GuestProvider above it (the public page or the staff preview).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Hand, Keyboard, ListChecks, Mic, MicOff, Radio, Send, ShieldCheck, Square, X } from "lucide-react";
import type { AiWaiterSettings } from "@/data/guestTypes";
import type { Dialect, VoiceChatMode, VoiceSettings } from "@/data/voiceTypes";
import { DIALECT_IDS } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Segmented, Select, useToast } from "@/ui";
import { useGuest } from "@/modules/guest/ui/context";
import { askWaiter, rulesFromSettings } from "@/modules/guest/waiter/client";
import { compactMenu } from "@/modules/guest/waiter/compact";
import type { ChatTurn } from "@/modules/guest/waiter/protocol";
import { DIALECTS, dialectInfo } from "../lib/dialects";
import { dialogReducer, initialDialog, type DialogState } from "../lib/dialog";
import { afterWakeWord, parseVoiceIntent } from "../lib/intents";
import { fromGuestMenu } from "../lib/menuMatch";
import { doneText, respond, type VoiceAction } from "../lib/respond";
import { clamp } from "../lib/settings";
import { speechText } from "../lib/tts";
import { useDevicePrefs } from "../ui/prefs";
import { listen, speaker, sttSupported, ttsSupported, type ListenSession } from "../ui/speech";

export interface VoiceSessionStats {
  turns: number;
  intents: Record<string, number>;
  ordersPlaced: number;
  durationSec: number;
  mode: VoiceChatMode;
  transcript: string[] | null;
}

export interface VoiceWaiterProps {
  mode: "table" | "online";
  settings: VoiceSettings;
  waiter?: AiWaiterSettings | null;
  /** staff preview: never place real orders / calls */
  demo?: boolean;
  /** analytics (staff side writes voiceSessions); never audio */
  onSessionEnd?: (s: VoiceSessionStats) => void;
}

export function VoiceWaiter({ mode, settings, waiter, demo, onSessionEnd }: VoiceWaiterProps) {
  const { L, lang } = useT();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { slug, tableCode, menu, cart, add, setLineQty, clearCart, svc } = useGuest();
  const [dev, setDev] = useDevicePrefs();
  const dialect: Dialect = dev.dialect ?? (lang === "en" ? "en" : settings.dialect);
  const P = dialectInfo(dialect).phrases;
  const vmenu = useMemo(() => ({ ...fromGuestMenu(menu), aliases: settings.staff.aliases }), [menu, settings.staff.aliases]);
  const wMenu = useMemo(() => compactMenu(menu), [menu]);
  const [st, dispatch] = useReducer(dialogReducer, settings.chat, (c) => initialDialog({ mode: c.mode, bargeIn: c.bargeIn, confirmBy: c.confirmBy }));
  const [text, setText] = useState("");
  const [placing, setPlacing] = useState(false);
  const stRef = useRef<DialogState>(st);
  stRef.current = st;
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const listening = useRef<ListenSession | null>(null);
  const lastSaid = useRef("");
  const lastItem = useRef<string | null>(null);
  const started = useRef(Date.now());
  const orders = useRef(0);
  const rate = clamp(dev.rate ?? settings.rate, 0.5, 2);
  const canListen = sttSupported();
  const canSpeak = ttsSupported() || settings.ttsProvider === "server";
  const ordering = menu.qrOrdering.enabled && (mode === "online" || !!tableCode);
  const money = (major: number) => formatMoney(Math.round(major * 100_000), { lang });

  // pending proposals expire (spec 2.12: nothing applies by silence)
  useEffect(() => {
    const t = setInterval(() => dispatch({ type: "TIMEOUT", now: Date.now() }), 2000);
    return () => clearInterval(t);
  }, []);
  // stop everything when leaving; report the session (counts only)
  useEffect(
    () => () => {
      listening.current?.abort();
      speaker.stop();
      const s = stRef.current;
      if (s.stats.turns && onSessionEnd)
        onSessionEnd({
          turns: s.stats.turns,
          intents: s.stats.intents,
          ordersPlaced: orders.current,
          durationSec: Math.round((Date.now() - started.current) / 1000),
          mode: s.mode,
          transcript: settings.chat.storeTranscripts ? s.turns.map((t) => `${t.role === "user" ? "G" : "W"}: ${t.text}`) : null,
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const startListening = useCallback(() => {
    if (!settings.chat.enabled) return;
    if (stRef.current.phase === "speaking") {
      if (!stRef.current.bargeIn) return;
      speaker.stop();
      dispatch({ type: "BARGE_IN" });
    } else dispatch({ type: "PRESS" });
    listening.current?.abort();
    listening.current = listen({
      dialect,
      provider: settings.sttProvider,
      maxSec: settings.chat.maxListenSec,
      silenceMs: settings.chat.silenceTimeoutMs,
      onInterim: (t) => dispatch({ type: "INTERIM", text: t }),
      onFinal: (t) => void handle(t),
      onError: (code) =>
        code === "not_allowed"
          ? dispatch({ type: "ERROR", message: L("المايك مقفول — اسمح للمتصفح يستخدمه أو اكتب سؤالك.", "Microphone blocked — allow it in the browser or type instead.") })
          : code === "no_speech"
            ? dispatch({ type: "STOP" })
            : code === "unsupported"
              ? dispatch({ type: "ERROR", message: L("المتصفح ده مش بيدعم الكلام — اكتب سؤالك.", "This browser can't listen — please type.") })
              : dispatch({ type: "ERROR", message: P.didntGet }),
      onEnd: () => dispatch({ type: "RELEASE" }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialect, settings]);

  const say = useCallback(
    (t: string, pending?: { action: VoiceAction; prompt: string } | null) => {
      const clean = speechText(t, settings.chat.spokenReplyMaxChars);
      dispatch({ type: "REPLY", text: t, at: Date.now(), pending: pending === undefined ? undefined : pending ? { intent: { kind: "question", text: JSON.stringify(pending.action) }, prompt: pending.prompt, since: Date.now() } : null });
      if (t) lastSaid.current = t;
      const after = () => {
        dispatch({ type: "SPOKEN" });
        if (stRef.current.mode === "hands_free") setTimeout(startListening, 250);
      };
      if (!clean || !canSpeak || dev.muted) return after();
      void speaker.speak({ key: "voice-waiter", text: clean, dialect, rate, pitch: dev.pitch ?? settings.pitch, pref: dev.voicePreference ?? settings.voicePreference, voiceName: dev.voiceName, provider: settings.ttsProvider, serverVoiceId: settings.serverVoiceId, onEnd: after });
    },
    [settings, canSpeak, dev, dialect, rate, startListening],
  );

  const pendingAction = (): VoiceAction | null => {
    const p = stRef.current.pending;
    if (!p || p.intent.kind !== "question") return null;
    try {
      return JSON.parse(p.intent.text) as VoiceAction;
    } catch {
      return null;
    }
  };

  const apply = async (a: VoiceAction) => {
    dispatch({ type: "CONFIRM", at: Date.now() });
    try {
      if (a.kind === "add") {
        for (const l of a.lines) add({ itemId: l.itemId, qty: l.qty, modifierIds: l.modifierIds, notes: l.notes });
        lastItem.current = a.lines[a.lines.length - 1]?.itemId ?? lastItem.current;
        navigator.vibrate?.(12);
      } else if (a.kind === "remove") {
        let left = a.qty ?? Infinity;
        for (const l of cartRef.current.filter((x) => x.itemId === a.itemId)) {
          const take = Math.min(l.qty, left);
          setLineQty(l.key, l.qty - take);
          left -= take;
          if (left <= 0) break;
        }
      } else if (a.kind === "service") {
        if (!demo && tableCode) await svc.callWaiter(slug, tableCode, a.type, L("من الجرسون الصوتي", "via the voice waiter"));
      } else if (a.kind === "book") {
        const q = new URLSearchParams();
        if (a.party) q.set("party", String(a.party));
        if (a.when) q.set("at", a.when);
        say(doneText(a, vmenu, dialect));
        if (!demo) setTimeout(() => navigate(`/r/${slug}/book?${q}`), 1200);
        return;
      } else if (a.kind === "place_order") {
        if (!tableCode || demo) {
          say(demo ? L("ده عرض تجريبي — مفيش طلب اتبعت.", "Preview only — nothing was sent.") : doneText(a, vmenu, dialect));
          return;
        }
        setPlacing(true);
        const lines = cartRef.current.map((l) => ({ itemId: l.itemId, qty: l.qty, modifierIds: l.modifierIds, notes: l.notes }));
        const r = await svc.placeOrder(slug, { tableCode, mode: "dine_in", lines });
        orders.current += 1;
        clearCart();
        say(L(`طلبك رقم ${r.number} راح للمطبخ. بالهنا!`, `Order #${r.number} is in the kitchen. Enjoy!`));
        toast({ title: L(`طلب #${r.number} اتبعت`, `Order #${r.number} sent`), tone: "success" });
        return;
      }
      say(doneText(a, vmenu, dialect));
    } catch {
      say(L("حصلت مشكلة ومحصلش حاجة — جرّب تاني أو نادي الجرسون.", "Something went wrong and nothing changed — try again or call the waiter."));
    } finally {
      setPlacing(false);
    }
  };

  const decline = () => {
    dispatch({ type: "DECLINE", at: Date.now() });
    say(P.cancelled);
  };

  async function handle(raw: string) {
    let heard = raw.trim();
    if (!heard) return;
    if (stRef.current.mode === "hands_free" && settings.chat.wakeWord.trim()) {
      const rest = afterWakeWord(heard, settings.chat.wakeWord);
      if (rest === null) return dispatch({ type: "STOP" });
      heard = rest || heard;
    }
    const awaiting = !!stRef.current.pending;
    const intent = parseVoiceIntent(heard, vmenu, { awaitingConfirm: awaiting, lastItemId: lastItem.current, now: new Date() });
    dispatch({ type: "HEARD", text: heard, intent, at: Date.now() });
    const pend = pendingAction();
    if (pend && (intent.kind === "yes" || intent.kind === "no")) {
      if (stRef.current.confirmBy === "tap_only") return say(L("أكّد بالزرار من فضلك.", "Please confirm with the button."));
      return intent.kind === "yes" ? void apply(pend) : decline();
    }
    const r = respond(intent, {
      menu: vmenu,
      dialect,
      cart: cartRef.current.map((l) => ({ itemId: l.itemId, qty: l.qty, modifierIds: l.modifierIds, notes: l.notes })),
      mode,
      ordering,
      allowBooking: settings.chat.allowBooking,
      allowBill: settings.chat.allowBillRequest,
      serviceCalls: menu.qrOrdering.allowServiceCalls,
      readPrices: settings.menu.readPrices,
      lastItemId: lastItem.current,
    });
    if (r.effect === "stop") {
      speaker.stop();
      return dispatch({ type: "STOP" });
    }
    if (r.effect === "repeat") return say(lastSaid.current || P.hello);
    if (r.effect === "slower" || r.effect === "faster") {
      setDev({ rate: clamp(rate + (r.effect === "slower" ? -0.15 : 0.15), 0.5, 2) });
      return say(r.say);
    }
    if (r.effect === "confirm") return say(P.didntGet);
    if (r.effect === "ask_ai") {
      const turns: ChatTurn[] = stRef.current.turns.slice(-10).map((t) => ({ role: t.role, text: t.text }));
      turns.push({ role: "user", text: heard });
      const { reply } = await askWaiter(
        { slug, tableCode, lang: dialect === "en" ? "en" : "ar", messages: turns, menu: wMenu, context: { mode, cart: cartRef.current.map((l) => ({ itemId: l.itemId, qty: l.qty })), rules: waiter ? rulesFromSettings(waiter) : undefined } },
        (url, init) => fetch(url, init),
      );
      const s = reply.suggestions.find((x) => x.kind === "add");
      if (s && s.kind === "add" && ordering) {
        const name = vmenu.items.find((i) => i.id === s.itemId)?.name;
        const prompt = `${reply.reply} ${dialect === "en" ? `Add ${name?.en ?? ""}?` : `أضيف ${name?.ar ?? ""}؟`}`;
        return say(prompt, { action: { kind: "add", lines: [{ itemId: s.itemId, qty: s.qty, modifierIds: s.optionIds, notes: s.note }] }, prompt });
      }
      return say(reply.reply);
    }
    if (intent.kind === "add_item" && intent.lines.length) lastItem.current = intent.lines[intent.lines.length - 1].itemId;
    say(r.say, r.pending ?? undefined);
  }

  const micOn = st.phase === "listening";
  const pending = pendingAction();
  const total = cart.reduce((a, l) => {
    const i = vmenu.items.find((x) => x.id === l.itemId);
    const mods = l.modifierIds.reduce((m, id) => m + (vmenu.modifiers.find((x) => x.id === id)?.price ?? 0), 0);
    return a + ((i?.price ?? 0) + mods) * l.qty;
  }, 0);

  if (!settings.chat.enabled)
    return <p className="rounded-2xl bg-surface-2 p-4 text-center text-[14px] text-muted">{L("الدردشة الصوتية مقفولة في المطعم ده.", "Voice chat is turned off for this restaurant.")}</p>;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<VoiceChatMode>
          label={L("طريقة الكلام", "How to talk")}
          size="sm"
          value={st.mode}
          onChange={(m) => dispatch({ type: "SET_MODE", mode: m })}
          options={[
            { value: "push_to_talk", label: L("اضغط واتكلم", "Tap to talk"), icon: <Hand className="size-4" /> },
            { value: "hands_free", label: L("من غير إيد", "Hands-free"), icon: <Radio className="size-4" /> },
          ]}
        />
        <Select
          size="sm"
          aria-label={L("اللهجة", "Dialect")}
          value={dev.dialect ?? ""}
          onChange={(e) => setDev({ dialect: (e.target.value || null) as Dialect | null })}
          options={[{ value: "", label: L(`لهجة المطعم (${DIALECTS[settings.dialect].label.ar})`, `Restaurant's (${DIALECTS[settings.dialect].label.en})`) }, ...DIALECT_IDS.map((d) => ({ value: d, label: L(DIALECTS[d].label.ar, DIALECTS[d].label.en) }))]}
        />
      </div>

      {/* the mic */}
      <div className="grid place-items-center gap-3 rounded-[24px] border border-line bg-surface p-5 text-center shadow-sf-sm">
        <button
          type="button"
          disabled={!canListen || placing}
          aria-pressed={micOn}
          aria-label={micOn ? L("وقّف الاستماع", "Stop listening") : st.phase === "speaking" ? L("قاطع واتكلم", "Interrupt and talk") : L("اتكلم", "Talk")}
          onClick={() => (micOn ? listening.current?.stop() : startListening())}
          className={cn(
            "grid size-28 place-items-center rounded-full text-white shadow-sf-md outline-none transition-transform focus-visible:ring-4 focus-visible:ring-primary/40 disabled:opacity-50 motion-safe:active:scale-95",
            micOn ? "bg-danger motion-safe:animate-pulse" : "bg-[linear-gradient(135deg,var(--sf-primary),var(--sf-brass))]",
          )}
        >
          {canListen ? micOn ? <Square className="size-9 fill-current" /> : <Mic className="size-11" /> : <MicOff className="size-10" />}
        </button>
        <p className="min-h-6 text-[15px] font-semibold" aria-live="polite">
          {micOn ? st.interim || P.listening : st.phase === "thinking" ? L("بفكر…", "Thinking…") : st.phase === "speaking" ? L("بتكلم… (دوس على المايك عشان تقاطع)", "Speaking… (tap the mic to interrupt)") : st.phase === "error" ? st.error : canListen ? P.hello : L("المتصفح ده مش بيسمع — اكتب تحت.", "This browser can't listen — type below.")}
        </p>
        {st.phase === "speaking" ? (
          <Button size="sm" variant="ghost" icon={<Square />} onClick={() => (speaker.stop(), dispatch({ type: "SPOKEN" }))}>
            {L("اسكت", "Stop talking")}
          </Button>
        ) : null}
        <p className="flex items-center gap-1.5 text-[12px] text-muted">
          <ShieldCheck className="size-3.5" aria-hidden /> {P.privacy}
        </p>
      </div>

      {/* confirmation (spec 2.12) */}
      {pending && st.pending ? (
        <div role="alertdialog" aria-label={L("تأكيد", "Confirm")} className="rounded-[20px] border border-brass bg-brass-soft p-4">
          <p className="text-[15px] font-bold">{st.pending.prompt}</p>
          <p className="mt-1 text-[12px] text-ink-2">{st.confirmBy === "voice_or_tap" ? L("قول «أيوه» أو «لأ»، أو دوس.", "Say “yes” or “no”, or tap.") : L("أكّد بالزرار.", "Confirm with the button.")}</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" icon={<Check />} loading={placing} onClick={() => void apply(pending)}>
              {L("أيوه", "Yes")}
            </Button>
            <Button size="sm" variant="outline" icon={<X />} onClick={decline}>
              {L("لأ", "No")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* typing works everywhere (no mic, noisy room, privacy) */}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text;
          setText("");
          void handle(t);
        }}
      >
        <label className="relative flex-1">
          <Keyboard className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" aria-hidden />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={300}
            placeholder={L("أو اكتب: «اتنين كشري وواحد بيبسي»", "Or type: “two koshary and a pepsi”")}
            aria-label={L("اكتب طلبك أو سؤالك", "Type your order or question")}
            className="h-11 w-full rounded-full border border-line bg-surface ps-9 pe-3 text-[15px] outline-none focus:border-primary"
          />
        </label>
        <Button type="submit" size="md" icon={<Send />} aria-label={L("ابعت", "Send")} disabled={!text.trim()} />
      </form>

      {/* the conversation */}
      {st.turns.length ? (
        <ol className="grid max-h-80 gap-2 overflow-y-auto rounded-[20px] bg-surface-2 p-3" aria-live="polite" aria-label={L("المحادثة", "Conversation")}>
          {st.turns.map((t) => (
            <li key={t.id} className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-[14px]", t.role === "user" ? "justify-self-end bg-primary text-primary-ink" : "justify-self-start bg-surface")}>
              {t.text}
            </li>
          ))}
        </ol>
      ) : null}

      {/* the order so far + readback */}
      <div className="rounded-[20px] border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold">{L("طلبك", "Your order")}</p>
          {cart.length ? <Badge tone="primary">{money(total)}</Badge> : null}
        </div>
        {cart.length ? (
          <ul className="mt-2 grid gap-1 text-[14px]">
            {cart.map((l) => {
              const i = vmenu.items.find((x) => x.id === l.itemId);
              return (
                <li key={l.key} className="flex justify-between gap-2">
                  <span>
                    <span className="num font-bold">{l.qty}×</span> {i ? L(i.name.ar, i.name.en) : "—"}
                    {l.notes ? <span className="text-muted"> · {l.notes}</span> : null}
                  </span>
                  <button type="button" className="text-[12px] text-danger hover:underline" onClick={() => setLineQty(l.key, 0)}>
                    {L("شيل", "Remove")}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1 text-[13px] text-muted">{L("لسه مفيش حاجة. قول مثلًا «عايز اتنين كشري».", "Nothing yet. Try “two koshary, please”.")}</p>
        )}
        {cart.length ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="soft" icon={<ListChecks />} onClick={() => void handle(dialect === "en" ? "read my order" : "اقرا الطلب")}>
              {mode === "table" && ordering ? L("اقرالي الطلب وأكّد", "Read it back & confirm") : L("اقرالي الطلب", "Read my order")}
            </Button>
            {mode === "online" ? (
              <Link to={`/r/${slug}`} className="inline-flex h-9 items-center rounded-xl bg-primary px-3 text-[13px] font-semibold text-primary-ink">
                {L("كمّل الطلب", "Checkout")}
              </Link>
            ) : null}
          </div>
        ) : null}
        {settings.menu.readbackBeforeConfirm && mode === "table" ? <p className="mt-2 text-[11.5px] text-faint">{L("بنقرالك الطلب كله قبل ما يتبعت.", "We read the whole order back before it's sent.")}</p> : null}
      </div>
    </div>
  );
}
