/**
 * /join — public "join Sufra as a partner" page for suppliers, shipping & delivery companies, independent drivers and
 * restaurants: who can join, what to prepare, how review works, the tiers and how trust (escrow, disputes) works.
 * The application itself runs in Sufra OS (/app/join/<kind>). Spec: docs/spec/partners-trust.md.
 */
import { Bike, Building2, Check, FileText, Package, Scale, ShieldCheck, Store, Truck, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { useLang } from "@/lib/i18n";
import type { Route } from "@/lib/router";
import { OS_BASE } from "@/lib/partners";
import { BizPage, Card, Faq, Pill, SectionTitle, useArrow } from "@/components/business/kit";

type Kind = "supplier" | "shipping_company" | "delivery_company" | "driver" | "restaurant";

export default function PartnersLanding({ route }: { route: Route }) {
  const { L } = useLang();
  const Arrow = useArrow();
  const join = (k: Kind) => `${OS_BASE}/join/${k}`;
  const kinds: { id: Kind; icon: ReactNode; title: string; who: string; docs: string[] }[] = [
    { id: "supplier", icon: <Package className="size-5" aria-hidden />, title: L("مورّد", "Supplier"), who: L("بتبيع خامات أو مستلزمات للمطاعم", "You sell ingredients or supplies to restaurants"), docs: [L("السجل التجاري", "Commercial registry"), L("البطاقة الضريبية", "Tax card"), L("الشهادة الصحية (للمبرّد)", "Health certificate (chilled)"), L("خطاب البنك", "Bank letter")] },
    { id: "shipping_company", icon: <Truck className="size-5" aria-hidden />, title: L("شركة شحن", "Shipping company"), who: L("أسطول بينقل بضاعة الموردين", "A fleet moving supplier goods"), docs: [L("السجل التجاري", "Commercial registry"), L("البطاقة الضريبية", "Tax card"), L("كشف المركبات", "Fleet list"), L("التأمين", "Insurance")] },
    { id: "delivery_company", icon: <Building2 className="size-5" aria-hidden />, title: L("شركة دليفري", "Delivery company"), who: L("طيارين بيوصّلوا طلبات الزباين", "Riders delivering customer orders"), docs: [L("السجل التجاري", "Commercial registry"), L("البطاقة الضريبية", "Tax card"), L("رخصة النشاط", "Operating licence"), L("كشف المركبات", "Fleet list")] },
    { id: "driver", icon: <Bike className="size-5" aria-hidden />, title: L("سوّاق مستقل", "Independent driver"), who: L("بتشتغل لوحدك بموتوسيكل أو عربية", "On your own with a bike or a car"), docs: [L("البطاقة (وش وضهر)", "National ID (both sides)"), L("رخصة القيادة", "Driving licence"), L("رخصة المركبة", "Vehicle licence"), L("فيش وتشبيه حديث", "Recent criminal record"), L("صورة شخصية", "Photo")] },
    { id: "restaurant", icon: <Store className="size-5" aria-hidden />, title: L("مطعم", "Restaurant"), who: L("عايز تشتري آجل بضمان", "Buy on credit, with escrow"), docs: [L("السجل التجاري", "Commercial registry"), L("البطاقة الضريبية", "Tax card"), L("رخصة المحل", "Operating licence")] },
  ];
  const tiers = [
    { name: L("تحت التجربة", "Probation"), body: L("أول 30 يوم: شغل محدود ومتابعة قريبة.", "First 30 days: limited work, close follow-up.") },
    { name: L("معتمد", "Approved"), body: L("في الميعاد 90%+ وتقييم 4.2+.", "90%+ on time and 4.2+ rating.") },
    { name: L("ذهبي", "Gold"), body: L("أولوية في الطلبات وصرف أسرع للضمان.", "Priority on jobs and faster escrow release.") },
  ];
  const levels = [L("تجريبي", "Trial"), L("موثّق", "Verified"), L("شريك", "Partner"), L("سلسلة", "Chain")];
  return (
    <BizPage kind="suppliers" path={route.path} cta={{ href: join("supplier"), label: L("قدّم دلوقتي", "Apply now") }}>
      <section className="wrap gutter py-12 sm:py-16">
        <Pill tone="brass">{L("شركاء سُفرة", "Sufra partners")}</Pill>
        <h1 className="mt-4 max-w-3xl text-[36px] font-bold leading-tight sm:text-[52px]">{L("اشتغل مع آلاف المطاعم — بثقة في الاتجاهين", "Work with thousands of restaurants — with trust both ways")}</h1>
        <p className="mt-4 max-w-2xl text-[17px] text-muted-foreground">{L("قدّم في دقايق من الموبايل، ارفع مستنداتك في مخزن خاص، وهنرد عليك خلال 24 لـ48 ساعة. فلوسك محمية بضمان سُفرة، وأي مشكلة ليها ميعاد واضح للحل.", "Apply in minutes from your phone, upload documents to private storage, and hear back within 24–48 hours. Your money is protected by Sufra escrow and every problem has a clear deadline.")}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <a className="sf-btn sf-btn-primary" href={`${OS_BASE}/join`}>{L("ابدأ الطلب", "Start your application")}<Arrow className="size-4" aria-hidden /></a>
          <a className="sf-btn" href={`${OS_BASE}/partner`}>{L("عندي حساب", "I'm already a partner")}</a>
        </div>
      </section>

      <section className="wrap gutter pb-14">
        <SectionTitle kicker={L("مين يقدر يقدّم", "Who can join")} title={L("اختار نوعك وجهّز المستندات", "Pick your type and prepare the documents")} />
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {kinds.map((k) => (
            <Card key={k.id} className="grid content-start gap-3 p-5">
              <span className="flex items-center gap-2 text-[18px] font-bold"><span className="grid size-10 place-items-center rounded-2xl bg-brass-soft text-brass">{k.icon}</span>{k.title}</span>
              <p className="text-muted-foreground">{k.who}</p>
              <ul className="grid gap-1.5 text-[14px]">
                {k.docs.map((d) => <li key={d} className="flex items-center gap-2"><FileText className="size-4 text-muted-foreground" aria-hidden />{d}</li>)}
              </ul>
              <a className="sf-btn sf-btn-primary mt-1 w-fit" href={join(k.id)}>{L("قدّم", "Apply")}<Arrow className="size-4" aria-hidden /></a>
            </Card>
          ))}
        </div>
      </section>

      <section className="wrap gutter pb-14">
        <SectionTitle kicker={L("المراجعة", "Review")} title={L("إزاي بنراجع طلبك", "How we review")} />
        <ol className="mt-6 grid gap-3 sm:grid-cols-4">
          {[
            [L("تقديم", "Apply"), L("البيانات والمستندات ومناطق الخدمة — بيتحفظ تلقائي وتكمّل بكود.", "Details, documents and areas — autosaved, resume with a code.")],
            [L("فحص تلقائي", "Automatic checks"), L("تأكيد الموبايل، الرقم الضريبي/القومي، التكرار، المستندات.", "Phone, tax/national ID, duplicates, documents.")],
            [L("مراجعة", "Review"), L("فريق سُفرة بيراجع خلال 24–48 ساعة وممكن يطلب حاجة ناقصة.", "Sufra reviews within 24–48 h and may ask for anything missing.")],
            [L("تشغيل", "Go live"), L("تبدأ تحت التجربة وتترقّى بأداءك.", "Start on probation and move up with performance.")],
          ].map(([t, b], i) => (
            <li key={t}><Card className="h-full p-4"><span className="num text-[13px] font-bold text-brass">{i + 1}</span><p className="mt-1 font-bold">{t}</p><p className="mt-1 text-[14px] text-muted-foreground">{b}</p></Card></li>
          ))}
        </ol>
      </section>

      <section className="wrap gutter grid gap-6 pb-14 lg:grid-cols-2">
        <Card className="p-5">
          <p className="flex items-center gap-2 text-[18px] font-bold"><ShieldCheck className="size-5 text-brass" aria-hidden />{L("المستويات", "Tiers")}</p>
          <ul className="mt-3 grid gap-2">
            {tiers.map((t) => <li key={t.name} className="flex items-start gap-2"><Check className="mt-1 size-4 text-brass" aria-hidden /><span><b>{t.name}</b> — {t.body}</span></li>)}
          </ul>
          <p className="mt-3 text-[14px] text-muted-foreground">{L("المطاعم:", "Restaurants:")} {levels.join(" ← ")} — {L("وحد الشراء الآجل بيزيد تلقائي مع الالتزام بالسداد.", "and the credit limit grows automatically with on-time payment.")}</p>
        </Card>
        <Card className="p-5">
          <p className="flex items-center gap-2 text-[18px] font-bold"><Wallet className="size-5 text-brass" aria-hidden />{L("الضمان والنزاعات", "Escrow & disputes")}</p>
          <ul className="mt-3 grid gap-2 text-[15px]">
            <li className="flex items-start gap-2"><Check className="mt-1 size-4 text-brass" aria-hidden />{L("فلوس الطلب بتتحجز وتتصرف بعد إثبات الاستلام (كود، QR، توقيع أو صورة).", "Order money is held and released after proof of receipt (code, QR, signature or photo).")}</li>
            <li className="flex items-start gap-2"><Scale className="mt-1 size-4 text-brass" aria-hidden />{L("أي نزاع: 24 ساعة للرد، 48 للتصعيد، وقرار سُفرة خلال 72 ساعة — مع حق التظلّم.", "Any dispute: 24 h to answer, 48 h to escalate, Sufra decides within 72 h — with a right to appeal.")}</li>
            <li className="flex items-start gap-2"><Check className="mt-1 size-4 text-brass" aria-hidden />{L("التقييم في الاتجاهين وبيظهر للطرفين مع بعض.", "Two-way ratings, revealed to both sides together.")}</li>
          </ul>
        </Card>
      </section>

      <section className="wrap gutter pb-16">
        <SectionTitle kicker={L("أسئلة", "FAQ")} title={L("أسئلة متكررة", "Frequently asked")} />
        <div className="mt-6">
          <Faq
            items={[
              { q: L("مستنداتي بتتحفظ فين؟", "Where are my documents stored?"), a: L("في مخزن خاص مش متاح للعامة. فريق المراجعة بس يقدر يفتحها برابط مؤقت، وكل فتح بيتسجّل.", "In private storage. Only the review team can open them through a short-lived link, and every view is logged.") },
              { q: L("بياناتي البنكية آمنة؟", "Is my bank data safe?"), a: L("بنحتفظ بآخر 4 أرقام بس، ونتأكد من الحساب قبل أول تحويل.", "We keep only the last 4 digits and verify the account before the first payout.") },
              { q: L("لو الطلب اترفض؟", "What if I'm rejected?"), a: L("هتعرف السبب، وتقدر تقدّم تاني بعد فترة قصيرة أو تتظلّم.", "You'll see the reason and can re-apply after a short wait or appeal.") },
              { q: L("إزاي أترقّى لذهبي؟", "How do I reach Gold?"), a: L("الالتزام بالمواعيد، إلغاء قليل، وتقييم عالي — والبوابة بتقولك ناقصك إيه بالظبط.", "Be on time, cancel little and keep a high rating — the portal shows exactly what's missing.") },
            ]}
          />
        </div>
      </section>
    </BizPage>
  );
}
