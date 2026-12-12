/**
 * H1 — public application wizard: /join (pick a type, resume by code) and /join/:kind (the steps). Guest layout, no
 * sign-in. Autosaves every change (H1.8); the resume code works on any device where the application is mirrored
 * (/api/partners, when the owner set it up). Spec: docs/spec/partners-trust.md §H1.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Copy, FileUp, LocateFixed, MapPin, Plus, Send, ShieldCheck, Trash2 } from "lucide-react";
import type { BankDetails, DocSlot, PartnerApplication, PartnerKind, PartnerVehicle, VehicleType } from "@/data/partnerTypes";
import { PARTNER_KINDS } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { Button, Card, Input, OtpInput, Select, Textarea, useToast } from "@/ui";
import { Mark } from "@/shell/Logo";
import { GuestToggles } from "@/modules/guest/ui/bits";
import { cn } from "@/lib/cn";
import { major } from "@/lib/money";
import { getState, hydrate, isHydrated, usePartnersState } from "./store";
import { EXPIRING_SLOTS, KIND_BLURB, KIND_LABEL, SLOT_LABEL } from "./policy";
import { DRIVER_QUIZ, GOVERNORATES, inEgypt, needsChilled, plateOk, STEP_LABEL, stepsFor, SUPPLY_CATEGORIES, VEHICLE_LABEL, vehicleTypesFor, suggestKind, type StepId } from "./checklist";
import { accountOk, completion, hashAccount, maskAccount, stepProblems } from "./checks";
import { acceptTerms, adoptApplication, cooldownUntil, DEMO_OTP, newApplication, putDocument, resumeWithPhone, saveApplication, submitApplication, takeQuiz, verifyOtp } from "./service";
import { useRepo } from "@/data/hooks";
import { connectPartners } from "./connect";
import { fromRows } from "./rows";
import { DOC_ACCEPT, fileProblem, mirrorApplication, resumeFromServer, uploadDoc, storageMode, type StorageMode } from "./docs";
import { portalAuthMode, sendCode, toE164, verifyPhone, type PortalAuthMode } from "./portalAuth";
import { useNow, useRun } from "./hooks";
import { KIND_ICON, StatusBadge, fmtDateTime } from "./ui";

const CURRENT = "sufra.partners.join.current";
const remember = (id: string | null) => { try { if (id) localStorage.setItem(CURRENT, id); else localStorage.removeItem(CURRENT); } catch { /* private mode */ } };
const recall = () => { try { return localStorage.getItem(CURRENT); } catch { return null; } };

function Chrome({ children }: { children: ReactNode }) {
  const { L } = useT();
  return (
    <div className="min-h-dvh bg-surface-2">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <Link to="/join" className="flex items-center gap-2 font-bold"><Mark className="size-8" /> {L("انضم لسُفرة", "Join Sufra")}</Link>
          <span className="ms-auto"><GuestToggles /></span>
        </div>
      </header>
      <main className="mx-auto grid max-w-3xl gap-5 px-4 py-6">{children}</main>
    </div>
  );
}

export default function JoinPage() {
  const { kind } = useParams();
  const k = PARTNER_KINDS.includes(kind as PartnerKind) ? (kind as PartnerKind) : null;
  const repo = useRepo();
  // a "?resume=CODE" link opens the resume card (code prefilled): the mobile + SMS code are still asked
  const [sp] = useSearchParams();
  const resumeLink = !!sp.get("resume");
  // local demo: drafts live in IndexedDB like everything else · cloud: the applicant is anonymous (RLS shows nothing),
  // so the draft stays in memory and is saved through /api/partners (mirrorApplication) with its resume code
  const [ready, setReady] = useState(() => repo.kind !== "local" || isHydrated());
  useEffect(() => {
    let live = true;
    if (repo.kind === "local") void connectPartners(repo).then(() => live && setReady(true));
    else if (!isHydrated()) hydrate(fromRows([]));
    return () => { live = false; };
  }, [repo]);
  return <Chrome>{!ready ? <div className="h-40 animate-pulse rounded-2xl bg-surface" /> : k && !resumeLink ? <Wizard kind={k} /> : <Picker />}</Chrome>;
}

/* ───────── pick a type / resume ───────── */

function Picker() {
  const { L, loc } = useT();
  const nav = useNavigate();
  const policy = usePartnersState((s) => s.policy);
  const [text, setText] = useState("");
  const guess = text.trim().length > 3 ? suggestKind(text) : null;
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-[26px] font-extrabold">{L("اشتغل مع سُفرة", "Work with Sufra")}</h1>
        <p className="text-muted">{L("قدّم في دقايق. بنراجع الطلب ونرد عليك بسرعة، وتقدر تكمّل في أي وقت بكود.", "Apply in minutes. We review quickly and you can resume any time with a code.")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {PARTNER_KINDS.map((x) => (
          <button key={x} type="button" disabled={!policy.kinds[x].apply.enabled} onClick={() => { remember(null); nav(`/join/${x}`); }} className={cn("grid gap-1.5 rounded-2xl border bg-surface p-4 text-start shadow-sf-sm transition hover:border-primary disabled:opacity-50", guess === x ? "border-primary ring-2 ring-primary/30" : "border-line")}>
            <span className="flex items-center gap-2 text-[17px] font-bold"><span className="grid size-9 place-items-center rounded-xl bg-primary-soft text-primary [&_svg]:size-5">{KIND_ICON[x]}</span>{loc(KIND_LABEL[x])}</span>
            <span className="text-[13.5px] text-muted">{loc(KIND_BLURB[x])}</span>
            {!policy.kinds[x].apply.enabled ? <span className="text-[12.5px] text-warn">{L("التقديم مقفول دلوقتي", "Closed for now")}</span> : null}
          </button>
        ))}
      </div>
      <Card className="grid gap-3 p-4">
        <Input label={L("مش متأكد؟ اكتب بتعمل إيه", "Not sure? Say what you do")} placeholder={L("مثلاً: عندي عربية نص نقل", "e.g. I have a pickup truck")} value={text} onChange={(e) => setText(e.target.value)} hint={guess ? L(`الأقرب ليك: ${KIND_LABEL[guess].ar}`, `Closest: ${KIND_LABEL[guess].en}`) : undefined} />
      </Card>
      <ResumeCard />
    </>
  );
}

