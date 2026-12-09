/**
 * اعدادات التشغيل > الصالة (Saqr 2026-11-29): نظام الصالة (خدمة ذاتية، شبه ذاتية، خدمة كاملة)، أجهزة الاستدعاء (بيجر)،
 * شاشة الاستدعاء (كيو)، الاستدعاء من غير بيجر (QR على الفاتورة: شاشة الزبون والاستطلاع والمكافأة)، وشكل الصالة (اتنقل من الحسابات).
 */
import { Head, HelpLabel } from "../Help";
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, ExternalLink, LayoutGrid, MonitorPlay, Plus, QrCode, Sparkles, Trash2, Upload, Utensils } from "lucide-react";
import { useSession } from "@/auth/session";
import type { HallSetup, HallSystem, PrintSetup } from "@/data/types";
import { Button, Card, Dialog, IconButton, Input, Segmented, Select, Skeleton, Switch, Textarea, buttonClass, useToast } from "@/ui";
import { useRepo } from "@/data/hooks";
import { cn } from "@/lib/cn";
import { isVideo, MAX_MB, removeHallMedia, uploadHallMedia } from "./media";
import { DEFAULT_HALL, HALL_LABEL } from "./setup";

const FloorPage = lazy(() => import("@/modules/floor/FloorPage"));

const ABOUT: Record<HallSystem, string> = {
  self: "مفيش ويتر ولا ترابيزات بأرقام. الزبون بيطلب ويدفع عند الكاشير وبيستلم بنفسه، بالبيجر أو شاشة الاستدعاء أو الـ QR على موبايله.",
  semi: "الزبون بيطلب ويدفع عند الكاشير من غير ترابيزة. الويتر بيحدد مكان الزبون على شكل الصالة من شاشته، وبيتبلغ من الباس لما الطلب يجهز علشان ينزله.",
  full: "هوست وكابتن أوردر وويتر ومساعد ويتر وخدمات. الطلب بيتسجل على ترابيزة، والويتر بيدخل طلبات الصالة من شاشته، والطباعة من الكاشير بس.",
};

type Props = { hall: HallSetup; save: (p: Partial<PrintSetup>) => Promise<unknown>; readOnly: boolean };

