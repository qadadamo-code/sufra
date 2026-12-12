/** Supplier sign-in: email + PIN (type the PIN and press Enter). */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound, Languages, Mail, Truck } from "lucide-react";
import { useRepo } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Button, Card, Input } from "@/ui";
import { DEMO_SUPPLIER_LOGINS } from "./demo";
import { supplierSignIn } from "./session";

export default function SupplierLoginPage() {
  const { L, lang, toggleLang } = useT();
  const repo = useRepo();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const cloud = repo.kind === "supabase";
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true); setErr(null);
    try { await supplierSignIn(repo, email, pin, cloud ? password : undefined); nav("/supplier", { replace: true }); } catch (x) { const m = x instanceof Error ? x.message : String(x); setErr(m === "needs_password" ? L("اكتب كلمة السر بتاعة الحساب", "Enter your account password") : m); } finally { setBusy(false); }
  };
  const demo = !import.meta.env.VITE_SUPABASE_URL;
  return (
    <main dir={lang === "ar" ? "rtl" : "ltr"} className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
      <Card className="grid w-full max-w-sm gap-5 p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground"><Truck className="size-6" /></span>
          <div className="min-w-0 flex-1"><h1 className="text-[20px] font-extrabold">{L("سُفرة للموردين", "Sufra for suppliers")}</h1><p className="text-[13px] text-muted">{L("ادخل بإيميلك والرقم السري", "Sign in with your email and PIN")}</p></div>
          <Button variant="ghost" size="sm" icon={<Languages />} onClick={toggleLang} aria-label={L("English", "عربي")}>{lang === "ar" ? "EN" : "ع"}</Button>
        </div>
        <form className="grid gap-3" onSubmit={submit}>
          <Input label={L("الإيميل", "Email")} type="email" autoComplete="username" icon={<Mail />} value={email} onChange={(e) => setEmail(e.target.value)} required />
          {cloud ? <Input label={L("كلمة السر", "Password")} type="password" autoComplete="current-password" icon={<KeyRound />} value={password} onChange={(e) => setPassword(e.target.value)} hint={L("مرة واحدة على الجهاز ده", "Once on this device")} /> : null}
          <Input label={L("الرقم السري", "PIN")} type="password" inputMode="numeric" autoComplete="one-time-code" icon={<KeyRound />} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} required />
          {err ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-danger">{err}</p> : null}
          <Button type="submit" block loading={busy}>{L("دخول", "Sign in")}</Button>
        </form>
        <p className="text-center text-[13px]">{L("مورد جديد؟", "New supplier?")} <Link className="font-semibold text-primary underline" to="/supplier/join">{L("سجّل شركتك", "Register your company")}</Link></p>
        {demo ? (
          <div className="grid gap-1 rounded-xl bg-surface-2 p-3 text-[12px]">
            <p className="font-semibold">{L("حسابات تجريبية", "Demo logins")}</p>
            {DEMO_SUPPLIER_LOGINS.map((d) => <button key={d.email} type="button" className="text-start hover:underline" onClick={() => { setEmail(d.email); setPin(d.pin); }}><span className="font-mono">{d.email}</span> · {d.pin} · {d.role}</button>)}
          </div>
        ) : null}
      </Card>
    </main>
  );
}
