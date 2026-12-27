import { Reveal } from "@/components/sufra/Reveal";
import { useLang } from "@/lib/i18n";

/** Who runs Sufra and how to reach them. Set before publishing (shown on both pages). */
export const LEGAL = {
  operatorAr: "سُفرة",
  operatorEn: "Sufra",
  site: "sufrahub.com",
  contactEmail: "hello@sufrahub.com", // forwarded to the owner's inbox (ImprovMX MX records on Vercel DNS)
  updated: "2026-12-27",
};

type Section = { ar: string; en: string; bodyAr: string[]; bodyEn: string[] };

const TERMS: Section[] = [
  {
    ar: "سُفرة إيه؟",
    en: "What Sufra is",
    bodyAr: [
      "سُفرة منصة بتساعدك تلاقي مطاعم وكافيهات وكافتيريات وقهاوي في مصر، وتشوف مكانها على الخريطة، وتحجز أو تطلب من الأماكن اللي منضمّة لسُفرة.",
      "سُفرة وسيط بينك وبين المكان. الأكل والخدمة والأسعار والمواعيد مسؤولية المكان نفسه.",
    ],
    bodyEn: [
      "Sufra helps you find restaurants, cafés, cafeterias and ahwas in Egypt, see where they are on a map, and book or order from the places that have joined Sufra.",
      "Sufra sits between you and the place. The food, service, prices and opening hours are the place's own responsibility.",
    ],
  },
  {
    ar: "بيانات الأماكن",
    en: "Place information",
    bodyAr: [
      "أسماء ومواقع الأماكن اللي لسه ما انضمتش جاية من مصادر مفتوحة (OpenStreetMap وOverture Maps). بنعرضها زي ما هي ومش بنضمن إنها مظبوطة أو إن المكان لسه شغال، وده مكتوب عليها «لم يتم التأكد».",
      "المنيو والأسعار والعروض والمواعيد بتظهر بس لما المكان نفسه يرفعها، وهو المسؤول عن صحتها.",
      "لو مكان بتاعك وعايز تعدّل بياناته أو تشيله، تواصل معانا وهنعمل ده.",
    ],
    bodyEn: [
      "Names and locations of places that have not joined come from open sources (OpenStreetMap and Overture Maps). We show them as they are, without guaranteeing they are accurate or that the place is still open; such places are marked “Not confirmed”.",
      "Menus, prices, offers and hours appear only when the place itself adds them, and it is responsible for them.",
      "If a place is yours and you want its details changed or removed, contact us and we will do it.",
    ],
  },
  {
    ar: "حسابك",
    en: "Your account",
    bodyAr: [
      "لازم تكون عندك 18 سنة أو أكتر، أو تستخدم سُفرة بموافقة ولي أمرك.",
      "انت مسؤول عن صحة البيانات اللي بتدخّلها وعن أي حاجة بتحصل من حسابك. ماتشاركش الرقم السري أو الـPIN مع حد.",
    ],
    bodyEn: [
      "You must be 18 or older, or use Sufra with a parent's or guardian's consent.",
      "You are responsible for the details you enter and for activity on your account. Do not share your password or PIN.",
    ],
  },
  {
    ar: "الحجز والطلبات والدفع",
    en: "Bookings, orders and payment",
    bodyAr: [
      "الحجز أو الطلب بيتأكد لما المكان يقبله. المكان ممكن يرفض أو يلغي لو مش قادر يخدمك، وساعتها بنبلّغك.",
      "الدفع أونلاين بيتم عن طريق شركة دفع معتمدة. سُفرة مابتحفظش بيانات الكارت.",
      "الإلغاء والاسترجاع بيمشوا حسب سياسة المكان المكتوبة وقت الطلب. لو حصلت مشكلة في الدفع نفسه، تواصل معانا ونساعدك مع المكان وشركة الدفع.",
    ],
    bodyEn: [
      "A booking or order is confirmed when the place accepts it. A place may decline or cancel if it cannot serve you, and we will tell you.",
      "Online payment goes through a licensed payment provider. Sufra does not store your card details.",
      "Cancellations and refunds follow the place's policy shown at the time of the order. If something goes wrong with a payment itself, contact us and we will help with the place and the payment provider.",
    ],
  },
  {
    ar: "الاستخدام المقبول",
    en: "Acceptable use",
    bodyAr: [
      "ماينفعش تستخدم سُفرة في حاجة مخالفة للقانون، أو تحجز أو تطلب بنية إنك ماتجيش أو ماتستلمش، أو تكتب تقييمات مزيّفة، أو تحاول تخترق النظام أو تسحب بياناته بشكل آلي.",
      "من حقنا نوقف أي حساب بيخالف الشروط دي.",
    ],
    bodyEn: [
      "Do not use Sufra for anything unlawful, book or order without meaning to turn up or collect, post fake reviews, or try to break into the service or scrape it.",
      "We may suspend any account that breaks these terms.",
    ],
  },
  {
    ar: "المحتوى والحقوق",
    en: "Content and rights",
    bodyAr: [
      "تصميم سُفرة وشعارها وكودها ملك سُفرة. الصور الحقيقية من ويكيميديا كومنز حقوقها لأصحابها ومكتوبة جنب كل صورة، والخرائط © مساهمو OpenStreetMap.",
      "أي حاجة بترفعها (صورة أو تقييم) بتفضل ملكك، وبتدّينا إذن نعرضها على سُفرة.",
    ],
    bodyEn: [
      "Sufra's design, logo and code belong to Sufra. Real photos from Wikimedia Commons belong to their authors and are credited beside each one; maps are © OpenStreetMap contributors.",
      "Anything you upload (a photo or a review) stays yours, and you allow us to show it on Sufra.",
    ],
  },
  {
    ar: "حدود المسؤولية",
    en: "Limits of liability",
    bodyAr: [
      "بنحاول نخلّي سُفرة شغالة ومظبوطة دايماً، بس مش بنضمن إنها هتشتغل من غير أي انقطاع أو غلط. في حدود ما يسمح بيه القانون، سُفرة مش مسؤولة عن أي خسارة غير مباشرة بسبب استخدامها، ولا عن الأكل أو الخدمة اللي بيقدّمها المكان.",
    ],
    bodyEn: [
      "We work to keep Sufra running and accurate, but we do not promise it will be uninterrupted or error-free. To the extent the law allows, Sufra is not liable for indirect losses from using it, or for the food or service a place provides.",
    ],
  },
  {
    ar: "تغيير الشروط والقانون",
    en: "Changes and governing law",
    bodyAr: [
      "ممكن نعدّل الشروط دي، والتاريخ اللي فوق بيوضّح آخر تعديل. لو التغيير كبير هنبلّغك على الموقع.",
      "الشروط دي خاضعة لقوانين جمهورية مصر العربية، والمحاكم المصرية هي المختصة بأي نزاع.",
    ],
    bodyEn: [
      "We may update these terms; the date above shows the latest version. We will tell you on the site about significant changes.",
      "These terms are governed by the laws of the Arab Republic of Egypt, and Egyptian courts have jurisdiction over any dispute.",
    ],
  },
];