export default function HallSettings({ hall, save, readOnly }: Props) {
  const { can } = useSession();
  const { toast } = useToast();
  const set = (p: Partial<HallSetup>) => !readOnly && void save({ hall: { ...hall, ...p } });
  // نظام واحد بس، وبتأكيد قبل التغيير وتنبيه بعده (Saqr 2026-12-02)
  const [nextSystem, setNextSystem] = useState<HallSystem | null>(null);
  const mode = selfModeOf(hall);
  const [nextMode, setNextMode] = useState<SelfMode | null>(null);
  const applySystem = () => {
    if (!nextSystem) return;
    const from = HALL_LABEL[hall.system];
    set({ system: nextSystem });
    toast({ title: `تم تغيير نظام العمل في الصالة من «${from}» إلى «${HALL_LABEL[nextSystem]}»`, tone: "success" });
    setNextSystem(null);
  };
  const applyMode = () => {
    if (!nextMode) return;
    set({ pagers: { ...hall.pagers, on: nextMode === "pager" }, queue: { ...hall.queue, on: nextMode === "queue" }, qr: { ...hall.qr, on: nextMode === "qr" } });
    toast({ title: `تم تغيير طريقة الاستدعاء من «${mode ? SELF_MODE_LABEL[mode] : "من غير"}» إلى «${SELF_MODE_LABEL[nextMode]}»`, tone: "success" });
    setNextMode(null);
  };
  return (
    <div className="grid gap-5">
      <Card className="grid gap-3 p-4">
        <Head icon={<Utensils />} title="نظام الصالة" help="نظام واحد بس للفرع. الشاشات اللي في قائمة التشغيل بتتغير حسبه" />
        <Segmented label="نظام الصالة" value={hall.system} onChange={(system) => !readOnly && system !== hall.system && setNextSystem(system)} options={(["self", "semi", "full"] as HallSystem[]).map((v) => ({ value: v, label: HALL_LABEL[v] }))} />
        <p className="text-[13px] text-muted">{ABOUT[hall.system]}</p>
      </Card>

      {hall.system === "self" ? (
        <>
          <Card className="grid gap-3 p-4">
            <Head icon={<BellRing />} title="طريقة استدعاء الزبون" help="طريقة واحدة بس في الخدمة الذاتية" />
            <Segmented label="طريقة الاستدعاء" value={mode ?? ("" as SelfMode)} onChange={(m) => !readOnly && m !== mode && setNextMode(m)} options={(["pager", "queue", "qr"] as SelfMode[]).map((v) => ({ value: v, label: SELF_MODE_LABEL[v] }))} />
            {!mode ? <p className="text-[13px] text-warn">لسه ما اخترتش طريقة.</p> : null}
          </Card>
          {mode === "pager" ? <Pagers hall={hall} set={set} readOnly={readOnly} /> : null}
          {mode === "queue" ? <Queue hall={hall} set={set} readOnly={readOnly} /> : null}
          {mode === "qr" ? <QrCall hall={hall} set={set} readOnly={readOnly} /> : null}
        </>
      ) : (
        <Card className="grid gap-2 p-4">
          <Head icon={<Utensils />} title="شاشات الصالة" help="بتظهر في قائمة التشغيل للأدوار اللي ليها صلاحيتها (المستخدمين > الأدوار)" />
          <ul className="grid gap-1 text-[13px] text-muted">
            <li>• <b className="text-text">شاشة الويتر</b>: {hall.system === "semi" ? "يحدد مكان الزبون على شكل الصالة، ويوصله نداء الباس لما الطلب يجهز." : "طلبات الترابيزات وشيك كل ترابيزة ووقت التجهيز، ونداء الباس لما الطلب يجهز."}</li>
            {hall.system === "full" ? <li>• <b className="text-text">شاشة الهوست</b>: الترابيزات وحالتها والحجوزات والنداءات.</li> : null}
            <li>• <b className="text-text">شاشة الخدمات</b>: نداءات الترابيزات والمرافق، والمهام الدورية.</li>
            {hall.system === "full" ? <li>• الطباعة من الكاشير بس، لمين معاه صلاحية «طباعة الشيك والفاتورة».</li> : null}
          </ul>
        </Card>
      )}

      <Facilities hall={hall} set={set} readOnly={readOnly} />

      <Card className="grid gap-3 p-4">
        <Head icon={<LayoutGrid />} title="شكل الصالة" help="الترابيزات وأماكنها وأرقامها (اتنقل هنا من الحسابات)" />
        {can("floor.edit") ? (
          <Suspense fallback={<Skeleton className="h-64" />}><FloorPage embedded initialMode="design" /></Suspense>
        ) : (
          <p className="text-[13px] text-muted">الدور بتاعك مالوش صلاحية تعديل شكل الصالة.</p>
        )}
      </Card>
      <Dialog open={!!nextSystem} onClose={() => setNextSystem(null)} size="sm" title="تغيير نظام الصالة"
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setNextSystem(null)}>رجوع</Button><Button variant="brass" onClick={applySystem}>غيّر النظام</Button></div>}>
        <p className="text-[15px]">هيتغير نظام العمل في الصالة من <b>«{HALL_LABEL[hall.system]}»</b> إلى <b>«{nextSystem ? HALL_LABEL[nextSystem] : ""}»</b>.</p>
        <p className="mt-2 text-[13px] text-muted">الشاشات اللي في قائمة التشغيل هتتغير على كل الأجهزة في الفرع.</p>
      </Dialog>
      <Dialog open={!!nextMode} onClose={() => setNextMode(null)} size="sm" title="تغيير طريقة الاستدعاء"
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setNextMode(null)}>رجوع</Button><Button variant="brass" onClick={applyMode}>غيّر</Button></div>}>
        <p className="text-[15px]">هتتغير طريقة استدعاء الزبون من <b>«{mode ? SELF_MODE_LABEL[mode] : "من غير"}»</b> إلى <b>«{nextMode ? SELF_MODE_LABEL[nextMode] : ""}»</b>، والطريقة القديمة هتتقفل.</p>
      </Dialog>
    </div>
  );
}

type SelfMode = "pager" | "queue" | "qr";
const SELF_MODE_LABEL: Record<SelfMode, string> = { pager: "أجهزة بيجر", queue: "شاشة استدعاء", qr: "QR على الفاتورة" };
/** the one self-service call method that is on (older setups may have several: the first wins) */
export function selfModeOf(h: HallSetup): SelfMode | null {
  return h.pagers.on ? "pager" : h.queue.on ? "queue" : h.qr.on ? "qr" : null;
}

