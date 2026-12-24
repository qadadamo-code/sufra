/**
 * /menu/studio — Menu Studio: the owner builds the restaurant's own digital menu (/r/:slug/m) like a website builder.
 * Left: the design (look, layout, what shows, ordering, contact, publishing). Right: a live phone preview that shows the
 * unsaved design (postMessage into ?preview=1), the menu link + QR, and visit counters. Spec: docs/spec/menu-studio.md.
 * Dishes, sections, photos, prices, labels and sold-out still live in /menu (one source for POS, QR and this page).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Check, Copy, Download, ExternalLink, ImagePlus, LayoutGrid, LayoutList, ListOrdered, MessageCircle, Palette, Rows3, Send, ShoppingBag, Smartphone, Store, Trash2, Eye } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { guestSettingsOf, MENU_SOCIALS, menuDesignOf, type MenuDesign, type MenuLayout, type MenuTheme } from "@/data/guestTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { latinDigits } from "@/lib/arabic";
import { BarChart, Badge, Button, Card, Input, Segmented, StatTile, Switch, Tabs, useToast } from "@/ui";
import { readImage } from "@/modules/inventory/bits";
import { LocalizedInput } from "@/modules/marketing/ui";
import { QrSvg } from "@/modules/guest/qr/QrSvg";
import { useGuestService } from "@/modules/guest/ui/context";
import { MENU_THEMES, designVars } from "@/modules/guest/studio/themes";
import { summarize, type MenuStatsSummary } from "@/modules/guest/studio/stats";

type Sec = "look" | "show" | "order" | "publish";
const BASE = import.meta.env.BASE_URL;

export default function StudioPage() {
  const { L, loc, lang } = useT();
  const db = useDb();
  const { toast } = useToast();
  const { restaurant } = useSession();
  const settings = useLive("settings");
  const items = useLive("menuItems");
  const cats = useLive("menuCategories");
  const row = settings.data[0] ?? null;
  const cfg = useMemo(() => guestSettingsOf(row?.guest), [row?.guest]);
  const [draft, setDraft] = useState<MenuDesign>(cfg.menu);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<Sec>("look");
  const slug = restaurant?.slug ?? "";

  // load the saved design once settings arrive (and again after a save elsewhere, when nothing is pending)
  useEffect(() => {
    if (!dirty) setDraft(cfg.menu);
  }, [cfg.menu, dirty]);

  const set = (p: Partial<MenuDesign>) => {
    setDraft((d) => menuDesignOf({ ...d, ...p }));
    setDirty(true);
  };

  // live preview: post the draft into the phone frame
  const frame = useRef<HTMLIFrameElement>(null);
  const post = () => frame.current?.contentWindow?.postMessage({ type: "sufra-menu-design", design: draft }, window.location.origin);
  useEffect(post, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && (e.data as { type?: string })?.type === "sufra-menu-ready") post();
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!row) return;
    setSaving(true);
    try {
      await db.update("settings", row.id, { guest: guestSettingsOf({ ...cfg, menu: draft }) });
      setDirty(false);
      toast({ title: draft.published ? L("اتحفظ واتنشر على المنيو", "Saved and live on your menu") : L("اتحفظ (المنيو لسه مش منشور)", "Saved (menu not published yet)"), tone: "success" });
    } catch {
      toast({ title: L("مقدرناش نحفظ، جرّب تاني", "Couldn't save, try again"), tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const url = `${window.location.origin}${BASE}r/${slug}/m`;
  const itemName = (id: string) => {
    const i = items.data.find((x) => x.id === id);
    return i ? loc(i.name) : id;
  };
  const catName = (id: string) => {
    const c = cats.data.find((x) => x.id === id);
    return c ? loc(c.name) : id;
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid content-start gap-4">
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-bold">{L("استوديو المنيو", "Menu Studio")}</p>
            <p className="text-[13px] text-muted">{L("صمّم منيو مطعمك الرقمي: الألوان، الغلاف، اللوجو، شكل العرض وطريقة الطلب. الأصناف والأسعار والصور بتتعدل من تبويب «الأصناف».", "Design your digital menu: colours, cover, logo, layout and ordering. Dishes, prices and photos are edited in the Items tab.")}</p>
          </div>
          {dirty ? <Badge tone="warn">{L("فيه تعديلات مش محفوظة", "Unsaved changes")}</Badge> : <Badge tone="ok" icon={<Check />}>{L("محفوظ", "Saved")}</Badge>}
          <Button icon={<Send />} onClick={save} loading={saving} disabled={!dirty || !row}>
            {L("احفظ وانشر", "Save & publish")}
          </Button>
        </Card>

        <Tabs
          value={tab}
          onChange={setTab}
          label={L("أقسام الاستوديو", "Studio sections")}
          items={[
            { value: "look", label: L("الهوية والألوان", "Brand & colours"), icon: <Palette /> },
            { value: "show", label: L("شكل العرض", "Layout"), icon: <LayoutGrid /> },
            { value: "order", label: L("الطلب والتواصل", "Ordering & contact"), icon: <ShoppingBag /> },
            { value: "publish", label: L("النشر والإحصائيات", "Publish & stats"), icon: <BarChart3 /> },
          ]}
        />

        {tab === "look" ? <LookTab d={draft} set={set} /> : null}
        {tab === "show" ? <ShowTab d={draft} set={set} /> : null}
        {tab === "order" ? <OrderTab d={draft} set={set} /> : null}
        {tab === "publish" ? <PublishTab d={draft} set={set} url={url} slug={slug} restaurantId={restaurant?.id ?? ""} itemName={itemName} catName={catName} lang={lang} /> : null}
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <div className="mx-auto w-full max-w-[360px]">
          <div className="mb-2 flex items-center justify-between text-[13px] text-muted">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Smartphone className="size-4" aria-hidden />
              {L("معاينة حيّة", "Live preview")}
            </span>
            <a href={`${BASE}r/${slug}/m`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary">
              {L("افتح المنيو", "Open menu")}
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
          <div className="rounded-[44px] border-[10px] border-ink bg-ink p-0 shadow-sf-lg">
            {slug ? (
              <iframe ref={frame} title={L("معاينة المنيو", "Menu preview")} src={`${BASE}r/${slug}/m?preview=1`} className="block h-[680px] w-full rounded-[34px] bg-bg" onLoad={post} />
            ) : (
              <div className="grid h-[680px] place-items-center rounded-[34px] bg-bg text-muted">…</div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

type TabProps = { d: MenuDesign; set: (p: Partial<MenuDesign>) => void };

function LookTab({ d, set }: TabProps) {
  const { L, lang } = useT();
  const logoRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const pick = async (f: File | undefined, max: number) => {
    if (!f) return null;
    try {
      return await readImage(f, max, 0.74);
    } catch {
      toast({ title: L("الملف ده مش صورة", "That file isn't an image"), tone: "error" });
      return null;
    }
  };
  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <p className="font-bold">{L("الثيم", "Theme")}</p>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {(Object.keys(MENU_THEMES) as MenuTheme[]).map((k) => {
            const v = designVars({ theme: k, primary: "", accent: "" }, false);
            const on = d.theme === k;
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => set({ theme: k, primary: "", accent: "" })} className={cn("rounded-2xl border p-2.5 text-start transition", on ? "border-primary ring-2 ring-primary/30" : "border-line hover:border-line-strong")}>
                <span className="flex h-14 overflow-hidden rounded-xl" style={{ background: v["--sf-bg"] }}>
                  <span className="m-2 flex-1 rounded-lg" style={{ background: v["--sf-surface"] }}>
                    <span className="m-1.5 block h-2 w-10 rounded-full" style={{ background: v["--sf-primary"] }} />
                    <span className="m-1.5 block h-2 w-6 rounded-full" style={{ background: v["--sf-brass"] }} />
                  </span>
                </span>
                <span className="mt-1.5 flex items-center justify-between text-[13.5px] font-semibold">
                  {lang === "ar" ? MENU_THEMES[k].ar : MENU_THEMES[k].en}
                  {on ? <Check className="size-4 text-primary" aria-hidden /> : null}
                </span>
              </button>
            );
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <ColorField label={L("اللون الأساسي", "Main colour")} value={d.primary || designVars(d, false)["--sf-primary"]} custom={!!d.primary} onChange={(v) => set({ primary: v })} onReset={() => set({ primary: "" })} />
          <ColorField label={L("لون التمييز", "Accent colour")} value={d.accent || designVars(d, false)["--sf-brass"]} custom={!!d.accent} onChange={(v) => set({ accent: v })} onReset={() => set({ accent: "" })} />
        </div>
        <Segmented
          label={L("الوضع", "Mode")}
          value={d.dark}
          onChange={(v) => set({ dark: v })}
          options={[
            { value: "auto", label: L("حسب موبايل الزبون", "Follow the phone") },
            { value: "light", label: L("فاتح دايمًا", "Always light") },
            { value: "dark", label: L("غامق دايمًا", "Always dark") },
          ]}
        />
      </Card>

      <Card className="grid gap-3 p-4">
        <p className="font-bold">{L("اللوجو والغلاف", "Logo & cover")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid size-20 place-items-center overflow-hidden rounded-[22px] border border-line bg-surface-2">
            {d.logo ? <img src={d.logo} alt="" className="size-full object-cover" /> : <Store className="size-7 text-faint" aria-hidden />}
          </div>
          <Button variant="secondary" icon={<ImagePlus />} onClick={() => logoRef.current?.click()}>
            {d.logo ? L("غيّر اللوجو", "Change logo") : L("ارفع اللوجو", "Upload logo")}
          </Button>
          {d.logo ? (
            <Button variant="ghost" icon={<Trash2 />} onClick={() => set({ logo: null })}>
              {L("شيله", "Remove")}
            </Button>
          ) : null}
          <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => { const v = await pick(e.target.files?.[0], 320); if (v) set({ logo: v }); e.target.value = ""; }} />
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {d.covers.map((c, i) => (
            <div key={c.slice(-32) + i} className="group relative aspect-[16/10] overflow-hidden rounded-xl border border-line">
              <img src={c} alt="" className="size-full object-cover" />
              <button type="button" aria-label={L("شيل الصورة", "Remove photo")} onClick={() => set({ covers: d.covers.filter((_, k) => k !== i) })} className="absolute top-1.5 end-1.5 grid size-8 place-items-center rounded-full bg-black/55 text-white">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {d.covers.length < 4 ? (
            <button type="button" onClick={() => coverRef.current?.click()} className="grid aspect-[16/10] place-items-center rounded-xl border border-dashed border-line-strong text-[13px] font-semibold text-muted hover:border-primary hover:text-primary">
              <span className="grid place-items-center gap-1">
                <ImagePlus className="size-5" aria-hidden />
                {L("صورة غلاف", "Cover photo")}
              </span>
            </button>
          ) : null}
          <input ref={coverRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => { const v = await pick(e.target.files?.[0], 1280); if (v) set({ covers: [...d.covers, v] }); e.target.value = ""; }} />
        </div>
        <p className="text-[12.5px] text-muted">{L("لحد ٤ صور بتتقلب لوحدها. لو مفيش، بنحط صورة افتراضية.", "Up to 4 photos that rotate. Without any, a default photo shows.")}</p>
      </Card>

      <Card className="grid gap-3 p-4">
        <LocalizedInput label={L("جملة تعريفية تحت الاسم", "Tagline under the name")} value={d.tagline} onChange={(v) => set({ tagline: v })} />
        <LocalizedInput label={L("شريط إعلان (عرض الأسبوع، مواعيد رمضان…)", "Announcement bar (offer of the week, Ramadan hours…)")} value={d.announcement} onChange={(v) => set({ announcement: v })} />
      </Card>
    </div>
  );
}

function ColorField({ label, value, custom, onChange, onReset }: { label: string; value: string; custom: boolean; onChange: (v: string) => void; onReset: () => void }) {
  const { L } = useT();
  return (
    <label className="flex items-center gap-3 rounded-xl border border-line p-2.5">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="size-10 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0" aria-label={label} />
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold">{label}</span>
        <span className="num block text-[12px] text-muted" dir="ltr">{value}</span>
      </span>
      {custom ? (
        <button type="button" onClick={(e) => { e.preventDefault(); onReset(); }} className="text-[12.5px] font-semibold text-primary">
          {L("لون الثيم", "Theme colour")}
        </button>
      ) : null}
    </label>
  );
}

function ShowTab({ d, set }: TabProps) {
  const { L } = useT();
  const layouts: { value: MenuLayout; label: string; icon: React.ReactNode; hint: string }[] = [
    { value: "list", label: L("قائمة بصور", "List with photos"), icon: <LayoutList />, hint: L("صورة صغيرة جنب كل صنف", "Small photo beside each dish") },
    { value: "grid", label: L("شبكة", "Grid"), icon: <LayoutGrid />, hint: L("٢–٣ أصناف في الصف", "2–3 dishes per row") },
    { value: "cards", label: L("كروت كبيرة", "Big cards"), icon: <Rows3 />, hint: L("صورة كبيرة ووصف", "Large photo and description") },
    { value: "compact", label: L("مختصر بدون صور", "Compact, no photos"), icon: <ListOrdered />, hint: L("زي منيو الورق، سريع", "Like a paper menu, fast") },
  ];
  const sw = (k: keyof MenuDesign & string, label: string, description?: string) => <Switch checked={d[k] as boolean} onChange={(v) => set({ [k]: v } as Partial<MenuDesign>)} label={label} description={description} />;
  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <p className="font-bold">{L("طريقة عرض الأصناف", "How dishes are shown")}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {layouts.map((x) => (
            <button key={x.value} type="button" aria-pressed={d.layout === x.value} onClick={() => set({ layout: x.value })} className={cn("flex items-center gap-3 rounded-2xl border p-3 text-start transition [&>svg]:size-6", d.layout === x.value ? "border-primary bg-primary-soft text-primary ring-1 ring-primary/30" : "border-line hover:border-line-strong")}>
              {x.icon}
              <span>
                <span className="block text-[14.5px] font-bold text-ink">{x.label}</span>
                <span className="block text-[12.5px] text-muted">{x.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Card>
      <Card className="grid gap-1 p-4">
        <p className="mb-2 font-bold">{L("إيه اللي يظهر للزبون", "What guests see")}</p>
        {sw("showPrices", L("الأسعار", "Prices"))}
        {sw("showDescriptions", L("وصف الأصناف", "Dish descriptions"))}
        {sw("showSoldOut", L("الأصناف الخلصانة (بتظهر رمادي)", "Sold-out dishes (greyed)"), L("لو قفلتها، الصنف الخلصان بيختفي لحد ما يرجع", "Off: a sold-out dish disappears until it's back"))}
        {sw("showSearch", L("خانة البحث", "Search box"))}
        {sw("showPopular", L("شريط «الأكثر طلبًا»", "“Most ordered” strip"))}
        {sw("showDietary", L("فلاتر الأكل (نباتي، من غير جلوتين…)", "Dietary filters (veggie, gluten-free…)"))}
        {sw("showCalories", L("السعرات الحرارية في تفاصيل الصنف", "Calories in dish details"))}
        {sw("showHours", L("مفتوح/مقفول ومواعيد الشغل", "Open/closed and opening hours"))}
      </Card>
      <Card className="grid gap-3 p-4">
        <p className="font-bold">{L("اللغات", "Languages")}</p>
        <Segmented
          label={L("لغات المنيو", "Menu languages")}
          value={d.langs.length === 2 ? "both" : d.langs[0]}
          onChange={(v) => set({ langs: v === "both" ? ["ar", "en"] : [v] })}
          options={[
            { value: "both", label: L("عربي وإنجليزي", "Arabic & English") },
            { value: "ar", label: L("عربي بس", "Arabic only") },
            { value: "en", label: L("إنجليزي بس", "English only") },
          ]}
        />
        {d.langs.length === 2 ? (
          <Segmented
            label={L("اللغة اللي يفتح بيها", "Opens in")}
            value={d.defaultLang}
            onChange={(v) => set({ defaultLang: v })}
            options={[
              { value: "auto", label: L("حسب الزبون", "Guest's choice") },
              { value: "ar", label: L("عربي", "Arabic") },
              { value: "en", label: L("إنجليزي", "English") },
            ]}
          />
        ) : null}
      </Card>
    </div>
  );
}

function OrderTab({ d, set }: TabProps) {
  const { L } = useT();
  const modes = [
    { value: "full" as const, icon: <ShoppingBag />, label: L("طلب كامل من سُفرة", "Full ordering on Sufra"), hint: L("السلة ← دفع وتوصيل أو استلام، والطلب يوصل الكاشير والمطبخ", "Cart → pay, delivery or pickup; the order reaches the POS and kitchen") },
    { value: "whatsapp" as const, icon: <MessageCircle />, label: L("طلب على واتساب", "Order on WhatsApp"), hint: L("الزبون يختار، والطلب يتبعت رسالة واحدة لرقم المطعم", "The guest picks; the order goes as one message to your number") },
    { value: "view" as const, icon: <Eye />, label: L("عرض بس", "Browse only"), hint: L("منيو للعرض من غير سلة (زي منيو الترابيزة)", "A menu to read, no cart") },
  ];
  return (
    <div className="grid gap-4">
      <Card className="grid gap-2.5 p-4">
        <p className="font-bold">{L("الزبون يطلب إزاي؟", "How do guests order?")}</p>
        {modes.map((m) => (
          <button key={m.value} type="button" aria-pressed={d.ordering === m.value} onClick={() => set({ ordering: m.value })} className={cn("flex items-center gap-3 rounded-2xl border p-3 text-start transition [&>svg]:size-6 [&>svg]:shrink-0", d.ordering === m.value ? "border-primary bg-primary-soft text-primary ring-1 ring-primary/30" : "border-line hover:border-line-strong")}>
            {m.icon}
            <span>
              <span className="block text-[14.5px] font-bold text-ink">{m.label}</span>
              <span className="block text-[12.5px] text-muted">{m.hint}</span>
            </span>
          </button>
        ))}
        <Input
          key={`wa.${d.whatsapp}`}
          label={L("رقم واتساب المطعم", "Restaurant WhatsApp")}
          hint={d.ordering === "whatsapp" && !d.whatsapp ? L("لازم رقم موبايل مصري عشان طلبات واتساب تشتغل", "An Egyptian mobile is needed for WhatsApp orders") : L("بيظهر كزرار تواصل كمان", "Also shown as a contact button")}
          inputMode="tel"
          dir="ltr"
          placeholder="01xxxxxxxxx"
          defaultValue={d.whatsapp}
          onBlur={(e) => set({ whatsapp: latinDigits(e.target.value) })}
        />
      </Card>
      <Card className="grid gap-3 p-4">
        <p className="font-bold">{L("السوشيال ميديا والروابط", "Social media & links")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {MENU_SOCIALS.map((k) => (
            <Input
              key={`${k}.${d.socials[k]}`}
              label={{ instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", x: "X", maps: L("لوكيشن جوجل ماب", "Google Maps link"), website: L("الموقع", "Website") }[k]}
              dir="ltr"
              placeholder={k === "maps" || k === "website" ? "https://…" : "@handle"}
              defaultValue={d.socials[k]}
              onBlur={(e) => set({ socials: { ...d.socials, [k]: e.target.value.trim() } })}
            />
          ))}
        </div>
        <p className="text-[12.5px] text-muted">{L("اكتب اسم الحساب أو رابط يبدأ بـ https.", "Type the handle or a link starting with https.")}</p>
      </Card>
    </div>
  );
}

function PublishTab({ d, set, url, slug, restaurantId, itemName, catName, lang }: TabProps & { url: string; slug: string; restaurantId: string; itemName: (id: string) => string; catName: (id: string) => string; lang: "ar" | "en" }) {
  const { L } = useT();
  const { toast } = useToast();
  const svc = useGuestService();
  const [days, setDays] = useState<"7" | "30">("7");
  const [stats, setStats] = useState<MenuStatsSummary | null>(null);
  const [err, setErr] = useState(false);
  const qrBox = useRef<HTMLDivElement>(null);
  const tz = useSession().restaurant?.timezone || "Africa/Cairo"; // days are the venue's days (QA SUF-06)

  useEffect(() => {
    if (!slug) return;
    let live = true;
    setErr(false);
    svc
      .menuStats(slug, restaurantId, Number(days), tz)
      .then((rows) => live && setStats(summarize(rows, Number(days), new Date(), tz)))
      .catch(() => live && setErr(true));
    return () => {
      live = false;
    };
  }, [svc, slug, restaurantId, days, tz]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: L("الرابط اتنسخ", "Link copied"), tone: "success", duration: 1200 });
    } catch {
      toast({ title: url, tone: "info" });
    }
  };
  const downloadQr = () => {
    const svg = qrBox.current?.querySelector("svg");
    if (!svg) return;
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `menu-qr-${slug}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <Switch checked={d.published} onChange={(v) => set({ published: v })} label={L("المنيو منشور للزباين", "Menu is live for guests")} description={L("لو قفلته، الرابط بيقول «المنيو بيتجهز» والمعاينة هنا شغالة عادي", "Off: the link says “coming soon”; the preview here still works")} />
        <Switch checked={d.hideBranding} onChange={(v) => set({ hideBranding: v })} label={L("أخفي «المنيو معمول على سُفرة»", "Hide “Menu powered by Sufra”")} />
      </Card>

      <Card className="grid gap-4 p-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div ref={qrBox} className="rounded-2xl border border-line bg-white p-2 text-[#111]">
          <QrSvg value={url} ecc="Q" className="w-full" title={url} />
        </div>
        <div className="grid content-start gap-2.5">
          <p className="font-bold">{L("رابط المنيو وكود QR", "Menu link & QR code")}</p>
          <p className="num break-all rounded-xl bg-surface-2 px-3 py-2 text-[13px]" dir="ltr">{url}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Copy />} onClick={copy}>{L("انسخ الرابط", "Copy link")}</Button>
            <Button variant="secondary" icon={<Download />} onClick={downloadQr}>{L("نزّل الـ QR", "Download QR")}</Button>
          </div>
          <p className="text-[12.5px] text-muted">{L("حط الرابط في البايو على إنستجرام وفيسبوك، واطبع الـ QR على الكاشير والترابيزات. كود QR لكل ترابيزة (طلب من الترابيزة) في الإعدادات ← أكواد QR.", "Put the link in your Instagram/Facebook bio and print the QR for the counter and tables. Per-table QR codes (order from the table) are in Settings → QR codes.")}</p>
        </div>
      </Card>

      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold">{L("مين بيشوف المنيو", "Who's viewing the menu")}</p>
          <Segmented size="sm" label={L("الفترة", "Period")} value={days} onChange={setDays} options={[{ value: "7", label: L("٧ أيام", "7 days") }, { value: "30", label: L("٣٠ يوم", "30 days") }]} />
        </div>
        {err ? <p className="text-[13px] text-danger">{L("الإحصائيات مش متاحة دلوقتي", "Stats unavailable right now")}</p> : null}
        {stats ? (
          <>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <StatTile label={L("زيارات المنيو", "Menu visits")} value={<span className="num">{stats.visits}</span>} spark={stats.daily.map((x) => x.visits)} />
              <StatTile label={L("فتحوا صفحة إتمام الطلب", "Opened checkout")} value={<span className="num">{stats.orderClicks}</span>} tone="ok" index={1} />
              <StatTile label={L("فتحوا واتساب بطلب", "Opened WhatsApp with an order")} value={<span className="num">{stats.whatsapp}</span>} tone="brass" index={2} />
            </div>
            <BarChart
              ariaLabel={L("الزيارات في اليوم", "Visits per day")}
              height={150}
              data={stats.daily.map((x) => ({ key: x.day, label: x.day.slice(5).replace("-", "/"), value: x.visits, tip: `${x.day}: ${x.visits}` }))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <TopList title={L("أكتر أصناف اتفتحت", "Most opened dishes")} rows={stats.topItems.map((x) => ({ name: itemName(x.id), hits: x.hits }))} empty={L("لسه مفيش", "None yet")} lang={lang} />
              <TopList title={L("أكتر أقسام اتشافت", "Most viewed sections")} rows={stats.topCategories.map((x) => ({ name: catName(x.id), hits: x.hits }))} empty={L("لسه مفيش", "None yet")} lang={lang} />
            </div>
          </>
        ) : null}
      </Card>
      <p className="text-[12px] text-faint">{L("بنعد الزيارات بس من غير أي بيانات شخصية عن الزبون.", "We count visits only, with no personal data about guests.")}</p>
    </div>
  );
}

function TopList({ title, rows, empty }: { title: string; rows: { name: string; hits: number }[]; empty: string; lang: "ar" | "en" }) {
  const max = Math.max(1, ...rows.map((r) => r.hits));
  return (
    <div className="rounded-2xl border border-line p-3">
      <p className="mb-2 text-[13.5px] font-bold">{title}</p>
      {rows.length ? (
        <ul className="grid gap-1.5">
          {rows.map((r) => (
            <li key={r.name} className="grid gap-1">
              <span className="flex justify-between text-[13px]">
                <span className="truncate">{r.name}</span>
                <span className="num text-muted">{r.hits}</span>
              </span>
              <span className="h-1.5 rounded-full bg-surface-3">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.hits / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-muted">{empty}</p>
      )}
    </div>
  );
}