const PRIVACY: Section[] = [
  {
    ar: "البيانات اللي بناخدها",
    en: "What we collect",
    bodyAr: [
      "بيانات الحساب: الاسم ورقم الموبايل والإيميل، لما تعمل حساب.",
      "الحجوزات والطلبات: المكان والميعاد وعدد الأفراد والأصناف والعنوان اللي بتكتبه للتوصيل.",
      "موقعك: بس لو وافقت في المتصفح، وبنستخدمه عشان نوريك الأماكن اللي جنبك. مش بنحفظ مسار تحركاتك.",
      "المحادثة مع مساعد سُفرة: الرسايل اللي بتكتبها عشان نرد عليك.",
      "بيانات تقنية بسيطة: نوع الجهاز والمتصفح، عشان الأمان ومنع الاستخدام الضار.",
    ],
    bodyEn: [
      "Account details: name, mobile number and email, when you create an account.",
      "Bookings and orders: the place, time, party size, items and the delivery address you enter.",
      "Your location: only if you allow it in your browser, to show places near you. We do not keep a history of where you go.",
      "Chats with the Sufra assistant: the messages you write, so we can answer.",
      "Basic technical data: device and browser type, for security and to prevent abuse.",
    ],
  },
  {
    ar: "بنستخدمها في إيه",
    en: "How we use it",
    bodyAr: [
      "عشان نوصّل حجزك أو طلبك للمكان، ونبلّغك بحالته.",
      "عشان نقترح عليك أماكن تناسبك.",
      "عشان الأمان، ونمنع الاحتيال، ونلتزم بالقانون.",
      "مش بنبيع بياناتك لأي حد، ومش بنبعتلك رسايل دعاية من غير موافقتك.",
    ],
    bodyEn: [
      "To pass your booking or order to the place and tell you how it is going.",
      "To suggest places that suit you.",
      "For security, fraud prevention and legal compliance.",
      "We never sell your data, and we do not send you marketing messages without your consent.",
    ],
  },
  {
    ar: "مين بيشوف بياناتك",
    en: "Who sees your data",
    bodyAr: [
      "المكان اللي بتحجز أو تطلب منه: بياخد اللي يلزمه بس، زي الاسم والرقم وتفاصيل الطلب.",
      "شركات بتشغّل الخدمة بالنيابة عننا: الاستضافة وقاعدة البيانات، وشركة الدفع، وواتساب (Meta) لو وافقت على الرسايل، ومزوّد الذكاء الاصطناعي لمساعد سُفرة، وخدمات الخرائط والعناوين (OpenFreeMap وPhoton). كلهم بياخدوا أقل بيانات ممكنة عشان يأدّوا الخدمة.",
      "الجهات الرسمية: لو القانون أو حكم محكمة طلب كده.",
    ],
    bodyEn: [
      "The place you book or order from: only what it needs, such as your name, number and order details.",
      "Companies that run the service for us: hosting and database, the payment provider, WhatsApp (Meta) if you opt in to messages, the AI provider for the Sufra assistant, and map and address services (OpenFreeMap and Photon). Each gets the least data needed to do its job.",
      "Authorities: when the law or a court order requires it.",
    ],
  },
  {
    ar: "التخزين والمدة",
    en: "Storage and retention",
    bodyAr: [
      "بعض الحاجات (زي الأماكن المحفوظة واللغة) بتتحفظ على جهازك انت بس.",
      "بنحتفظ ببيانات الحساب طول ما الحساب موجود، وبسجلات الطلبات والدفع المدة اللي يطلبها القانون (زي قوانين الضرايب)، وبعدها بنمسحها أو بنخليها من غير ما تدل عليك.",
      "بنحمي البيانات بالتشفير والصلاحيات، وماحدش بيشوفها غير اللي محتاجها في شغله.",
    ],
    bodyEn: [
      "Some things (such as saved places and your language) are kept only on your device.",
      "We keep account data while your account exists, and order and payment records for as long as the law requires (such as tax law), then delete or anonymise them.",
      "We protect data with encryption and access controls; only people who need it for their work can see it.",
    ],
  },
  {
    ar: "حقوقك",
    en: "Your rights",
    bodyAr: [
      "حسب قانون حماية البيانات الشخصية المصري (رقم 151 لسنة 2020)، من حقك تعرف إيه البيانات اللي عندنا عنك، وتصلّحها، وتطلب مسحها، وتسحب موافقتك على الرسايل في أي وقت.",
      "ابعتلنا طلبك وهنرد عليك في أقرب وقت.",
    ],
    bodyEn: [
      "Under Egypt's Personal Data Protection Law (No. 151 of 2020), you can ask what data we hold about you, correct it, ask us to delete it, and withdraw consent to messages at any time.",
      "Send us your request and we will reply as soon as we can.",
    ],
  },
  {
    ar: "الأطفال والتغييرات",
    en: "Children and changes",
    bodyAr: [
      "سُفرة مش موجهة للأطفال تحت 18 سنة، ومش بنجمع بياناتهم عن قصد.",
      "لو عدّلنا السياسة دي، هنغيّر التاريخ اللي فوق، ولو التغيير كبير هنبلّغك على الموقع.",
    ],
    bodyEn: [
      "Sufra is not aimed at children under 18, and we do not knowingly collect their data.",
      "If we change this policy we will update the date above and tell you on the site about significant changes.",
    ],
  },
];

