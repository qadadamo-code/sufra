/**
 * /r/:slug/m — the restaurant's own digital menu, styled by the owner in Menu Studio (/menu/studio; spec
 * docs/spec/menu-studio.md). Theme colours, cover slider, logo, social links, layout and the ordering mode
 * (Sufra checkout, one WhatsApp message, or browse only) all come from settings.guest.menu.
 * ?preview=1 (inside the studio's phone frame): shows the unsaved design the studio posts, counts nothing.
 * Preview is honoured only inside a same-origin frame AND for a signed-in staff member of THIS restaurant who
 * may edit settings (QA SUF-02) — anyone else gets the published menu or "coming soon". Ordering and WhatsApp
 * are switched off in preview. Counters (QA SUF-06): published menus only, once per visit / item / cart.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { AtSign, Clock3, Globe, Languages, MapPin, Megaphone, MessageCircle, Moon, Phone, ShoppingBag, Sun, UtensilsCrossed } from "lucide-react";
import { menuDesignOf, type MenuDesign } from "@/data/guestTypes";
import { useT } from "@/i18n/i18n";
import { useSession } from "@/auth/session";
import { useTheme } from "@/theme/theme";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { Button, EmptyState, useReduced } from "@/ui";
import { HERO_IMAGE } from "./data/images";
import { openState, venueMinutes } from "./data/venue";
import { cartTotals, lineTotal, type MenuItemView } from "./cart";
import { GuestProvider, MenuSkeleton, useGuest } from "./ui/context";
import { MenuBrowser } from "./ui/Menu";
import { ItemSheet } from "./ui/ItemSheet";
import { CartBar, CartSheet } from "./ui/Cart";
import { designVars, socialHref, waNumber, waOrderText } from "./studio/themes";

export default function MenuSitePage() {
  const { restaurantSlug = "" } = useParams();
  return (
    <GuestProvider slug={restaurantSlug} tableCode={null}>
      <MenuSite />
    </GuestProvider>
  );
}

const SOCIAL_ICON: Record<string, React.ReactNode> = { instagram: <AtSign />, facebook: <AtSign />, tiktok: <AtSign />, x: <AtSign />, maps: <MapPin />, website: <Globe /> };
const SOCIAL_NAME: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", x: "X", maps: "Maps", website: "Web" };

function MenuSite() {
  const { slug, menu, venue, svc, cart } = useGuest();
  const { L, loc, lang, setLang } = useT();
  const theme = useTheme();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const session = useSession();
  const framed = (() => {
    try {
      return window.parent !== window && window.parent.location.origin === window.location.origin;
    } catch {
      return false; // cross-origin parent
    }
  })();
  const preview = params.get("preview") === "1" && framed && session.restaurant?.id === venue.restaurantId && session.can("settings.edit");
  const [saved, setSaved] = useState<MenuDesign | null>(null);
  const [draft, setDraft] = useState<MenuDesign | null>(null);
  const [item, setItem] = useState<MenuItemView | null>(null);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void svc.guestSettings(slug).then((s) => live && setSaved(s.menu));
    return () => {
      live = false;
    };
  }, [svc, slug]);

  // studio preview: the parent page posts the unsaved design (same origin only)
  useEffect(() => {
    if (!preview) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: string; design?: unknown } | null;
      if (d?.type === "sufra-menu-design") setDraft(menuDesignOf(d.design));
    };
    window.addEventListener("message", on);
    window.parent?.postMessage({ type: "sufra-menu-ready" }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, [preview]);

  const design = draft ?? saved;
  const dark = design ? (design.dark === "auto" ? theme.dark : design.dark === "dark") : theme.dark;

  // theme colours on <html>, so sheets and dialogs (portals) follow them too
  useLayoutEffect(() => {
    if (!design) return;
    const el = document.documentElement;
    const vars = designVars(design, dark);
    const prev = Object.keys(vars).map((k) => [k, el.style.getPropertyValue(k)] as const);
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    return () => {
      for (const [k, v] of prev) (v ? el.style.setProperty(k, v) : el.style.removeProperty(k));
    };
  }, [design?.theme, design?.primary, design?.accent, dark]); // eslint-disable-line react-hooks/exhaustive-deps

  // languages the owner offers: a single language is forced, a default applies once per visit
  const langDone = useRef(false);
  useEffect(() => {
    if (!design || langDone.current) return;
    langDone.current = true;
    if (design.langs.length === 1 && design.langs[0] !== lang) setLang(design.langs[0]);
    else if (design.defaultLang !== "auto" && design.defaultLang !== lang && !sessionStorage.getItem(`sufra.m.lang.${slug}`)) setLang(design.defaultLang);
    sessionStorage.setItem(`sufra.m.lang.${slug}`, "1");
  }, [design, lang, setLang, slug]);

  useEffect(() => {
    document.title = `${loc(menu.restaurant.name)} · ${L("المنيو", "Menu")}`;
  }, [menu, loc, L]);

  // counters: published menu only, never the studio preview, each thing once per visit (refresh ≠ new visit)
  const counting = !preview && !!saved?.published;
  const hit = useCallback(
    (kind: "visit" | "category" | "item" | "order_click" | "whatsapp", ref = "") => {
      if (!counting) return;
      const key = `sufra.m.seen.${slug}.${kind}.${ref}`;
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
      } catch {
        /* storage blocked: still count, server throttles */
      }
      void svc.menuHit(slug, kind, ref);
    },
    [counting, svc, slug],
  );
  useEffect(() => hit("visit"), [hit]);
  const onCategory = useCallback((id: string) => hit("category", id), [hit]);
  const open = (i: MenuItemView) => {
    setItem(i);
    hit("item", i.id);
  };

  if (!design) return <MenuSkeleton />;
  if (!design.published && !preview)
    return (
      <div className="grid min-h-dvh place-items-center bg-bg p-6">
        <EmptyState icon={<UtensilsCrossed />} title={L("المنيو بيتجهز", "Menu coming soon")} body={L("المطعم بيجهز المنيو الرقمي، ارجع كمان شوية.", "The restaurant is preparing its digital menu. Check back soon.")} />
      </div>
    );

  const canAdd = design.ordering !== "view";
  const totals = cartTotals(menu, cart, { mode: "takeaway", tax: venue.tax });
  const wa = waNumber(design.whatsapp);
  // one count per distinct cart (pressing again with the same cart is not a new order intent)
  const cartKey = cart.map((l) => `${l.itemId}x${l.qty}`).sort().join(",").slice(0, 80);
  const menuLink = `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/r/${slug}/m`;

  const sendWhatsApp = () => {
    if (!wa) return;
    const text = waOrderText({
      restaurant: loc(menu.restaurant.name),
      lang,
      link: menuLink,
      total: formatMoney(totals.total, { lang, currency: venue.currency }),
      lines: cart.map((l) => {
        const it = menu.items.find((x) => x.id === l.itemId);
        return {
          qty: l.qty,
          name: it ? loc(it.name) : "",
          options: l.modifierIds.map((id) => menu.modifiers.find((m) => m.id === id)).filter(Boolean).map((m) => loc(m!.name)),
          notes: l.notes ?? "",
          total: formatMoney(lineTotal(menu, l), { lang, currency: venue.currency }),
        };
      }),
    });
    if (preview) return; // studio preview: nothing leaves the page
    hit("whatsapp", cartKey);
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  const toCheckout = () => {
    if (preview) return;
    hit("order_click", cartKey);
    navigate(`/r/${slug}?cart=1`);
  };

  return (
    <div className="min-h-dvh bg-bg pb-28 text-ink">
      <Hero design={design} dark={dark} onToggleDark={design.dark === "auto" ? theme.toggle : undefined} />
      {loc(design.announcement) ? (
        <div className="mx-auto mt-4 flex max-w-2xl items-center gap-2.5 rounded-2xl bg-brass-soft px-4 py-3 text-[14px] font-semibold text-brass-text max-sm:mx-4">
          <Megaphone className="size-4.5 shrink-0" aria-hidden />
          {loc(design.announcement)}
        </div>
      ) : null}
      <div className="mt-4">
        <MenuBrowser
          onOpen={open}
          dietary={design.showDietary}
          onCategory={onCategory}
          look={{ layout: design.layout, prices: design.showPrices, descriptions: design.showDescriptions, soldOut: design.showSoldOut, search: design.showSearch, popular: design.showPopular, canAdd }}
        />
      </div>
      <Footer design={design} />

      <ItemSheet item={item} onClose={() => setItem(null)} readOnly={!canAdd} facts={{ allergens: true, calories: design.showCalories }} />
      {canAdd ? (
        <>
          <CartBar onOpen={() => setCartOpen(true)} mode="takeaway" />
          <CartSheet
            open={cartOpen}
            onClose={() => setCartOpen(false)}
            mode="takeaway"
            action={
              design.ordering === "whatsapp" ? (
                <Button size="lg" block icon={<MessageCircle />} onClick={sendWhatsApp} disabled={preview || !wa || !cart.length}>
                  {wa ? L("ابعت الطلب على واتساب", "Send order on WhatsApp") : L("رقم واتساب المطعم مش متسجل", "Restaurant WhatsApp not set")}
                </Button>
              ) : (
                <Button size="lg" block icon={<ShoppingBag />} onClick={toCheckout} disabled={preview || !cart.length}>
                  {L("كمّل الطلب", "Continue to checkout")}
                </Button>
              )
            }
            footerNote={preview ? L("دي معاينة — الطلب مقفول هنا.", "Preview — ordering is off here.") : design.ordering === "whatsapp" ? L("هيفتح واتساب برسالة فيها طلبك، والمطعم بيأكد معاك.", "WhatsApp opens with your order; the restaurant confirms with you.") : undefined}
          />
        </>
      ) : null}
    </div>
  );
}

