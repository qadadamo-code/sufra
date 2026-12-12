/** تسجيل مورد جديد — onboarding in three steps; the account lands «pending» in the platform's verification queue. */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Truck, Upload } from "lucide-react";
import { useRepo } from "@/data/hooks";
import type { MarketCategory, MarketPlanId } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Input, Segmented, Select, Textarea } from "@/ui";
import { SUPPLIER_PLANS } from "@/modules/inventory/marketplace/plans";
import { AREAS } from "@/modules/market/lib/geo";
import { piastresToUnits } from "@/modules/market/lib/pricing";
import { registerSupplier } from "@/modules/market/ops";
import { CATEGORIES, CATEGORY, useMoney } from "@/modules/market/ui/shared";
import { supplierPinHash } from "./pin";
import { supplierSignInAs } from "./session";

const DAYS = [{ ar: "أحد", en: "Sun" }, { ar: "اتنين", en: "Mon" }, { ar: "تلات", en: "Tue" }, { ar: "أربع", en: "Wed" }, { ar: "خميس", en: "Thu" }, { ar: "جمعة", en: "Fri" }, { ar: "سبت", en: "Sat" }];

export default function JoinPage() {
  const { L, lang, loc } = useT();
  const repo = useRepo();
  const nav = useNavigate();
  const money = useMoney();
  const [step, setStep] = useState<"company" | "delivery" | "plan">("company");
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [crNo, setCr] = useState("");
  const [taxId, setTax] = useState("");
  const [crDoc, setCrDoc] = useState<string | null>(null);
  const [taxDoc, setTaxDoc] = useState<string | null>(null);
  const [cats, setCats] = useState<MarketCategory[]>([]);
  const [area, setArea] = useState(AREAS[0].id);
  const [areas, setAreas] = useState<string[]>([]);
  const [radiusKm, setRadius] = useState(10);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 6]);
  const [cutoff, setCutoff] = useState("14:00");
  const [minOrder, setMinOrder] = useState(1000);
  const [plan, setPlan] = useState<MarketPlanId>("growth");
  const [owner, setOwner] = useState("");
  const [pin, setPin] = useState("");
  const [bio, setBio] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = (set: (v: string | null) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; set(f ? f.name : null); };
  const submit = async () => {
    setErr(null);
    if (!nameAr.trim() || !email.includes("@") || pin.length < 4 || !cats.length) return setErr(L("كمّل الاسم والإيميل والأقسام ورقم سري 4 أرقام على الأقل", "Fill in name, email, categories and a PIN of at least 4 digits"));
    setBusy(true);
    try {
      const a = AREAS.find((x) => x.id === area)!;
      const { user } = await registerSupplier(repo, {
        name: { ar: nameAr.trim(), en: nameEn.trim() || nameAr.trim() }, slug: (nameEn || email.split("@")[0]).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "supplier", categories: cats, phone, email: email.trim().toLowerCase(), crNo, taxId,
        depot: a.point, area, address: { ar: loc(a.name), en: a.name.en }, zone: { areas: areas.length ? areas : [area], radiusKm, governorates: [] }, deliveryDays: days, cutoff, leadDays: 0, slots: [{ from: "09:00", to: "13:00" }, { from: "16:00", to: "18:00" }],
        minOrder: Math.round(minOrder * 100_000), minLines: 1, credit: { offered: false, days: 0, defaultLimit: 0 }, ownFleet: true, plan, certified: [], bio: { ar: bio, en: bio }, color: "#0f766e", docs: { cr: crDoc, tax: taxDoc },
      }, { name: owner || nameAr, email: email.trim().toLowerCase(), phone, pinHash: "" });
      await repo.update("marketSupplierUsers", user.id, { pinHash: supplierPinHash(user.id, pin) });
      supplierSignInAs(user.id);
      nav("/supplier", { replace: true });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <main dir={lang === "ar" ? "rtl" : "ltr"} className="min-h-dvh bg-bg px-4 py-8">
      <div className="mx-auto grid max-w-2xl gap-5">
        <header className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-primary text-primary-foreground"><Truck /></span><div><h1 className="text-[20px] font-extrabold">{L("انضم لسوق سُفرة", "Join the Sufra market")}</h1><p className="text-[13px] text-muted">{L("بيع لمطاعم القاهرة والجيزة — اشتراك شهري + عمولة على اللي يتسلم بس", "Sell to Cairo & Giza restaurants — monthly fee + commission on delivered sales only")}</p></div></header>
        <Segmented block label={L("الخطوات", "Steps")} value={step} onChange={setStep} options={[{ value: "company", label: L("١. الشركة", "1. Company") }, { value: "delivery", label: L("٢. التوصيل", "2. Delivery") }, { value: "plan", label: L("٣. الباقة", "3. Plan") }]} />
        <Card className="grid gap-3 p-5">
          {step === "company" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input label={L("اسم الشركة (عربي)", "Company name (Arabic)")} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
                <Input label={L("اسم الشركة (إنجليزي)", "Company name (English)")} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
                <Input label={L("الإيميل", "Email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input label={L("الموبايل", "Mobile")} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <Input label={L("رقم السجل التجاري", "Commercial register no.")} value={crNo} onChange={(e) => setCr(e.target.value)} />
                <Input label={L("رقم التسجيل الضريبي", "Tax registration no.")} value={taxId} onChange={(e) => setTax(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-3 text-[13px]">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2"><Upload className="size-4" />{crDoc ?? L("صورة السجل التجاري", "CR document")}<input type="file" accept="image/*,application/pdf" className="sr-only" onChange={file(setCrDoc)} /></label>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2"><Upload className="size-4" />{taxDoc ?? L("صورة البطاقة الضريبية", "Tax card")}<input type="file" accept="image/*,application/pdf" className="sr-only" onChange={file(setTaxDoc)} /></label>
              </div>
              <p className="text-[13px] font-semibold">{L("بتبيع إيه؟", "What do you sell?")}</p>
              <div className="flex flex-wrap gap-1.5">{CATEGORIES.map((c) => <button key={c} type="button" aria-pressed={cats.includes(c)} onClick={() => setCats((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]))} className={`h-9 rounded-full border px-3 text-[13px] ${cats.includes(c) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{loc(CATEGORY[c].label)}</button>)}</div>
              <Textarea label={L("نبذة", "About")} rows={2} value={bio} onChange={(e) => setBio(e.target.value)} />
              <Button className="justify-self-end" onClick={() => setStep("delivery")}>{L("التالي", "Next")}</Button>
            </>
          ) : step === "delivery" ? (
            <>
              <Select label={L("مكان المخزن", "Depot area")} value={area} onChange={(e) => setArea(e.target.value)} options={AREAS.map((a) => ({ value: a.id, label: loc(a.name) }))} />
              <p className="text-[13px] font-semibold">{L("المناطق اللي بتوصل لها", "Areas you deliver to")}</p>
              <div className="flex flex-wrap gap-1.5">{AREAS.map((a) => <button key={a.id} type="button" aria-pressed={areas.includes(a.id)} onClick={() => setAreas((x) => (x.includes(a.id) ? x.filter((y) => y !== a.id) : [...x, a.id]))} className={`h-8 rounded-full border px-3 text-[12.5px] ${areas.includes(a.id) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{loc(a.name)}</button>)}</div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input label={L("أو نطاق حوالين المخزن (كم)", "Or radius around depot (km)")} type="number" value={radiusKm} onChange={(e) => setRadius(Number(e.target.value) || 0)} />
                <Input label={L("آخر ميعاد طلب لنفس اليوم", "Same-day cut-off")} type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
                <Input label={L("أقل طلب (ج.م)", "Minimum order (EGP)")} type="number" value={minOrder} onChange={(e) => setMinOrder(Number(e.target.value) || 0)} />
              </div>
              <p className="text-[13px] font-semibold">{L("أيام التوصيل", "Delivery days")}</p>
              <div className="flex flex-wrap gap-1.5">{DAYS.map((d, i) => <button key={i} type="button" aria-pressed={days.includes(i)} onClick={() => setDays((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]))} className={`h-8 rounded-full border px-3 text-[12.5px] ${days.includes(i) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{L(d.ar, d.en)}</button>)}</div>
              <Button className="justify-self-end" onClick={() => setStep("plan")}>{L("التالي", "Next")}</Button>
            </>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                {SUPPLIER_PLANS.map((p) => (
                  <button key={p.id} type="button" aria-pressed={plan === p.id} onClick={() => setPlan(p.id)} className={`grid gap-1 rounded-2xl border p-3 text-start ${plan === p.id ? "border-primary ring-2 ring-primary/30" : "border-line"}`}>
                    <span className="flex items-center gap-2 font-bold">{L(p.ar, p.en)}{p.highlight ? <Badge size="sm" tone="brass">{L("الأشهر", "Popular")}</Badge> : null}{plan === p.id ? <Check className="ms-auto size-4 text-primary" /> : null}</span>
                    <span className="num text-[18px] font-extrabold">{money(piastresToUnits(p.monthly), true)}<span className="text-[12px] font-normal text-muted">/{L("شهر", "mo")}</span></span>
                    <span className="text-[12.5px] text-muted">+ {p.commissionPct}% {L("على المُسلَّم", "on delivered")}</span>
                  </button>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input label={L("اسم صاحب الحساب", "Account owner name")} value={owner} onChange={(e) => setOwner(e.target.value)} />
                <Input label={L("رقم سري للدخول (4–8 أرقام)", "Sign-in PIN (4–8 digits)")} type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
              </div>
              {err ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-danger">{err}</p> : null}
              <Button className="justify-self-end" loading={busy} onClick={submit}>{L("سجّل وابعت للمراجعة", "Register & submit for review")}</Button>
            </>
          )}
        </Card>
        <p className="text-center text-[13px]"><Link to="/supplier/login" className="text-primary underline">{L("عندي حساب", "I have an account")}</Link></p>
      </div>
    </main>
  );
}