export default function Legal({ kind }: { kind: "terms" | "privacy" }) {
  const { L, lang } = useLang();
  const sections = kind === "terms" ? TERMS : PRIVACY;
  const title = kind === "terms" ? L("شروط الاستخدام", "Terms of use") : L("سياسة الخصوصية", "Privacy policy");
  const date = new Date(LEGAL.updated).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="wrap gutter pb-16 pt-8">
      <Reveal>
        <p className="sf-kicker">{L(LEGAL.operatorAr, LEGAL.operatorEn)}</p>
        <h1 className="text-[36px] font-bold leading-tight sm:text-[48px]">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{L(`آخر تحديث: ${date}`, `Last updated: ${date}`)}</p>
        <p className="mt-4 max-w-3xl text-muted-foreground">
          {kind === "terms"
            ? L(`باستخدامك ${LEGAL.site} انت موافق على الشروط دي. لو مش موافق، ماتستخدمش الموقع.`, `By using ${LEGAL.site} you agree to these terms. If you do not agree, please do not use the site.`)
            : L("الصفحة دي بتشرح البيانات اللي بناخدها، وبنعمل بيها إيه، وحقوقك فيها.", "This page explains what data we collect, what we do with it, and your rights.")}
        </p>
      </Reveal>
      <div className="mt-10 grid max-w-3xl gap-8">
        {sections.map((s, i) => (
          <section key={s.en} aria-labelledby={`legal-${i}`}>
            <h2 id={`legal-${i}`} className="text-[22px] font-bold">
              {i + 1}. {L(s.ar, s.en)}
            </h2>
            <ul className="mt-3 grid list-disc gap-2 ps-5 leading-relaxed">
              {(lang === "ar" ? s.bodyAr : s.bodyEn).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </section>
        ))}
        <section aria-labelledby="legal-contact">
          <h2 id="legal-contact" className="text-[22px] font-bold">{L("تواصل معانا", "Contact us")}</h2>
          <p className="mt-3 leading-relaxed">
            {LEGAL.contactEmail ? (
              <>
                {L("لأي سؤال أو طلب: ", "For any question or request: ")}
                <a className="text-primary hover:underline" href={`mailto:${LEGAL.contactEmail}`} dir="ltr">{LEGAL.contactEmail}</a>
              </>
            ) : (
              L("لأي سؤال أو طلب، ابعتلنا من خلال مساعد سُفرة على الموقع.", "For any question or request, message us through the Sufra assistant on the site.")
            )}
          </p>
          <p className="mt-4 text-sm">
            <a className="text-primary hover:underline" href={kind === "terms" ? "#/privacy" : "#/terms"}>
              {kind === "terms" ? L("سياسة الخصوصية ←", "Privacy policy →") : L("شروط الاستخدام ←", "Terms of use →")}
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}