type PartProps = { hall: HallSetup; set: (p: Partial<HallSetup>) => false | void; readOnly: boolean };

/** أرقام أجهزة الاستدعاء: "1-20" أو أرقام بفواصل */
export function parsePagers(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\s,،]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      for (let n = Math.min(a, b); n <= Math.max(a, b) && out.length < 300; n++) out.push(String(n));
    } else out.push(part.slice(0, 12));
  }
  return [...new Set(out)];
}

function Pagers({ hall, set, readOnly }: PartProps) {
  const nums = hall.pagers.numbers;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const put = (numbers: string[]) => set({ pagers: { ...hall.pagers, numbers: [...new Set(numbers)].sort((a, b) => a.localeCompare(b, "en", { numeric: true })).slice(0, 300) } });
  const add = () => {
    const a = Number(from);
    const b = to ? Number(to) : a;
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) return;
    put([...nums, ...parsePagers(`${a}-${b}`)]);
    setFrom("");
    setTo("");
  };
  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<BellRing />} title="أجهزة الاستدعاء (بيجر)" help="الكاشير بيختار رقم الجهاز لطلب الصالة، والرقم بيظهر على طلبية المطبخ وشاشة الباس" />
      {hall.pagers.on ? (
        <>
          {readOnly ? null : (
            <div className="flex flex-wrap items-end gap-2">
              <Input label="من رقم" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, "").slice(0, 4))} className="w-28" onKeyDown={(e) => e.key === "Enter" && add()} />
              <Input label="لحد رقم (اختياري)" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, "").slice(0, 4))} className="w-36" onKeyDown={(e) => e.key === "Enter" && add()} />
              <Button icon={<Plus />} disabled={!from} onClick={add}>ضيف</Button>
              {nums.length ? <Button variant="ghost" icon={<Trash2 />} onClick={() => put([])}>امسح الكل</Button> : null}
            </div>
          )}
          {nums.length ? (
            <div className="flex flex-wrap gap-1.5" aria-label="أرقام الأجهزة">
              {nums.map((n) => (
                <span key={n} className="inline-flex h-9 items-center gap-1 rounded-lg border border-line bg-surface-2 ps-3 pe-1 text-[15px] font-bold num">
                  {n}
                  {readOnly ? null : <button type="button" aria-label={`شيل جهاز ${n}`} onClick={() => put(nums.filter((x) => x !== n))} className="grid size-7 place-items-center rounded-md text-muted hover:bg-danger-soft hover:text-danger">×</button>}
                </span>
              ))}
            </div>
          ) : null}
          <p className="text-[12.5px] text-muted">{nums.length ? `${nums.length} جهاز.` : "لسه مفيش أجهزة. اكتب أول رقم وآخر رقم ودوس «ضيف»، أو رقم واحد بس."} الجهاز بيفضل محجوز لحد ما الطلب يتسلم.</p>
        </>
      ) : null}
    </Card>
  );
}

function Queue({ hall, set, readOnly }: PartProps) {
  const q = hall.queue;
  const put = (p: Partial<HallSetup["queue"]>) => set({ queue: { ...q, ...p } });
  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<MonitorPlay />} title="شاشة الاستدعاء (كيو)" help="شاشة سمارت بتعرض أرقام الطلبات اللي بتتحضر واللي جاهزة للاستلام، بصوت" action={q.on ? <Link to="/queue" target="_blank"><Button size="sm" variant="outline" icon={<ExternalLink />}>افتح الشاشة</Button></Link> : null} />
      {q.on ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="عنوان الشاشة" defaultValue={q.title} disabled={readOnly} onBlur={(e) => e.target.value !== q.title && put({ title: e.target.value })} />
            <Select label="الصوت" value={q.sound} disabled={readOnly} onChange={(e) => put({ sound: e.target.value as HallSetup["queue"]["sound"] })} options={[{ value: "bell", label: "جرس" }, { value: "chime", label: "نغمة" }, { value: "none", label: "من غير صوت" }]} />
            <Select label="الشكل" value={q.theme} disabled={readOnly} onChange={(e) => put({ theme: e.target.value as HallSetup["queue"]["theme"] })} options={[{ value: "dark", label: "غامق" }, { value: "light", label: "فاتح" }]} />
          </div>
          <Textarea label="معلومات المطعم (تحت الشاشة)" defaultValue={q.info} disabled={readOnly} rows={2} onBlur={(e) => e.target.value !== q.info && put({ info: e.target.value })} />
          <QueueMedia q={q} put={put} readOnly={readOnly} />
        </>
      ) : null}
    </Card>
  );
}