/**
 * Resume by code: the resume code + the mobile on the application + an SMS code to that mobile.
 *   local demo → the demo code (DEMO_OTP) · cloud with SMS → Supabase phone OTP, then /api/partners "resume"
 *   cloud without SMS → "needs owner setup: SMS_PROVIDER_KEY" (the draft stays on the device that started it)
 */
function ResumeCard() {
  const { L } = useT();
  const nav = useNavigate();
  const repo = useRepo();
  const [sp] = useSearchParams();
  const [mode, setMode] = useState<PortalAuthMode | null>(null);
  const [code, setCode] = useState(() => (sp.get("resume") ?? "").toUpperCase());
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void portalAuthMode(repo).then((m) => live && setMode(m));
    return () => { live = false; };
  }, [repo]);
  const open = (id: string, kind: PartnerKind) => { remember(id); nav(`/join/${kind}`); };
  const notFound = L("الكود أو الرقم مش مطابقين، أو الطلب انتهى", "Code or mobile do not match, or the draft expired");
  const send = async () => {
    setErr(null);
    if (!/^[A-Z0-9]{8}$/.test(code.trim())) return setErr(L("اكتب كود الاستكمال (8 حروف وأرقام)", "Enter the 8-character resume code"));
    if (!toE164(phone)) return setErr(L("رقم موبايل مصري صحيح", "A valid Egyptian mobile"));
    if (mode?.kind !== "otp") return setSentTo(phone);
    setBusy(true);
    try { setSentTo(await sendCode(repo, phone)); } catch { setErr(L("مقدرناش نبعت الكود، جرّب تاني", "Could not send the code, try again")); } finally { setBusy(false); }
  };
  const confirm = async () => {
    setErr(null);
    if (mode?.kind !== "otp") {
      const a = resumeWithPhone(code, phone, otp);
      return a ? open(a.id, a.kind) : setErr(notFound);
    }
    setBusy(true);
    try {
      await verifyPhone(repo, sentTo!, otp);
      const r = await resumeFromServer(code, repo);
      if (r.ok) { const a = adoptApplication(r.application); open(a.id, a.kind); }
      else setErr(r.error === "slow_down" ? L("محاولات كتير، استنى شوية", "Too many tries, wait a little") : r.error === "offline" ? L("مفيش اتصال", "No connection") : notFound);
    } catch {
      setErr(L("الكود غلط", "Wrong code"));
    } finally { setBusy(false); }
  };
  return (
    <Card className="grid gap-3 p-4">
      <div className="font-semibold">{L("بدأت قبل كده؟", "Started before?")}</div>
      {mode?.kind === "setup" ? (
        <p className="text-[13px] text-muted">{L("الاستكمال من جهاز تاني محتاج رسايل SMS (needs owner setup: SMS_PROVIDER_KEY). كمّل من نفس الجهاز اللي بدأت عليه.", "Resuming on another device needs SMS (needs owner setup: SMS_PROVIDER_KEY). Continue on the device you started on.")}</p>
      ) : !sentTo ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input aria-label={L("كود الاستكمال", "Resume code")} placeholder="ABCD2345" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setErr(null); }} dir="ltr" />
          <Input aria-label={L("الموبايل اللي في الطلب", "Mobile on the application")} placeholder="01xxxxxxxxx" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setErr(null); }} dir="ltr" />
          <Button disabled={busy || !mode} onClick={() => void send()}>{L("ابعت كود", "Send code")}</Button>
        </div>
      ) : (
        <div className="grid gap-2">
          <div className="flex gap-2">
            <Input aria-label={L("كود الرسالة", "SMS code")} placeholder="000000" inputMode="numeric" value={otp} onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "").slice(0, 6)); setErr(null); }} wrapClassName="flex-1" dir="ltr" />
            <Button disabled={busy || otp.length !== 6} onClick={() => void confirm()}>{L("كمّل", "Resume")}</Button>
          </div>
          {mode?.kind === "demo" ? <p className="text-[12px] text-faint">{L(`نسخة تجريبية: الكود ${DEMO_OTP} (needs owner setup: SMS_PROVIDER_KEY)`, `Demo: the code is ${DEMO_OTP} (needs owner setup: SMS_PROVIDER_KEY)`)}</p> : null}
          <button type="button" className="justify-self-start text-[13px] text-primary" onClick={() => { setSentTo(null); setOtp(""); }}>{L("غيّر الكود أو الرقم", "Change code or mobile")}</button>
        </div>
      )}
      {err ? <p role="alert" className="text-[13px] text-danger">{err}</p> : null}
    </Card>
  );
}

/* ───────── the wizard ───────── */