function Hero({ design, dark, onToggleDark }: { design: MenuDesign; dark: boolean; onToggleDark?: () => void }) {
  const { menu, venue } = useGuest();
  const { L, loc, lang, toggleLang } = useT();
  const reduced = useReduced();
  const covers = design.covers.length ? design.covers : [HERO_IMAGE];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (covers.length < 2 || reduced) return;
    const id = setInterval(() => setI((x) => (x + 1) % covers.length), 5000);
    return () => clearInterval(id);
  }, [covers.length, reduced]);
  const hours = venue.branch?.hours ?? null;
  const st = useMemo(() => openState(hours, venueMinutes(new Date(), venue.timezone)), [hours, venue.timezone]);
  const pill = "inline-flex h-10 items-center gap-1.5 rounded-full bg-black/35 px-3 text-[13.5px] font-semibold text-white backdrop-blur-md transition hover:bg-black/45 active:scale-95 [&_svg]:size-[18px]";
  return (
    <header className="relative">
      <div className="relative h-[260px] overflow-hidden sm:h-[320px]">
        <AnimatePresence initial={false}>
          <motion.img
            key={covers[i % covers.length]}
            src={covers[i % covers.length]}
            alt=""
            className="absolute inset-0 size-full object-cover"
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.8 }}
          />
        </AnimatePresence>
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/10" />
        <div className="absolute inset-x-0 top-0 flex items-center justify-end gap-1.5 p-4">
          {design.langs.length > 1 ? (
            <button type="button" className={pill} onClick={toggleLang} aria-label={lang === "ar" ? "English" : "العربية"}>
              <Languages />
              <span>{lang === "ar" ? "EN" : "ع"}</span>
            </button>
          ) : null}
          {onToggleDark ? (
            <button type="button" className={cn(pill, "w-10 justify-center px-0")} onClick={onToggleDark} aria-label={dark ? L("فاتح", "Light") : L("غامق", "Dark")}>
              {dark ? <Sun /> : <Moon />}
            </button>
          ) : null}
        </div>
        {covers.length > 1 ? (
          <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5" role="tablist" aria-label={L("صور الغلاف", "Cover photos")}>
            {covers.map((c, k) => (
              <button key={c.slice(-24) + k} type="button" role="tab" aria-selected={k === i % covers.length} aria-label={`${k + 1}`} onClick={() => setI(k)} className={cn("h-1.5 rounded-full bg-white/60 transition-all", k === i % covers.length ? "w-6 bg-white" : "w-1.5")} />
            ))}
          </div>
        ) : null}
      </div>
      <div className="relative mx-auto -mt-12 flex max-w-2xl items-end gap-3.5 px-4">
        <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-[26px] border-4 border-bg bg-surface shadow-sf-lg">
          {design.logo ? <img src={design.logo} alt="" className="size-full object-cover" /> : <span className="text-[34px] font-black text-primary">{loc(menu.restaurant.name).slice(0, 1)}</span>}
        </div>
      </div>
      <div className="mx-auto max-w-2xl px-4 pt-3">
        <h1 className="text-[25px] leading-tight font-black sm:text-[30px]">{loc(menu.restaurant.name)}</h1>
        {loc(design.tagline) ? <p className="mt-1 text-[15px] leading-relaxed text-ink-2">{loc(design.tagline)}</p> : null}
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px]">
          {design.showHours ? (
            <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-semibold", st.open ? "bg-ok-soft text-ok" : "bg-danger-soft text-danger")}>
              <Clock3 className="size-4" aria-hidden />
              {st.open ? L("مفتوح دلوقتي", "Open now") : L("مقفول دلوقتي", "Closed now")}
              {hours ? <span className="num font-normal opacity-80">· {hours.open}–{hours.close}</span> : null}
            </span>
          ) : null}
          <Socials design={design} />
        </div>
      </div>
    </header>
  );
}

