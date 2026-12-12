/**
 * /settings/voice — every voice setting (spec settings tables of headlines 1–3). Writes settings.voice, audited with
 * before/after. Server voice / server listening show "needs owner setup: ENV" when the key is missing.
 */
import { useEffect, useState, type ReactNode } from "react";
import { BellRing, BookOpenText, Flame, Mic, Save, Server, Trash2, Users } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive, useRepo } from "@/data/hooks";
import { DIALECT_IDS, type Dialect, type VoiceSettings } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, Input, Segmented, Select, Switch, useToast } from "@/ui";
import { DIALECTS } from "../lib/dialects";
import { suggestDialect } from "../lib/settings";
import { pickVoice } from "../lib/tts";
import { speaker, useServerVoiceStatus, useVoices } from "../ui/speech";
import { useVoiceSettings } from "../ui/useVoice";
import { warmMenuTts, type WarmResult } from "../ui/warm";

function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-4">
      <div>
        <p className="text-[14px] font-semibold">{label}</p>
        {hint ? <p className="text-[12px] text-muted">{hint}</p> : null}
      </div>
      <div>{children}</div>
    </div>
  );
}

export default function VoiceSettingsPage() {
  const { L, lang } = useT();
  const { toast } = useToast();
  const { can, restaurant } = useSession();
  const { voice, saveVoice, ready } = useVoiceSettings();
  const branches = useLive("branches").data;
  const items = useLive("menuItems").data;
  const voices = useVoices();
  const server = useServerVoiceStatus();
  const [s, setS] = useState<VoiceSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [alias, setAlias] = useState({ say: "", itemId: "" });
  const repo = useRepo();
  const [warm, setWarm] = useState<{ busy: boolean; done: number; total: number; result: WarmResult | null }>({ busy: false, done: 0, total: 0, result: null });
  useEffect(() => {
    if (ready && !s) setS(voice);
  }, [ready, voice, s]);
  if (!s) return null;
  const edit = can("settings.edit");
  const dirty = JSON.stringify(s) !== JSON.stringify(voice);
  const set = (p: Partial<VoiceSettings>) => setS((x) => (x ? { ...x, ...p } : x));
  const sub = <K extends "menu" | "a11y" | "chat" | "staff">(k: K, p: Partial<VoiceSettings[K]>) => setS((x) => (x ? { ...x, [k]: { ...x[k], ...p } } : x));
  const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || lo));
  const best = pickVoice(voices, s.dialect, s.voicePreference);
  const dialectOpts = DIALECT_IDS.map((d) => ({ value: d, label: L(DIALECTS[d].label.ar, DIALECTS[d].label.en) }));
  const needs = (n: string[] | undefined) => (n?.length ? <Badge tone="warn">needs owner setup: {n.join(", ")}</Badge> : <Badge tone="ok" dot>{L("جاهز", "Ready")}</Badge>);
  const srv = server && server !== "unreachable" ? server : null;

  const save = async () => {
    setBusy(true);
    try {
      await saveVoice(s);
      toast({ title: L("إعدادات الصوت اتحفظت", "Voice settings saved"), tone: "success" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 pb-24">
      <PageHeader
        icon={<Mic />}
        title={L("إعدادات الصوت", "Voice settings")}
        subtitle={L("المنيو المسموع، الجرسون الصوتي، وصوت الموظفين", "Audible menu, voice waiter and staff voice")}
        actions={edit ? <Button icon={<Save />} loading={busy} disabled={!dirty} onClick={() => void save()}>{L("احفظ", "Save")}</Button> : null}
      />
      <fieldset disabled={!edit} className="grid gap-5">
        <Card>
          <CardHeader icon={<BookOpenText />} title={L("الصوت واللهجة", "Voice & dialect")} />
          <div className="grid gap-4 p-4">
            <Row label={L("اللهجة", "Dialect")} hint={L(`مقترح لبلدك: ${DIALECTS[suggestDialect(restaurant?.country)].label.ar}`, `Suggested for your country: ${DIALECTS[suggestDialect(restaurant?.country)].label.en}`)}>
              <Select aria-label={L("اللهجة", "Dialect")} value={s.dialect} onChange={(e) => set({ dialect: e.target.value as Dialect })} options={dialectOpts} />
            </Row>
            {branches.length > 1 ? (
              <Row label={L("لهجة لكل فرع", "Dialect per branch")} hint={L("فرع في مدينة تانية؟", "A branch in another city?")}>
                <div className="grid gap-2">
                  {branches.map((b) => (
                    <Select
                      key={b.id}
                      size="sm"
                      aria-label={L(b.name.ar, b.name.en)}
                      value={s.dialectByBranch[b.id] ?? ""}
                      onChange={(e) => {
                        const m = { ...s.dialectByBranch };
                        if (e.target.value) m[b.id] = e.target.value as Dialect;
                        else delete m[b.id];
                        set({ dialectByBranch: m });
                      }}
                      options={[{ value: "", label: `${L(b.name.ar, b.name.en)} — ${L("زي المطعم", "as restaurant")}` }, ...dialectOpts.map((o) => ({ ...o, label: `${L(b.name.ar, b.name.en)} — ${o.label}` }))]}
                    />
                  ))}
                </div>
              </Row>
            ) : null}
            <Row label={L("نوع الصوت", "Voice")} hint={best ? L(`أحسن صوت على الجهاز ده: ${best.name}`, `Best voice on this device: ${best.name}`) : L("الجهاز ده مفيهوش صوت عربي — جرّب Chrome أو Edge", "No Arabic voice on this device — try Chrome or Edge")}>
              <Segmented label={L("نوع الصوت", "Voice")} size="sm" value={s.voicePreference} onChange={(voicePreference) => set({ voicePreference })} options={[{ value: "auto", label: L("تلقائي", "Auto") }, { value: "female", label: L("ست", "Female") }, { value: "male", label: L("راجل", "Male") }]} />
            </Row>
            <Row label={L("السرعة", "Speed")} hint={`${s.rate.toFixed(2)}×`}>
              <input type="range" className="w-full" min={0.5} max={2} step={0.05} value={s.rate} onChange={(e) => set({ rate: Number(e.target.value) })} aria-label={L("السرعة", "Speed")} />
            </Row>
            <Row label={L("طبقة الصوت", "Pitch")} hint={s.pitch.toFixed(2)}>
              <input type="range" className="w-full" min={0.5} max={2} step={0.05} value={s.pitch} onChange={(e) => set({ pitch: Number(e.target.value) })} aria-label={L("طبقة الصوت", "Pitch")} />
            </Row>
            <Row label={L("جرّب", "Try it")}>
              <Button size="sm" variant="outline" onClick={() => void speaker.speak({ key: "try", text: DIALECTS[s.dialect].phrases.hello, dialect: s.dialect, rate: s.rate, pitch: s.pitch, pref: s.voicePreference, provider: s.ttsProvider, serverVoiceId: s.serverVoiceId })}>
                {L("اسمع مثال", "Hear a sample")}
              </Button>
            </Row>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Server />} title={L("صوت السيرفر (اختياري)", "Server voice (optional)")} subtitle={L("أوضح وأطبع من صوت المتصفح — محتاج مفتاح", "Clearer and more natural than the browser voice — needs a key")} />
          <div className="grid gap-4 p-4">
            <Row label={L("القراءة", "Speaking")} hint={srv ? needs(srv.tts.needs) : server === "unreachable" ? L("الـ API بيشتغل على Vercel بس", "The API runs on Vercel only") : null}>
              <Segmented label={L("القراءة", "Speaking")} size="sm" value={s.ttsProvider} onChange={(ttsProvider) => set({ ttsProvider })} options={[{ value: "browser", label: L("المتصفح", "Browser") }, { value: "server", label: "ElevenLabs" }]} />
            </Row>
            <Row label={L("الاستماع", "Listening")} hint={srv ? needs(srv.stt.needs) : null}>
              <Segmented label={L("الاستماع", "Listening")} size="sm" value={s.sttProvider} onChange={(sttProvider) => set({ sttProvider })} options={[{ value: "browser", label: L("المتصفح", "Browser") }, { value: "server", label: L("السيرفر", "Server") }]} />
            </Row>
            <Row label={L("كود صوت ElevenLabs", "ElevenLabs voice id")} hint={L("فاضي = ELEVENLABS_VOICE_ID", "Empty = ELEVENLABS_VOICE_ID")}>
              <Input value={s.serverVoiceId} onChange={(e) => set({ serverVoiceId: e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 40) })} aria-label={L("كود الصوت", "Voice id")} />
            </Row>
            <Row
              label={L("جهّز صوت المنيو", "Pre-warm menu audio")}
              hint={
                warm.busy ? `${warm.done}/${warm.total}`
                : warm.result?.status === "done" ? L(`اتعمل ${warm.result.generated} · من غير تغيير ${warm.result.unchanged}${warm.result.failed ? ` · فشل ${warm.result.failed}` : ""}`, `Generated ${warm.result.generated} · unchanged ${warm.result.unchanged}${warm.result.failed ? ` · failed ${warm.result.failed}` : ""}`)
                : warm.result?.status === "needs" ? needs(warm.result.needs)
                : warm.result?.status === "off" ? L("شغّل صوت السيرفر واحفظ الأول", "Turn on and save the server voice first")
                : warm.result?.status === "local" ? L("على السيرفر بس (مش النسخة التجريبية)", "Server only (not the demo copy)")
                : warm.result?.status === "error" ? L(`ما نجحش (${warm.result.error})`, `Failed (${warm.result.error})`)
                : L("بيتعمل لوحده بعد تعديل المنيو — الأصناف اللي ما اتغيرتش بتتساب", "Runs by itself after a menu change — unchanged items are skipped")
              }
            >
              <Button
                size="sm"
                variant="outline"
                icon={<Flame />}
                loading={warm.busy}
                disabled={!restaurant || dirty}
                title={dirty ? L("احفظ الأول", "Save first") : undefined}
                onClick={() => {
                  if (!restaurant) return;
                  setWarm({ busy: true, done: 0, total: 0, result: null });
                  void warmMenuTts(repo, { restaurantId: restaurant.id, slug: restaurant.slug, settings: voice, onProgress: (done, total) => setWarm((w) => ({ ...w, done, total })) }).then((result) => setWarm((w) => ({ ...w, busy: false, result })));
                }}
              >
                {L("جهّز دلوقتي", "Warm now")}
              </Button>
            </Row>
            <Row label={L("مدة حفظ الأصوات (يوم)", "Audio cache (days)")}>
              <Input type="number" min={1} max={365} value={s.cacheDays} onChange={(e) => set({ cacheDays: num(e.target.value, 1, 365) })} aria-label={L("أيام", "Days")} />
            </Row>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<BookOpenText />} title={L("المنيو المسموع وسهولة الوصول", "Audible menu & accessibility")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.menu.enabled} onChange={(enabled) => sub("menu", { enabled })} label={L("زرار «اسمع» في المنيو", "“Listen” buttons on the menu")} />
            <Switch checked={s.menu.readPrices} onChange={(readPrices) => sub("menu", { readPrices })} label={L("اقرا الأسعار", "Read prices")} />
            <Switch checked={s.menu.readDescriptions} onChange={(readDescriptions) => sub("menu", { readDescriptions })} label={L("اقرا الوصف", "Read descriptions")} />
            <Switch checked={s.menu.readAllergens} onChange={(readAllergens) => sub("menu", { readAllergens })} label={L("اقرا مسببات الحساسية", "Read allergens")} />
            <Switch checked={s.menu.readbackBeforeConfirm} onChange={(readbackBeforeConfirm) => sub("menu", { readbackBeforeConfirm })} label={L("اقرا الطلب كله قبل التأكيد", "Read the order back before confirming")} />
            <Switch checked={s.a11y.defaultOn} onChange={(defaultOn) => sub("a11y", { defaultOn })} label={L("وضع سهولة الوصول شغال من الأول", "Accessibility mode on by default")} />
            <Switch checked={s.a11y.highContrast} onChange={(highContrast) => sub("a11y", { highContrast })} label={L("تباين عالي افتراضي", "High contrast by default")} />
            <Switch checked={s.a11y.autoReadOnFocus} onChange={(autoReadOnFocus) => sub("a11y", { autoReadOnFocus })} label={L("اقرا الصنف عند التركيز", "Read item on focus")} />
            <Row label={L("حجم الخط في وضع سهولة الوصول", "Text size in accessibility mode")} hint={`${Math.round(s.a11y.textScale * 100)}%`}>
              <input type="range" className="w-full" min={1} max={1.6} step={0.05} value={s.a11y.textScale} onChange={(e) => sub("a11y", { textScale: Number(e.target.value) })} aria-label={L("حجم الخط", "Text size")} />
            </Row>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Mic />} title={L("الجرسون الصوتي", "Voice waiter")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.chat.enabled} onChange={(enabled) => sub("chat", { enabled })} label={L("الدردشة الصوتية للضيوف", "Voice chat for guests")} />
            <Row label={L("الطريقة الافتراضية", "Default mode")}>
              <Segmented label={L("الطريقة", "Mode")} size="sm" value={s.chat.mode} onChange={(mode) => sub("chat", { mode })} options={[{ value: "push_to_talk", label: L("اضغط واتكلم", "Push to talk") }, { value: "hands_free", label: L("من غير إيد", "Hands-free") }]} />
            </Row>
            <Switch checked={s.chat.bargeIn} onChange={(bargeIn) => sub("chat", { bargeIn })} label={L("الضيف يقدر يقاطع", "Guest may interrupt (barge-in)")} />
            <Row label={L("التأكيد", "Confirmation")}>
              <Segmented label={L("التأكيد", "Confirmation")} size="sm" value={s.chat.confirmBy} onChange={(confirmBy) => sub("chat", { confirmBy })} options={[{ value: "voice_or_tap", label: L("بالصوت أو الزرار", "Voice or tap") }, { value: "tap_only", label: L("بالزرار بس", "Tap only") }]} />
            </Row>
            <Switch checked={s.chat.allowBooking} onChange={(allowBooking) => sub("chat", { allowBooking })} label={L("يسمح بالحجز بالصوت", "Allow booking by voice")} />
            <Switch checked={s.chat.allowBillRequest} onChange={(allowBillRequest) => sub("chat", { allowBillRequest })} label={L("يسمح بطلب الحساب", "Allow bill requests")} />
            <Switch checked={s.chat.storeTranscripts} onChange={(storeTranscripts) => sub("chat", { storeTranscripts })} label={L("احفظ نص المحادثة (من غير صوت)", "Keep transcripts (text only)")} />
            <Switch checked={s.chat.guestTranscripts} onChange={(guestTranscripts) => sub("chat", { guestTranscripts })} label={L("احفظ نص محادثات الضيوف", "Keep guests' transcripts")} description={L("مقفول افتراضيًا: من غيره بنسجل عدد الجمل والطلبات بس", "Off by default: otherwise only counts and intents are logged")} />
            <Switch checked={s.chat.storeAudio} onChange={(storeAudio) => sub("chat", { storeAudio })} label={L("احفظ الصوت", "Keep audio")} description={L("مقفول دايمًا في الجلسات — قاعدة البيانات بترفضه", "Always off for sessions — the database refuses it")} disabled />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label={L("مدة حفظ النص (يوم)", "Transcript retention (days)")} type="number" value={s.chat.transcriptRetentionDays} onChange={(e) => sub("chat", { transcriptRetentionDays: num(e.target.value, 1, 365) })} />
              <Input label={L("سكوت = خلص (مللي ثانية)", "Silence ends turn (ms)")} type="number" value={s.chat.silenceTimeoutMs} onChange={(e) => sub("chat", { silenceTimeoutMs: num(e.target.value, 600, 6000) })} />
              <Input label={L("أقصى استماع (ثانية)", "Max listening (s)")} type="number" value={s.chat.maxListenSec} onChange={(e) => sub("chat", { maxListenSec: num(e.target.value, 5, 60) })} />
              <Input label={L("أقصى طول للرد المسموع", "Max spoken reply (chars)")} type="number" value={s.chat.spokenReplyMaxChars} onChange={(e) => sub("chat", { spokenReplyMaxChars: num(e.target.value, 80, 600) })} />
              <Input label={L("كلمة التنبيه (اختياري)", "Wake word (optional)")} placeholder={L("يا سفرة", "hey sufra")} value={s.chat.wakeWord} onChange={(e) => sub("chat", { wakeWord: e.target.value.slice(0, 24) })} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Users />} title={L("صوت الموظفين", "Staff voice")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.staff.dictationEnabled} onChange={(dictationEnabled) => sub("staff", { dictationEnabled })} label={L("إملاء الطلب للجرسون", "Order dictation for waiters")} />
            <Switch checked disabled onChange={() => undefined} label={L("مراجعة قبل الإرسال", "Review before sending")} description={L("إجباري دايمًا", "Always required")} />
            <Switch checked={s.staff.dictationSendToKitchen} onChange={(dictationSendToKitchen) => sub("staff", { dictationSendToKitchen })} label={L("زرار «أكّد وابعت للمطبخ»", "“Confirm & send to kitchen” button")} />
            <Switch checked={s.staff.notesEnabled} onChange={(notesEnabled) => sub("staff", { notesEnabled })} label={L("ملاحظات المدير الصوتية", "Manager voice notes")} />
            <Input label={L("أقصى مدة للملاحظة (ثانية)", "Max note length (s)")} type="number" value={s.staff.notesMaxSec} onChange={(e) => sub("staff", { notesMaxSec: num(e.target.value, 10, 300) })} />
            <Switch checked={s.staff.notesKeepAudio} onChange={(notesKeepAudio) => sub("staff", { notesKeepAudio })} label={L("احفظ صوت الملاحظة كمان", "Keep the note's audio too")} description={L("في مخزن خاص، بيتسمع بلينك مؤقت وبيتمسح لوحده", "Private storage, played through a temporary link, deleted automatically")} />
            <Input label={L("امسح الصوت بعد (يوم)", "Delete audio after (days)")} type="number" disabled={!s.staff.notesKeepAudio} value={s.staff.notesAudioRetentionDays} onChange={(e) => sub("staff", { notesAudioRetentionDays: num(e.target.value, 1, 90) })} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={<BellRing />} title={L("تنبيهات المطبخ", "Kitchen alerts")} />
          <div className="grid gap-3 p-4">
            <Switch checked={s.staff.kitchenAlerts} onChange={(kitchenAlerts) => sub("staff", { kitchenAlerts })} label={L("اتكلم لما تذكرة تتأخر أو تيجي زحمة", "Speak when a ticket is late or a rush starts")} />
            <Switch checked={s.staff.alertChime} onChange={(alertChime) => sub("staff", { alertChime })} label={L("نغمة قبل التنبيه", "Chime before the alert")} />
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label={L("متأخرة بعد (دقيقة)", "Late after (min)")} type="number" value={s.staff.lateMin} onChange={(e) => sub("staff", { lateMin: num(e.target.value, 3, 120) })} />
              <Input label={L("كرر كل (دقيقة)", "Repeat every (min)")} type="number" value={s.staff.repeatMin} onChange={(e) => sub("staff", { repeatMin: num(e.target.value, 1, 60) })} />
              <Input label={L("زحمة من (تذكرة/١٠ دقايق)", "Rush from (tickets/10 min)")} type="number" value={s.staff.rushThreshold} onChange={(e) => sub("staff", { rushThreshold: num(e.target.value, 2, 100) })} />
              <Input label={L("ساعات هادية من", "Quiet from")} type="time" value={s.staff.quietFrom} onChange={(e) => sub("staff", { quietFrom: e.target.value })} />
              <Input label={L("لحد", "Until")} type="time" value={s.staff.quietTo} onChange={(e) => sub("staff", { quietTo: e.target.value })} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Mic />} title={L("كلمات مختصرة", "Spoken shortcuts")} subtitle={L("«واحد سبيشال» = صنف معين", "“one special” = a specific dish")} />
          <div className="grid gap-3 p-4">
            {s.staff.aliases.map((a, i) => (
              <div key={i} className="flex items-center gap-2 text-[14px]">
                <span className="font-semibold">«{a.say}»</span>→<span className="flex-1">{items.find((x) => x.id === a.itemId)?.name[lang] ?? "—"}</span>
                <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label={L("امسح", "Delete")} onClick={() => sub("staff", { aliases: s.staff.aliases.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <Input aria-label={L("الكلمة", "Phrase")} placeholder={L("الكلمة", "Phrase")} value={alias.say} onChange={(e) => setAlias({ ...alias, say: e.target.value.slice(0, 30) })} />
              <Select size="sm" aria-label={L("الصنف", "Dish")} value={alias.itemId} onChange={(e) => setAlias({ ...alias, itemId: e.target.value })} options={[{ value: "", label: L("اختار صنف", "Pick a dish") }, ...items.map((i) => ({ value: i.id, label: i.name[lang] || i.name.ar }))]} />
              <Button
                size="sm"
                variant="outline"
                disabled={!alias.say.trim() || !alias.itemId || !can("menu.edit")}
                onClick={() => {
                  sub("staff", { aliases: [...s.staff.aliases, { say: alias.say.trim(), itemId: alias.itemId }].slice(0, 50) });
                  setAlias({ say: "", itemId: "" });
                }}
              >
                {L("ضيف", "Add")}
              </Button>
            </div>
          </div>
        </Card>
      </fieldset>
    </div>
  );
}