function Wizard({ kind }: { kind: PartnerKind }) {
  const { L, loc, lang } = useT();
  const nowIso = useNow();
  const run = useRun();
  const policy = usePartnersState((s) => s.policy);
  const [appId, setAppId] = useState<string | null>(() => {
    const id = recall();
    const a = id ? getState().applications.find((x) => x.id === id) : null;
    return a && a.kind === kind ? a.id : null;
  });
  const app = usePartnersState((s) => (appId ? s.applications.find((a) => a.id === appId) ?? null : null));
  const creating = useRef(false);
  useEffect(() => {
    if (appId || creating.current) return;
    creating.current = true;
    const a = run(() => newApplication(kind));
    if (a) { remember(a.id); setAppId(a.id); }
  }, [appId, kind, run]);
  const steps = useMemo(() => stepsFor(kind), [kind]);
  const [i, setI] = useState(0);
  useEffect(() => { if (app && app.step && app.step < steps.length) setI(app.step); }, [app?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!app) return <div className="h-40 animate-pulse rounded-2xl bg-surface" />;
  if (!["draft", "info_requested"].includes(app.status)) return <Done app={app} />;
  const step = steps[i];
  const problems = stepProblems(app, step, policy, nowIso);
  const pct = completion(app, policy, nowIso);
  const save = (patch: Partial<PartnerApplication>, changed: string[] = []) => run(() => saveApplication({ ...getState().applications.find((a) => a.id === app.id)!, ...patch }, changed));
  const go = (n: number) => {
    save({ step: n }, [step]);
    void mirrorApplication(getState().applications.find((a) => a.id === app.id));
    setI(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const info = app.status === "info_requested" ? app.infoRequests.find((r) => !r.answeredAt) : null;
  return (
    <>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-extrabold">{L("طلب انضمام", "Application")} · {loc(KIND_LABEL[kind])}</h1>
          <StatusBadge status={app.status} size="sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <span>{L("مكتمل", "Complete")} <b className="num">{pct}%</b></span>·
          <span>{L("كود الاستكمال", "Resume code")}: <b className="num select-all" dir="ltr">{app.resumeCode}</b></span>
          <button type="button" className="text-primary" onClick={() => void navigator.clipboard?.writeText(app.resumeCode)} aria-label={L("انسخ", "Copy")}><Copy className="size-4" /></button>
          <span>· {L("بيتحفظ تلقائي", "Saves automatically")}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(4, pct)}%` }} /></div>
      </div>
      {info ? <div className="rounded-xl bg-warn-soft px-4 py-3 text-[14px]"><b>{L("مطلوب منك:", "We need:")}</b> {info.message}</div> : null}
      <nav aria-label={L("الخطوات", "Steps")} className="flex gap-1.5 overflow-x-auto pb-1">
        {steps.map((st, n) => {
          const ok = st !== "review" && stepProblems(app, st, policy, nowIso).length === 0;
          return (
            <button key={st} type="button" onClick={() => go(n)} aria-current={n === i ? "step" : undefined} className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold", n === i ? "border-primary bg-primary text-primary-ink" : ok ? "border-ok/40 bg-ok-soft text-ok" : "border-line bg-surface text-muted")}>
              {ok && n !== i ? <Check className="size-3.5" /> : <span className="num">{n + 1}</span>} {loc(STEP_LABEL[st])}
            </button>
          );
        })}
      </nav>
      <Card className="grid gap-4 p-4 sm:p-5">
        {step === "profile" ? <ProfileStep app={app} save={save} /> : null}
        {step === "catalog" ? <CatalogStep app={app} save={save} /> : null}
        {step === "fleet" ? <FleetStep app={app} save={save} /> : null}
        {step === "areas" ? <AreasStep app={app} save={save} /> : null}
        {step === "documents" ? <DocsStep app={app} /> : null}
        {step === "quiz" ? <QuizStep app={app} /> : null}
        {step === "bank" ? <BankStep app={app} save={save} /> : null}
        {step === "terms" ? <TermsStep app={app} /> : null}
        {step === "review" ? <ReviewStep app={app} onEdit={(st) => go(steps.indexOf(st))} /> : null}
        {problems.length && step !== "review" ? (
          <ul className="grid gap-1 rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-muted">{problems.map((p, n) => <li key={n}>• {loc(p)}</li>)}</ul>
        ) : null}
      </Card>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" icon={lang === "ar" ? <ArrowRight /> : <ArrowLeft />} disabled={i === 0} onClick={() => go(i - 1)}>{L("رجوع", "Back")}</Button>
        {i < steps.length - 1 ? <Button iconEnd={lang === "ar" ? <ArrowLeft /> : <ArrowRight />} onClick={() => go(i + 1)}>{L("التالي", "Next")}</Button> : null}
      </div>
      <p className="text-center text-[12px] text-faint">{L("آخر حفظ", "Last saved")} {fmtDateTime(app.updatedAt, lang)}</p>
    </>
  );
}

type Save = (patch: Partial<PartnerApplication>, changed?: string[]) => PartnerApplication | undefined;

function ProfileStep({ app, save }: { app: PartnerApplication; save: Save }) {
  const { L, loc } = useT();
  const p = app.profile;
  const set = (patch: Partial<PartnerApplication["profile"]>) => save({ profile: { ...p, ...patch } });
  const driver = app.kind === "driver";
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("البيانات الأساسية", "Basic details")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={driver ? L("الاسم بالكامل (زي البطاقة)", "Full name (as on ID)") : L("الاسم التجاري", "Trade name")} value={p.name} onChange={(e) => set({ name: e.target.value })} autoComplete={driver ? "name" : "organization"} />
        {!driver ? <Input label={L("الاسم القانوني (زي السجل)", "Legal name (as registered)")} value={p.legalName} onChange={(e) => set({ legalName: e.target.value })} /> : null}
        {!driver ? <Input label={L("اسم المسؤول", "Contact person")} value={p.contactName} onChange={(e) => set({ contactName: e.target.value })} autoComplete="name" /> : null}
        <Input label={L("الموبايل", "Mobile")} inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" value={p.phone} onChange={(e) => set({ phone: e.target.value })} autoComplete="tel" />
        <Input label={L("البريد الإلكتروني (اختياري)", "E-mail (optional)")} type="email" dir="ltr" value={p.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" />
        <Select label={L("المحافظة", "Governorate")} value={p.governorate} onChange={(e) => set({ governorate: e.target.value })} options={GOVERNORATES.map((g) => ({ value: g.id, label: loc(g.name) }))} />
        <Input label={L("المدينة / الحي", "City / district")} value={p.city} onChange={(e) => set({ city: e.target.value })} />
        <Input label={L("العنوان", "Address")} value={p.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" />
        {driver ? <Input label={L("الرقم القومي (14 رقم)", "National ID (14 digits)")} inputMode="numeric" dir="ltr" maxLength={14} value={p.nationalId} onChange={(e) => set({ nationalId: e.target.value.replace(/\D/g, "") })} /> : null}
        {!driver ? <Input label={L("رقم التسجيل الضريبي (9 أرقام)", "Tax registration no. (9 digits)")} inputMode="numeric" dir="ltr" maxLength={11} value={p.taxId} onChange={(e) => set({ taxId: e.target.value.replace(/[^\d-]/g, "") })} /> : null}
        {!driver ? <Input label={L("رقم السجل التجاري", "Commercial registry no.")} dir="ltr" value={p.commercialRegistry} onChange={(e) => set({ commercialRegistry: e.target.value })} /> : null}
        <Input label={driver ? L("سنين الخبرة", "Years of experience") : L("سنين في السوق", "Years in business")} type="number" inputMode="numeric" min={0} value={String(p.yearsInBusiness)} onChange={(e) => set({ yearsInBusiness: Math.max(0, Number(e.target.value) || 0) })} />
        {app.kind === "restaurant" ? (
          <>
            <Input label={L("عدد الفروع", "Branches")} type="number" min={1} value={String(p.branches)} onChange={(e) => set({ branches: Math.max(1, Number(e.target.value) || 1) })} />
            <Input label={L("مشترياتك الشهرية المتوقعة (جنيه)", "Expected monthly purchases (EGP)")} inputMode="decimal" value={p.monthlyVolume ? String(p.monthlyVolume / 100_000) : ""} onChange={(e) => set({ monthlyVolume: major(Number(e.target.value) || 0) })} />
          </>
        ) : null}
      </div>
      <Textarea label={L("مراجع أو عملاء حاليين (اختياري)", "References or current clients (optional)")} rows={2} value={p.references} onChange={(e) => set({ references: e.target.value })} />
    </>
  );
}

function CatalogStep({ app, save }: { app: PartnerApplication; save: Save }) {
  const { L, loc } = useT();
  const toggle = (id: string) => save({ categories: app.categories.includes(id) ? app.categories.filter((c) => c !== id) : [...app.categories, id] }, ["categories"]);
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("بتورّد إيه؟", "What do you supply?")}</h2>
      <div className="flex flex-wrap gap-2">
        {SUPPLY_CATEGORIES.map((c) => (
          <button key={c.id} type="button" aria-pressed={app.categories.includes(c.id)} onClick={() => toggle(c.id)} className={cn("h-10 rounded-full border px-4 text-[14px] font-semibold", app.categories.includes(c.id) ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface")}>
            {loc(c.name)} {c.chilled ? "❄" : ""}
          </button>
        ))}
      </div>
      {needsChilled(app.categories) ? <p className="rounded-xl bg-info-soft px-3 py-2 text-[13px] text-info">{L("اخترت أصناف مبرّدة: هنطلب الشهادة الصحية ونسأل عن عربيات التبريد.", "Chilled categories: we'll ask for the health certificate and cold-chain vehicles.")}</p> : null}
    </>
  );
}

function FleetStep({ app, save }: { app: PartnerApplication; save: Save }) {
  const { L, loc } = useT();
  const types = vehicleTypesFor(app.kind);
  const setV = (n: number, patch: Partial<PartnerVehicle>) => save({ vehicles: app.vehicles.map((v, i) => (i === n ? { ...v, ...patch } : v)) });
  const add = () => save({ vehicles: [...app.vehicles, { type: types[0], plate: "", capacityKg: types[0] === "motorbike" ? 20 : 500, chilled: false, licenceExpiresAt: null }] }, ["vehicles"]);
  return (
    <>
      <h2 className="text-[17px] font-bold">{app.kind === "driver" ? L("مركبتك", "Your vehicle") : L("الأسطول", "Your fleet")}</h2>
      {app.vehicles.map((v, n) => (
        <div key={n} className="grid gap-3 rounded-2xl border border-line p-3 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-end">
          <Select label={L("النوع", "Type")} value={v.type} onChange={(e) => setV(n, { type: e.target.value as VehicleType, chilled: e.target.value === "chilled_van" })} options={types.map((t) => ({ value: t, label: loc(VEHICLE_LABEL[t]) }))} />
          <Input label={L("رقم اللوحة", "Plate")} placeholder="ن ب ص 1234" value={v.plate} onChange={(e) => setV(n, { plate: e.target.value })} error={v.plate && v.type !== "bicycle" && !plateOk(v.plate) ? L("مثال: ن ب ص 1234", "e.g. ن ب ص 1234") : undefined} disabled={v.type === "bicycle"} />
          <Input label={L("الحمولة كجم", "Capacity kg")} type="number" min={1} value={String(v.capacityKg)} onChange={(e) => setV(n, { capacityKg: Math.max(1, Number(e.target.value) || 1) })} />
          <Button variant="ghost" icon={<Trash2 />} aria-label={L("احذف", "Remove")} onClick={() => save({ vehicles: app.vehicles.filter((_, i) => i !== n) }, ["vehicles"])} />
          <Input label={L("انتهاء رخصة المركبة", "Vehicle licence expiry")} type="date" value={v.licenceExpiresAt?.slice(0, 10) ?? ""} onChange={(e) => setV(n, { licenceExpiresAt: e.target.value ? `${e.target.value}T00:00:00.000Z` : null })} />
        </div>
      ))}
      <Button variant="secondary" icon={<Plus />} onClick={add}>{L("زوّد مركبة", "Add a vehicle")}</Button>
    </>
  );
}

/** service areas: governorates + optional radius, shown on a schematic map of Egypt (H1.3) */
function AreasStep({ app, save }: { app: PartnerApplication; save: Save }) {
  const { L, loc } = useT();
  const { toast } = useToast();
  const policy = usePartnersState((s) => s.policy);
  const mode = policy.kinds[app.kind].apply.serviceAreaMode;
  const maxR = policy.kinds[app.kind].apply.maxServiceRadiusKm;
  const chosen = new Set(app.areas.map((a) => a.governorate));
  const toggle = (id: string) => {
    const g = GOVERNORATES.find((x) => x.id === id)!;
    save({ areas: chosen.has(id) ? app.areas.filter((a) => a.governorate !== id) : [...app.areas, { governorate: id, center: g.center, radiusKm: mode === "governorates" ? undefined : Math.min(10, maxR) }] }, ["areas"]);
  };
  const locate = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const base = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!inEgypt(base)) toast({ title: L("مكانك برّه مصر", "You are outside Egypt"), tone: "warn" });
        save({ profile: { ...app.profile, base } }, ["base"]);
      },
      () => toast({ title: L("مقدرناش نجيب مكانك", "Couldn't get your location"), tone: "warn" }),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };
  // schematic map: project the Egypt bbox onto 300×300
  const X = (lng: number) => ((lng - 24.6) / (37 - 24.6)) * 280 + 10;
  const Y = (lat: number) => ((31.8 - lat) / (31.8 - 21.9)) * 280 + 10;
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("بتغطّي فين؟", "Where do you serve?")}</h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_15rem]">
        <div className="flex flex-wrap content-start gap-1.5">
          {GOVERNORATES.map((g) => (
            <button key={g.id} type="button" aria-pressed={chosen.has(g.id)} onClick={() => toggle(g.id)} className={cn("h-9 rounded-full border px-3 text-[13px] font-semibold", chosen.has(g.id) ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface")}>{loc(g.name)}</button>
          ))}
        </div>
        <svg viewBox="0 0 300 300" className="w-full rounded-2xl border border-line bg-surface-2" role="img" aria-label={L("خريطة مناطق الخدمة", "Service area map")}>
          <rect x="10" y="10" width="280" height="280" rx="12" className="fill-surface stroke-line" />
          {GOVERNORATES.map((g) => (
            <g key={g.id}>
              {chosen.has(g.id) && mode !== "governorates" ? <circle cx={X(g.center.lng)} cy={Y(g.center.lat)} r={Math.max(4, ((app.areas.find((a) => a.governorate === g.id)?.radiusKm ?? 0) / 1100) * 280)} className="fill-primary/15" /> : null}
              <circle cx={X(g.center.lng)} cy={Y(g.center.lat)} r={chosen.has(g.id) ? 5 : 3} className={chosen.has(g.id) ? "fill-primary" : "fill-faint"}><title>{loc(g.name)}</title></circle>
            </g>
          ))}
          {app.profile.base ? <circle cx={X(app.profile.base.lng)} cy={Y(app.profile.base.lat)} r={6} className="fill-brass stroke-surface" strokeWidth={2} /> : null}
        </svg>
      </div>
      {mode !== "governorates" && app.areas.length ? (
        <div className="grid gap-2">
          {app.areas.map((a) => (
            <label key={a.governorate} className="grid grid-cols-[8rem_1fr_4rem] items-center gap-2 text-[13.5px]">
              <span>{loc(GOVERNORATES.find((g) => g.id === a.governorate)!.name)}</span>
              <input type="range" min={1} max={maxR} value={a.radiusKm ?? 1} onChange={(e) => save({ areas: app.areas.map((x) => (x.governorate === a.governorate ? { ...x, radiusKm: Number(e.target.value) } : x)) })} />
              <span className="num text-end">{a.radiusKm} {L("كم", "km")}</span>
            </label>
          ))}
        </div>
      ) : null}
      <Button variant="secondary" icon={app.profile.base ? <MapPin /> : <LocateFixed />} onClick={locate}>{app.profile.base ? L("حدّث مكان المقر", "Update base location") : L("حدّد مكان المقر/المخزن", "Set your base location")}</Button>
    </>
  );
}

function DocsStep({ app }: { app: PartnerApplication }) {
  const { L, loc } = useT();
  const { toast } = useToast();
  const policy = usePartnersState((s) => s.policy);
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [busy, setBusy] = useState<DocSlot | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  useEffect(() => { void storageMode().then(setMode); }, []);
  const required = policy.kinds[app.kind].apply.requiredDocs;
  const optional: DocSlot[] = needsChilled(app.categories) && !required.includes("health_certificate") ? ["health_certificate"] : [];
  const pick = async (slot: DocSlot, f: File | undefined) => {
    if (!f) return;
    const prob = fileProblem(f);
    if (prob) return toast({ title: prob === "size" ? L(`الملف أكبر من ${policy.apply.maxFileMb} ميجا`, `File over ${policy.apply.maxFileMb} MB`) : L("صورة أو PDF بس", "Image or PDF only"), tone: "error" });
    setBusy(slot);
    try {
      const expires = EXPIRING_SLOTS.includes(slot) && dates[`e:${slot}`] ? `${dates[`e:${slot}`]}T00:00:00.000Z` : null;
      const issued = slot === "criminal_record" && dates[`i:${slot}`] ? `${dates[`i:${slot}`]}T00:00:00.000Z` : null;
      const d = await uploadDoc({ orgId: app.id, slot, file: f, resumeCode: app.resumeCode, issuedAt: issued, expiresAt: expires });
      putDocument({ appId: app.id }, d);
      toast({ title: L("اترفع", "Uploaded"), tone: "success" });
    } catch (e) {
      toast({ title: L("الرفع ماتمّش", "Upload failed"), description: e instanceof Error ? e.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("المستندات", "Documents")}</h2>
      <p className="flex items-center gap-2 text-[13px] text-muted"><ShieldCheck className="size-4 text-ok" /> {L("الملفات بتتحفظ في مخزن خاص — محدش يشوفها غير فريق المراجعة.", "Files go to private storage — only the review team can open them.")}</p>
      {mode?.mode === "local" ? <p className="rounded-xl bg-surface-2 px-3 py-2 text-[12px] text-faint">{L("وضع تجريبي: الملفات بتتسجّل على الجهاز ده بس", "Demo mode: files are recorded on this device only")} ({mode.reason})</p> : null}
      <ul className="grid gap-2">
        {[...required, ...optional].map((slot) => {
          const d = app.docs.find((x) => x.slot === slot);
          return (
            <li key={slot} className="grid gap-2 rounded-2xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{loc(SLOT_LABEL[slot])}</span>
                {!required.includes(slot) ? <span className="text-[12px] text-muted">{L("(مستحسن)", "(recommended)")}</span> : null}
                {d ? <span className={cn("ms-auto text-[12.5px]", d.status === "rejected" ? "text-danger" : "text-ok")}>{d.status === "rejected" ? `${L("مرفوض", "Rejected")}: ${d.note}` : `✓ ${d.fileName}`}</span> : null}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {EXPIRING_SLOTS.includes(slot) ? <Input label={L("تاريخ الانتهاء", "Expiry date")} type="date" value={dates[`e:${slot}`] ?? d?.expiresAt?.slice(0, 10) ?? ""} onChange={(e) => setDates((x) => ({ ...x, [`e:${slot}`]: e.target.value }))} /> : null}
                {slot === "criminal_record" ? <Input label={L("تاريخ الإصدار", "Issue date")} type="date" value={dates[`i:${slot}`] ?? d?.issuedAt?.slice(0, 10) ?? ""} onChange={(e) => setDates((x) => ({ ...x, [`i:${slot}`]: e.target.value }))} hint={L(`مش أقدم من ${policy.apply.criminalRecordMaxAgeDays} يوم`, `Not older than ${policy.apply.criminalRecordMaxAgeDays} days`)} /> : null}
                <input ref={(el) => void (refs.current[slot] = el)} type="file" accept={DOC_ACCEPT} capture={slot === "photo" ? "user" : undefined} className="hidden" onChange={(e) => { void pick(slot, e.target.files?.[0]); e.target.value = ""; }} />
                <Button variant={d ? "secondary" : "primary"} icon={<FileUp />} loading={busy === slot} onClick={() => refs.current[slot]?.click()}>{d ? L("غيّر الملف", "Replace") : L("ارفع", "Upload")}</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function QuizStep({ app }: { app: PartnerApplication }) {
  const { L, loc } = useT();
  const run = useRun();
  const [ans, setAns] = useState<number[]>(app.quiz?.answers ?? []);
  const [res, setRes] = useState<{ score: number; passed: boolean } | null>(app.quiz ? { score: app.quiz.score, passed: app.quiz.passed } : null);
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("اختبار قصير (8 أسئلة)", "Short quiz (8 questions)")}</h2>
      {DRIVER_QUIZ.map((q, n) => (
        <fieldset key={n} className="grid gap-1.5">
          <legend className="mb-1 font-semibold">{n + 1}. {loc(q.q)}</legend>
          {q.options.map((o, j) => (
            <label key={j} className={cn("flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-[14px]", ans[n] === j ? "border-primary bg-primary-soft" : "border-line")}>
              <input type="radio" name={`q${n}`} checked={ans[n] === j} onChange={() => setAns((a) => { const x = [...a]; x[n] = j; return x; })} /> {loc(o)}
            </label>
          ))}
        </fieldset>
      ))}
      <Button disabled={ans.filter((x) => x !== undefined).length < DRIVER_QUIZ.length || !!app.quiz?.passed} onClick={() => { const r = run(() => takeQuiz(app.id, ans)); if (r) setRes(r); }}>{L("سلّم الإجابات", "Submit answers")}</Button>
      {res ? <p className={cn("rounded-xl px-3 py-2 text-[14px]", res.passed ? "bg-ok-soft text-ok" : "bg-danger-soft text-danger")}>{res.passed ? L(`ناجح — ${res.score}%`, `Passed — ${res.score}%`) : L(`${res.score}% — حاول تاني بعد 24 ساعة`, `${res.score}% — try again after 24 hours`)}</p> : null}
    </>
  );
}

function BankStep({ app, save }: { app: PartnerApplication; save: Save }) {
  const { L } = useT();
  const policy = usePartnersState((s) => s.policy);
  const [method, setMethod] = useState<BankDetails["method"]>(app.bank?.method ?? "bank");
  const [bankName, setBankName] = useState(app.bank?.bankName ?? "");
  const [holder, setHolder] = useState(app.bank?.holder ?? "");
  const [acc, setAcc] = useState("");
  const ok = accountOk(method, acc);
  const keep = async () => {
    if (!ok) return;
    const hash = await hashAccount(acc);
    // only the last 4 digits and a hash leave this screen — the full number is never stored
    save({ bank: { method, bankName: method === "bank" ? bankName : method === "wallet" ? L("محفظة", "Wallet") : "InstaPay", holder, last4: acc.replace(/\s+/g, "").slice(-4), hash, verified: false } }, ["bank"]);
    setAcc("");
  };
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("هنحوّلك فلوسك فين؟", "Where do we pay you?")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={L("الطريقة", "Method")} value={method} onChange={(e) => setMethod(e.target.value as BankDetails["method"])} options={[{ value: "bank", label: L("حساب بنكي", "Bank account") }, { value: "instapay", label: "InstaPay" }, ...(policy.kinds[app.kind].apply.walletAllowed ? [{ value: "wallet", label: L("محفظة موبايل", "Mobile wallet") }] : [])]} />
        {method === "bank" ? <Input label={L("اسم البنك", "Bank")} value={bankName} onChange={(e) => setBankName(e.target.value)} /> : null}
        <Input label={L("اسم صاحب الحساب", "Account holder")} value={holder} onChange={(e) => setHolder(e.target.value)} hint={app.kind !== "driver" ? L("لازم باسم الشركة", "Must be the company's name") : undefined} />
        <Input label={method === "bank" ? L("رقم الحساب أو IBAN", "Account no. or IBAN") : method === "wallet" ? L("رقم المحفظة", "Wallet number") : L("عنوان InstaPay أو الموبايل", "InstaPay address or mobile")} dir="ltr" autoComplete="off" value={acc} onChange={(e) => setAcc(e.target.value)} error={acc && !ok ? L("الرقم مش صحيح", "Invalid number") : undefined} />
      </div>
      <Button disabled={!ok || holder.trim().length < 3} onClick={() => void keep()}>{L("احفظ الحساب", "Save account")}</Button>
      {app.bank ? <p className="rounded-xl bg-ok-soft px-3 py-2 text-[13.5px] text-ok">✓ {app.bank.bankName} <span className="num" dir="ltr">{maskAccount(`xxxx${app.bank.last4}`)}</span> · {app.bank.holder}</p> : null}
    </>
  );
}

function TermsStep({ app }: { app: PartnerApplication }) {
  const { L, lang } = useT();
  const run = useRun();
  const policy = usePartnersState((s) => s.policy);
  const [read, setRead] = useState(!!app.terms);
  const [name, setName] = useState(app.terms?.name ?? "");
  const [sent, setSent] = useState(false);
  const [otp, setOtp] = useState("");
  const needOtp = policy.kinds[app.kind].apply.requireOtp;
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("الشروط والأحكام", "Terms & conditions")} <span className="num text-[12.5px] font-normal text-muted">v{policy.apply.termsVersion}</span></h2>
      <div className="max-h-56 overflow-y-auto rounded-xl bg-surface-2 p-3 text-[13.5px] leading-7">
        <p>{L("١. البيانات والمستندات اللي قدّمتها صحيحة، وأي تغيير فيها بتبلّغنا بيه.", "1. The data and documents you submitted are true; you tell us of any change.")}</p>
        <p>{L("٢. مستواك (تحت التجربة / معتمد / ذهبي) بيتحدد بأداءك: الالتزام بالمواعيد، الإلغاء، التقييم، الشكاوى.", "2. Your tier (probation / approved / gold) follows your performance: punctuality, cancellations, rating, complaints.")}</p>
        <p>{L("٣. فلوس الطلبات بتتحجز في ضمان سُفرة وبتتصرف بعد تأكيد الاستلام.", "3. Order money is held in Sufra escrow and released after proof of receipt.")}</p>
        <p>{L("٤. أي نزاع: الطرف التاني ليه 24 ساعة يرد، وبعدها بيتصعّد لسُفرة والقرار خلال 72 ساعة، وتقدر تتظلّم.", "4. Disputes: the other side has 24 h to answer, then Sufra decides within 72 h; you can appeal.")}</p>
        <p>{L("٥. الإنذارات المتكررة أو المستندات المنتهية ممكن توقف حسابك مؤقتاً.", "5. Repeated warnings or expired documents can suspend the account.")}</p>
      </div>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={read} onChange={(e) => setRead(e.target.checked)} /> {L("قريت ووافقت على الشروط", "I have read and accept the terms")}</label>
      <Input label={L("اكتب اسمك بالكامل كتوقيع", "Type your full name as a signature")} value={name} onChange={(e) => setName(e.target.value)} />
      {needOtp ? (
        <div className="grid gap-2 rounded-2xl border border-line p-3">
          <div className="font-semibold">{L("تأكيد الموبايل", "Verify your mobile")} <span className="num text-muted" dir="ltr">{app.profile.phone}</span></div>
          {app.otpVerifiedAt ? <p className="text-[13.5px] text-ok">✓ {L("اتأكد", "Verified")} {fmtDateTime(app.otpVerifiedAt, lang)}</p> : !sent ? (
            <Button variant="secondary" onClick={() => setSent(true)}>{L("ابعت الكود", "Send code")}</Button>
          ) : (
            <>
              <OtpInput value={otp} onChange={setOtp} onComplete={(v) => { if (!verifyOtp(app.id, v)) setOtp(""); }} label={L("الكود", "Code")} />
              <p className="text-[12px] text-faint">{L(`نسخة تجريبية: الكود ${DEMO_OTP} (needs owner setup: SMS_PROVIDER_KEY)`, `Demo: the code is ${DEMO_OTP} (needs owner setup: SMS_PROVIDER_KEY)`)}</p>
            </>
          )}
        </div>
      ) : null}
      <Button disabled={!read || name.trim().length < 3} onClick={() => run(() => acceptTerms(app.id, name), L("اتسجلت الموافقة", "Acceptance recorded"))}>{app.terms ? L("حدّث الموافقة", "Update acceptance") : L("وافق", "Accept")}</Button>
      {app.terms ? <p className="text-[12.5px] text-muted">{L("وافقت", "Accepted")} v{app.terms.version} · {fmtDateTime(app.terms.acceptedAt, lang)} · {app.terms.name}</p> : null}
    </>
  );
}

function ReviewStep({ app, onEdit }: { app: PartnerApplication; onEdit: (s: StepId) => void }) {
  const { L, loc } = useT();
  const run = useRun();
  const nowIso = useNow();
  const policy = usePartnersState((s) => s.policy);
  const steps = stepsFor(app.kind).filter((s) => s !== "review");
  const all = steps.map((s) => ({ s, p: stepProblems(app, s, policy, nowIso) }));
  const ready = all.every((x) => x.p.length === 0);
  const send = () => {
    const r = run(() => submitApplication(app.id));
    if (r) void mirrorApplication(r);
  };
  return (
    <>
      <h2 className="text-[17px] font-bold">{L("راجع وابعت", "Review & send")}</h2>
      <ul className="grid gap-2">
        {all.map(({ s, p }) => (
          <li key={s} className="flex items-start justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[14px]">
            <span>
              <span className={cn("font-semibold", p.length ? "text-warn" : "text-ok")}>{p.length ? "•" : "✓"} {loc(STEP_LABEL[s])}</span>
              {p.length ? <span className="block text-[12.5px] text-muted">{p.map((x) => loc(x)).join(" · ")}</span> : null}
            </span>
            <Button size="sm" variant="ghost" onClick={() => onEdit(s)}>{L("عدّل", "Edit")}</Button>
          </li>
        ))}
      </ul>
      <Button size="lg" icon={<Send />} disabled={!ready} onClick={send}>{app.status === "info_requested" ? L("ابعت البيانات المطلوبة", "Send the requested info") : L("ابعت الطلب", "Send application")}</Button>
    </>
  );
}

function Done({ app }: { app: PartnerApplication }) {
  const { L, lang } = useT();
  const policy = usePartnersState((s) => s.policy);
  const cool = cooldownUntil(app, policy);
  const approved = app.status === "active";
  return (
    <Card className="grid justify-items-center gap-3 p-6 text-center">
      <CheckCircle2 className={cn("size-12", approved ? "text-ok" : app.status === "rejected" ? "text-danger" : "text-primary")} />
      <h1 className="text-[22px] font-extrabold">{approved ? L("مبروك! اتقبلت", "Congratulations — you're approved") : app.status === "rejected" ? L("للأسف الطلب ماتقبلش", "Unfortunately the application was not approved") : L("استلمنا طلبك", "We received your application")}</h1>
      <StatusBadge status={app.status} />
      {app.status === "under_review" || app.status === "submitted" ? <p className="text-muted">{L("هنراجعه ونرد عليك قبل", "We'll answer before")} <b>{fmtDateTime(app.slaDueAt, lang)}</b>. {L("رقم الطلب", "Reference")} <b className="num">{app.code}</b></p> : null}
      {approved ? <p className="text-muted">{L("ادخل بوابة الشركاء بموبايلك علشان تشوف مستواك وفلوسك.", "Open the partner portal with your mobile to see your tier and payouts.")}</p> : null}
      {app.status === "rejected" && app.decision ? <p className="text-muted">{app.decision.note} {cool ? L(`تقدر تقدّم تاني بعد ${fmtDateTime(cool, lang)}`, `You can re-apply after ${fmtDateTime(cool, lang)}`) : ""}</p> : null}
      <div className="flex flex-wrap justify-center gap-2">
        {approved ? <Link to="/partner" className="inline-flex h-11 items-center rounded-xl bg-primary px-5 font-semibold text-primary-ink">{L("بوابة الشركاء", "Partner portal")}</Link> : null}
        <Link to="/join" onClick={() => remember(null)} className="inline-flex h-11 items-center rounded-xl border border-line px-5 font-semibold">{L("طلب جديد", "New application")}</Link>
      </div>
    </Card>
  );
}