function Socials({ design }: { design: MenuDesign }) {
  const { venue } = useGuest();
  const links = Object.entries(design.socials)
    .map(([k, v]) => ({ k, href: socialHref(k, v) }))
    .filter((x): x is { k: string; href: string } => !!x.href);
  const phone = venue.branch?.phone ?? venue.phone;
  const wa = waNumber(design.whatsapp);
  const chip = "inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 font-semibold text-ink-2 transition hover:border-line-strong [&_svg]:size-4";
  return (
    <>
      {phone ? (
        <a className={chip} href={`tel:${phone}`}>
          <Phone aria-hidden />
          <span className="num" dir="ltr">{phone}</span>
        </a>
      ) : null}
      {wa ? (
        <a className={chip} href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">
          <MessageCircle aria-hidden />
          WhatsApp
        </a>
      ) : null}
      {links.map((x) => (
        <a key={x.k} className={chip} href={x.href} target="_blank" rel="noopener noreferrer">
          {SOCIAL_ICON[x.k]}
          {SOCIAL_NAME[x.k]}
        </a>
      ))}
    </>
  );
}

function Footer({ design }: { design: MenuDesign }) {
  const { venue, menu } = useGuest();
  const { L, loc } = useT();
  const address = venue.branch ? loc(venue.branch.address) : "";
  return (
    <footer className="mx-auto mt-12 max-w-2xl px-4 text-center text-[13px] text-muted">
      <p className="font-bold text-ink-2">{loc(menu.restaurant.name)}</p>
      {address ? (
        <p className="mt-1 inline-flex items-center gap-1">
          <MapPin className="size-3.5" aria-hidden />
          {address}
        </p>
      ) : null}
      {design.hideBranding ? null : <p className="mt-4 text-[12px] text-faint">{L("المنيو معمول على سُفرة", "Menu powered by Sufra")}</p>}
    </footer>
  );
}