function QueueMedia({ q, put, readOnly }: { q: HallSetup["queue"]; put: (p: Partial<HallSetup["queue"]>) => void; readOnly: boolean }) {
  const repo = useRepo();
  const { restaurant } = useSession();
  const { toast } = useToast();
  const [busy, setBusy] = useState(0);
  const [link, setLink] = useState("");
  const list = q.images;
  const upload = async (files: FileList | null) => {
    if (!files?.length || !restaurant) return;
    const got: string[] = [];
    setBusy(files.length);
    for (const f of Array.from(files).slice(0, 20)) {
      const r = await uploadHallMedia(repo, restaurant.id, f);
      if ("url" in r) got.push(r.url);
      else toast({ title: `${f.name}: ${r.error}`, tone: "warn" });
      setBusy((n) => n - 1);
    }
    if (got.length) put({ images: [...list, ...got].slice(0, 30) });
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    put({ images: next });
  };
  const remove = (url: string) => {
    put({ images: list.filter((x) => x !== url) });
    void removeHallMedia(repo, url);
  };
  return (
    <div className="grid gap-3 rounded-xl border border-line p-3">
      <p className="text-[14px] font-bold">صور وفيديوهات الوجبات</p>
      {list.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
          {list.map((src, i) => (
            <li key={src} className="grid gap-1 rounded-xl border border-line bg-surface-2 p-1.5">
              <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
                {isVideo(src) ? <video src={src} muted playsInline preload="metadata" className="size-full object-cover" /> : <img src={src} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />}
                {isVideo(src) ? <span className="absolute start-1 top-1 rounded bg-black/70 px-1.5 text-[11px] font-bold text-white">فيديو</span> : null}
                <span className="absolute end-1 top-1 rounded bg-black/70 px-1.5 text-[11px] font-bold text-white num">{i + 1}</span>
              </div>
              {readOnly ? null : (
                <div className="flex items-center justify-between">
                  <IconButton size="sm" label="قبلها" disabled={i === 0} onClick={() => move(i, -1)}>→</IconButton>
                  <IconButton size="sm" label="امسح" onClick={() => remove(src)}><Trash2 /></IconButton>
                  <IconButton size="sm" label="بعدها" disabled={i === list.length - 1} onClick={() => move(i, 1)}>←</IconButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-[13px] text-muted">لسه مفيش صور أو فيديوهات.</p>}
      {readOnly ? null : (
        <div className="flex flex-wrap items-end gap-2">
          <label className={cn(buttonClass("brass", "md"), "cursor-pointer")}>
            <Upload className="size-4" /> {busy ? `بيترفع… (${busy})` : "ارفع صور أو فيديو من الجهاز"}
            <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" multiple className="sr-only" disabled={!!busy} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
          </label>
          <Input label="أو لينك" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} className="min-w-48 flex-1" />
          <Button variant="outline" icon={<Plus />} disabled={!/^https?:\/\//.test(link.trim())} onClick={() => (put({ images: [...list, link.trim()].slice(0, 30) }), setLink(""))}>ضيف</Button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Segmented label="مكانها على الشاشة" value={q.mediaAt ?? "end"} onChange={(v) => !readOnly && put({ mediaAt: v })}
          options={[{ value: "start", label: "يمين" }, { value: "end", label: "شمال" }, { value: "top", label: "فوق" }, { value: "bottom", label: "تحت" }]} />
        <Segmented label="حجمها" value={q.mediaSize ?? "m"} onChange={(v) => !readOnly && put({ mediaSize: v })}
          options={[{ value: "s", label: "صغير" }, { value: "m", label: "وسط" }, { value: "l", label: "كبير" }]} />
      </div>
      <p className="text-[12.5px] text-muted">الصور بتتغير كل 7 ثواني، والفيديو بيشتغل من غير صوت لحد ما يخلص. الفيديو لحد {MAX_MB} ميجا.</p>
    </div>
  );
}

function QrCall({ hall, set, readOnly }: PartProps) {
  const q = hall.qr;
  const put = (p: Partial<HallSetup["qr"]>) => set({ qr: { ...q, ...p } });
  const questions = [0, 1, 2].map((i) => q.survey.questions[i] ?? DEFAULT_HALL.qr.survey.questions[i]);
  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<QrCode />} title="الاستدعاء من غير بيجر (QR)" help="QR على فاتورة طلب الصالة. الزبون بيفتحه، فتظهر على موبايله شاشة فيها طلبه ومراحله، وبتستدعيه لما يجهز" />
      {q.on ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="عنوان الشاشة" defaultValue={q.title} disabled={readOnly} onBlur={(e) => e.target.value !== q.title && put({ title: e.target.value })} />
            <Input label="رسالة الترحيب" defaultValue={q.welcome} disabled={readOnly} onBlur={(e) => e.target.value !== q.welcome && put({ welcome: e.target.value })} />
          </div>
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <Switch label="استطلاع رأي بعد الاستلام (اختياري للزبون)" checked={q.survey.on} disabled={readOnly} onChange={(on) => put({ survey: { ...q.survey, on } })} />
            {q.survey.on ? questions.map((v, i) => (
              <Input key={i} label={`السؤال ${i + 1}`} defaultValue={v} disabled={readOnly} hint={i === 0 ? "كل سؤال إجابته من 1 لـ 5 نجوم" : undefined}
                onBlur={(e) => { const next = [...questions]; next[i] = e.target.value.trim() || v; put({ survey: { ...q.survey, questions: next } }); }} />
            )) : null}
          </div>
          <Input label="لينك تقييم جوجل" dir="ltr" placeholder="https://g.page/r/..." defaultValue={q.googleUrl} disabled={readOnly} onBlur={(e) => e.target.value.trim() !== q.googleUrl && put({ googleUrl: e.target.value.trim() })}
            hint="زر التقييم بيظهر بعد الاستطلاع، ومن غير مكافأة (جوجل بتمنع المكافأة على التقييم)" />
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <Switch label={<HelpLabel label="مكافأة على الاستطلاع" help="كود خصم للطلب الجاي، بيتستخدم مرة واحدة من الكاشير" />} checked={q.reward.on} disabled={readOnly} onChange={(on) => put({ reward: { ...q.reward, on } })} />
            {q.reward.on ? (
              <div className="grid gap-3 sm:grid-cols-4">
                <Select label="النوع" value={q.reward.kind} disabled={readOnly} onChange={(e) => put({ reward: { ...q.reward, kind: e.target.value as "pct" | "amount" } })} options={[{ value: "pct", label: "نسبة %" }, { value: "amount", label: "مبلغ" }]} />
                <Input label={q.reward.kind === "pct" ? "النسبة %" : "المبلغ"} inputMode="decimal" defaultValue={String(q.reward.value)} disabled={readOnly} onBlur={(e) => { const v = Math.max(0, Number(e.target.value) || 0); if (v !== q.reward.value) put({ reward: { ...q.reward, value: q.reward.kind === "pct" ? Math.min(100, v) : v } }); }} />
                <Input label="صلاحية (يوم)" inputMode="numeric" defaultValue={String(q.reward.days)} disabled={readOnly} onBlur={(e) => { const v = Math.max(1, Math.round(Number(e.target.value) || 30)); if (v !== q.reward.days) put({ reward: { ...q.reward, days: v } }); }} />
                <Input label="وصف للزبون" defaultValue={q.reward.note} disabled={readOnly} onBlur={(e) => e.target.value !== q.reward.note && put({ reward: { ...q.reward, note: e.target.value } })} />
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </Card>
  );
}

function Facilities({ hall, set, readOnly }: PartProps) {
  const [text, setText] = useState(hall.facilities.join("، "));
  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<Sparkles />} title="المرافق" help="أماكن غير الترابيزات الويتر يقدر ينادي الخدمات ليها" />
      <Input label="المرافق" value={text} disabled={readOnly} onChange={(e) => setText(e.target.value)} hint="اكتبها بفواصل، زي: الحمامات، منطقة الأطفال، المدخل"
        onBlur={() => set({ facilities: [...new Set(text.split(/[,،\n]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 30) })} />
    </Card>
  );
}

