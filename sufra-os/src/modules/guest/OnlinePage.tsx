import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Bike, CalendarClock, CalendarDays, Clock3, CreditCard, MapPin, Phone, ShoppingBag, Smartphone, Store, Wallet } from "lucide-react";
import type { OrderMode } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { loadJSON, saveJSON } from "@/lib/storage";
import { Button, Input, Money, Segmented, useToast } from "@/ui";
import { Mark } from "@/shell/Logo";
import { HERO_IMAGE } from "./data/images";
import { openState, pickupSlots, PICKUP_MINUTES, venueMinutes } from "./data/venue";
import { cartCount, cartTotals, type MenuItemView } from "./cart";
import { normalizePhone, type PayChoice } from "./api/service";
import { pickProvider } from "./pay";
import { getNotifier } from "./notify/notifier";
import { rememberOptIn } from "./notify/optIn";
import { GuestProvider, useGuest } from "./ui/context";
import { GuestToggles, Photo, TotalsList } from "./ui/bits";
import { ContactRestaurant } from "@/modules/ops/support/ContactRestaurant";
import { MenuBrowser } from "./ui/Menu";
import { PromoStrip } from "@/modules/marketing/guest/PromoStrip";
import { CouponBox } from "@/modules/marketing/guest/CouponBox";
import { PromoPublic } from "@/modules/marketing/guest/api";
import { useRepo } from "@/data/hooks";
import { ItemSheet } from "./ui/ItemSheet";
import { CartBar, CartSheet } from "./ui/Cart";
import { SmartWaiter, useGuestSettings } from "./waiter/SmartWaiter";
import { LoyaltyBadge } from "./ui/LoyaltyBadge";
import { VoiceChatLink } from "@/modules/voice/guest/GuestSpeak"; // Voice & Conversations: mic → voice waiter
import { formatMoney, type Units } from "@/lib/money";
import { uuid } from "@/lib/id";
import type { PromoResult } from "@/lib/promo";
import { zoneFee, zoneFor } from "@/modules/delivery/geo";
import { LocateFixed } from "lucide-react";

type Kind = "delivery" | "takeaway" | "later";

interface Profile {
  name: string;
  phone: string;
  address: string;
  notes: string;
  zoneId: string;
}
const PROFILE_KEY = "sufra-guest.profile";
const WA_WORDING = { ar: "ابعتولي حالة الطلب على واتساب", en: "Send me order updates on WhatsApp" };

/** Online ordering: /r/:slug — delivery, takeaway now, or pickup at a time. */
export default function OnlinePage() {
  const { restaurantSlug = "" } = useParams();
  return (
    <GuestProvider slug={restaurantSlug} tableCode={null}>
      <OnlineView />
    </GuestProvider>
  );
}

function OnlineView() {
  const { slug, menu, venue, svc, cart, clearCart } = useGuest();
  const { L, loc, lang } = useT();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [item, setItem] = useState<MenuItemView | null>(null);
  // ?cart=1: arriving from the restaurant's digital menu (/r/:slug/m) with a cart already filled
  const [search] = useSearchParams();
  const [cartOpen, setCartOpen] = useState(() => search.get("cart") === "1" && cart.length > 0);
  const [kind, setKind] = useState<Kind>("delivery");
  const [profile, setProfile] = useState<Profile>(() => ({ name: "", phone: "", address: "", notes: "", zoneId: venue.zones[0]?.id ?? "", ...loadJSON<Partial<Profile>>(PROFILE_KEY, {}) }));
  const [slot, setSlot] = useState("");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PayChoice>("cash");
  const [tried, setTried] = useState(false);
  const [placing, setPlacing] = useState(false);
  // WhatsApp status updates are opt-in: unticked until the guest chooses (QA SUF-04)
  const [waOptIn, setWaOptIn] = useState(false);
  const [now, setNow] = useState(() => venueMinutes(new Date(), venue.timezone));
  useEffect(() => {
    const id = setInterval(() => setNow(venueMinutes(new Date(), venue.timezone)), 60_000);
    return () => clearInterval(id);
  }, [venue.timezone]);
  useEffect(() => {
    document.title = `${loc(menu.restaurant.name)} · ${L("اطلب أونلاين", "Order online")}`;
  }, [menu, loc, L]);

  const hours = venue.branch?.hours ?? null;
  const st = openState(hours, now);
  const slots = useMemo(() => pickupSlots(hours, now), [hours, now]);
  useEffect(() => {
    if (kind === "later" && !slots.includes(slot)) setSlot(slots[1] ?? slots[0] ?? "");
  }, [kind, slots, slot]);

  const zone = venue.zones.find((z) => z.id === profile.zoneId) ?? null;
  const mode: OrderMode = kind === "delivery" ? "delivery" : "takeaway";
  // free-delivery threshold + zone by GPS come from the delivery-zones editor (src/modules/delivery)
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const locate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const g = { lat: p.coords.latitude, lng: p.coords.longitude };
        setGps(g);
        const hit = zoneFor(g, venue.zones.map((z) => ({ ...z, geometry: z.geometry ?? null, hours: z.hours ?? null, active: true, sort: 0 })));
        if (hit) set({ zoneId: hit.id });
        else toast({ title: L("موقعك برّه مناطق التوصيل", "Your location is outside our delivery area"), tone: "warn" });
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };
  const fee = kind === "delivery" && zone ? zoneFee(zone, cartTotals(menu, cart, { mode, tax: venue.tax, deliveryFee: 0 }).subtotal) : 0;
  const totals = cartTotals(menu, cart, { mode, tax: venue.tax, deliveryFee: fee });
  // marketing: coupon codes + automatic offers, applied to the order after it is placed (line discounts before tax)
  const repo = useRepo();
  const promoApi = useMemo(() => new PromoPublic(repo), [repo]);
  const [codes, setCodes] = useState<string[]>([]);
  // what the guest SAW in the coupon box: the order is placed only at this saving (QA SUF-03)
  const [promoSeen, setPromoSeen] = useState<PromoResult | null>(null);
  const saving = (r: PromoResult | null): Units => (r ? r.discount + r.deliveryDiscount : 0);
  // one key per checkout attempt (same payload ⇒ same key ⇒ same order on retry / double tap)
  const attempt = useRef<{ sig: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const minOk = kind !== "delivery" || !zone || totals.subtotal >= zone.minOrder;
  const phoneOk = !!normalizePhone(profile.phone);
  const online = !!pickProvider(svc.local ? "local" : "supabase");
  const n = cartCount(cart);
  const guestSettings = useGuestSettings(svc, slug);
  const set = (p: Partial<Profile>) => setProfile((x) => ({ ...x, ...p }));

  const place = async () => {
    setTried(true);
    if (!st.open || !profile.name.trim() || !phoneOk || (kind === "delivery" && (!zone || !profile.address.trim())) || !minOk || (kind === "later" && !slot)) return;
    if (inFlight.current) return; // second tap while the first is on its way
    inFlight.current = true;
    setPlacing(true);
    try {
      // re-price the offers NOW: an expired / used-up / wrong code must not change the total behind the guest's back
      if (codes.length || promoSeen?.applied.length) {
        let fresh: PromoResult;
        try {
          fresh = await promoApi.checkCart(slug, menu, cart, { mode, channel: "online", deliveryFee: fee, codes, phone: profile.phone });
        } catch {
          toast({ title: L("مقدرناش نتأكد من العرض دلوقتي — جرّب تاني", "Couldn't confirm the offer right now — try again"), tone: "error" });
          return;
        }
        if (saving(fresh) !== saving(promoSeen)) {
          setPromoSeen(fresh);
          const newTotal = Math.max(0, totals.total - saving(fresh));
          toast({
            title: L("العرض اتغيّر", "The offer changed"),
            description: L(`الإجمالي بقى ${formatMoney(newTotal, { lang })} تقريبًا — راجع واضغط تأكيد تاني.`, `The total is now about ${formatMoney(newTotal, { lang })} — check it and confirm again.`),
            tone: "warn",
          });
          return;
        }
      }
      saveJSON(PROFILE_KEY, profile);
      let pickupAt: string | null = null;
      if (kind === "later" && slot) {
        const [h, m] = slot.split(":").map(Number);
        const mins = h * 60 + m;
        const ahead = (mins - now + 1440) % 1440;
        pickupAt = new Date(Date.now() + ahead * 60_000).toISOString();
      }
      const payload = {
        mode,
        lines: cart.map((l) => ({ itemId: l.itemId, qty: l.qty, modifierIds: l.modifierIds, notes: l.notes })),
        customer: { name: profile.name, phone: profile.phone },
        note: note.trim(),
        delivery: kind === "delivery" ? { zoneId: profile.zoneId, address: profile.address, notes: profile.notes, lat: gps?.lat ?? null, lng: gps?.lng ?? null } : null,
        pickupAt,
        payment,
      };
      const sig = JSON.stringify([slug, payload, codes]);
      if (attempt.current?.sig !== sig) attempt.current = { sig, key: uuid().replace(/-/g, "") };
      const res = await svc.placeOrder(slug, { ...payload, key: attempt.current.key });
      attempt.current = null; // placed: the next checkout is a new attempt
      const applied = await promoApi.applyToOrder(slug, res.orderId, codes, profile.phone).catch(() => "failed" as const);
      if (applied === "failed" || (applied && saving(applied) !== saving(promoSeen)))
        toast({ title: L("الخصم ماتسجلش أوتوماتيك", "The discount wasn't recorded automatically"), description: L("طلبك وصل، والمطعم هيراجع الخصم قبل التحصيل.", "Your order is in; the restaurant will check the discount before charging."), tone: "warn" });
      rememberOptIn(res.orderId, waOptIn);
      // consent for WhatsApp order updates (recorded with the exact wording; 0007_messaging.sql)
      void svc.recordConsent(slug, { phone: profile.phone, name: profile.name, source: "online_checkout", granted: waOptIn, wording: L(WA_WORDING.ar, WA_WORDING.en) }).catch(() => undefined);
      // WhatsApp "order received" — ONLY when the guest ticked the box (QA SUF-04); a logged preview until the Cloud API is connected
      if (waOptIn) void getNotifier()
        .send({
          restaurantId: venue.restaurantId,
          to: profile.phone,
          lang,
          template: "order_received",
          dedupeKey: `${res.orderId}:received`,
          vars: {
            name: profile.name.split(" ")[0],
            number: res.number,
            restaurant: loc(menu.restaurant.name),
            items: cart.map((l) => `${l.qty}× ${loc(menu.items.find((i) => i.id === l.itemId)?.name)}`).join("، "),
            total: formatMoney(Math.max(0, totals.total - saving(promoSeen)), { lang }),
            payment: payment === "online" ? L("أونلاين", "Online") : payment === "card" ? L("كارت عند الاستلام", "Card on delivery") : L("كاش عند الاستلام", "Cash on delivery"),
            link: `${window.location.origin}${import.meta.env.BASE_URL}r/${slug}/o/${res.orderId}`,
          },
        })
        .catch(() => undefined);
      clearCart();
      setCartOpen(false);
      startTransition(() => void navigate(`/r/${slug}/o/${res.orderId}${payment === "online" ? "?pay=1" : ""}`));
    } catch (e) {
      const m = (e as Error).message;
      toast({ title: m === "item_unavailable" ? L("في صنف خلص — راجع طلبك", "An item just sold out — check your order") : L("الطلب ماوصلش، جرّب تاني", "Couldn't place the order, try again"), tone: "error" });
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  };

  const etaText = kind === "delivery" && zone ? L(`${zone.etaMin}–${zone.etaMax} دقيقة`, `${zone.etaMin}–${zone.etaMax} min`) : kind === "takeaway" ? L(`جاهز خلال ~${PICKUP_MINUTES} دقيقة`, `Ready in ~${PICKUP_MINUTES} min`) : slot ? L(`استلام الساعة ${slot}`, `Pickup at ${slot}`) : "";

  const orderType = (
    <div className="grid gap-3 rounded-[24px] border border-line bg-surface p-4 shadow-sf-sm">
      <Segmented
        block
        label={L("نوع الطلب", "Order type")}
        value={kind}
        onChange={setKind}
        options={[
          { value: "delivery", label: L("توصيل", "Delivery"), icon: <Bike /> },
          { value: "takeaway", label: L("تيك أواي", "Takeaway"), icon: <ShoppingBag /> },
          { value: "later", label: L("بميعاد", "Schedule"), icon: <CalendarClock /> },
        ]}
      />
      {kind === "delivery" ? (
        <div className="grid gap-2.5">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar" role="radiogroup" aria-label={L("المنطقة", "Area")}>
            {venue.zones.some((z) => z.geometry) ? (
              <button type="button" onClick={locate} aria-pressed={!!gps} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold", gps ? "border-ok bg-ok-soft text-ok" : "border-line")}>
                <LocateFixed className={cn("size-4", locating && "animate-pulse")} /> {gps ? L("موقعي ✓", "My location ✓") : L("موقعي", "My location")}
              </button>
            ) : null}
            {venue.zones.map((z) => (
              <button key={z.id} type="button" role="radio" aria-checked={profile.zoneId === z.id} onClick={() => set({ zoneId: z.id })} className={cn("h-9 shrink-0 rounded-full border px-3.5 text-[13.5px] font-semibold transition-colors", profile.zoneId === z.id ? "border-primary bg-primary-soft text-primary" : "border-line hover:border-line-strong")}>
                {loc(z.name)}
              </button>
            ))}
          </div>
          {zone ? (
            <div className="grid grid-cols-3 gap-2 text-center">
              <Fact label={zone.freeOver ? L(`مجاني فوق ${formatMoney(zone.freeOver, { lang, compact: true })}`, `Free over ${formatMoney(zone.freeOver, { lang, compact: true })}`) : L("التوصيل", "Delivery")} value={fee === 0 && zone.fee > 0 ? <span className="text-ok">{L("مجاني", "Free")}</span> : <Money value={zone.fee} compact />} />
              <Fact label={L("أقل طلب", "Min. order")} value={<Money value={zone.minOrder} compact />} />
              <Fact label={L("الوقت", "ETA")} value={<span className="num" dir="ltr">{zone.etaMin}–{zone.etaMax}′</span>} />
            </div>
          ) : null}
        </div>
      ) : kind === "takeaway" ? (
        <p className="flex items-center gap-2 text-[13.5px] text-muted">
          <Store className="size-4 shrink-0 text-primary" />
          {L(`جاهز خلال ~${PICKUP_MINUTES} دقيقة من فرع`, `Ready in ~${PICKUP_MINUTES} min at`)} {venue.branch ? loc(venue.branch.name) : ""}
        </p>
      ) : (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar" role="radiogroup" aria-label={L("ميعاد الاستلام", "Pickup time")}>
          {slots.length ? (
            slots.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={slot === s} onClick={() => setSlot(s)} className={cn("num h-10 shrink-0 rounded-xl border px-3.5 text-[14px] font-semibold transition-colors", slot === s ? "border-primary bg-primary text-primary-ink" : "border-line")}>
                {s}
              </button>
            ))
          ) : (
            <p className="text-[13.5px] text-muted">{L("مفيش مواعيد متاحة النهارده", "No slots left today")}</p>
          )}
        </div>
      )}
    </div>
  );

  const checkoutFields = (
    <div className="grid gap-4">
      <div className="rounded-2xl bg-surface-2 px-4 py-3 text-[13.5px]">
        <span className="font-semibold">{kind === "delivery" ? L("توصيل", "Delivery") : kind === "takeaway" ? L("تيك أواي", "Takeaway") : L("استلام بميعاد", "Pickup later")}</span>
        <span className="text-muted"> · {etaText}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={L("الاسم", "Name")} value={profile.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" error={tried && !profile.name.trim() ? L("مطلوب", "Required") : undefined} />
        <Input label={L("الموبايل", "Mobile")} value={profile.phone} onChange={(e) => set({ phone: e.target.value })} inputMode="tel" autoComplete="tel" dir="ltr" placeholder="01xxxxxxxxx" error={tried && !phoneOk ? L("رقم موبايل مصري صحيح", "A valid Egyptian mobile") : undefined} hint={L("للتواصل بخصوص الطلب ده بس", "Only to contact you about this order")} />
      </div>
      <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px]">
        <input type="checkbox" className="size-5 accent-[var(--sf-primary)]" checked={waOptIn} onChange={(e) => setWaOptIn(e.target.checked)} />
        <span>{L(WA_WORDING.ar, WA_WORDING.en)} <span className="text-muted">{L("— تقدر توقفها بكلمة «وقف»", "— reply STOP any time")}</span></span>
      </label>
      {kind === "delivery" ? (
        <div className="grid gap-3">
          <Input label={L("العنوان", "Address")} icon={<MapPin />} value={profile.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" placeholder={L("الشارع ورقم العمارة", "Street and building")} error={tried && !profile.address.trim() ? L("مطلوب", "Required") : undefined} />
          <Input label={L("الدور / الشقة / علامة مميزة", "Floor / flat / landmark")} value={profile.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={L("الدور ٣ شقة ٧ — جنب الصيدلية", "3rd floor, flat 7 — next to the pharmacy")} />
        </div>
      ) : null}
      <label className="grid gap-1.5">
        <span className="text-[13px] font-semibold text-ink-2">{L("ملاحظات على الطلب", "Order notes")}</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} className="resize-none rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[15px] outline-none focus:border-primary focus:shadow-[var(--sf-glow)]" placeholder={L("مثلًا: رن الجرس مرة واحدة", "e.g. ring once")} />
      </label>
      <div className="grid gap-2">
        <span className="text-[13px] font-semibold text-ink-2">{L("الدفع", "Payment")}</span>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={L("الدفع", "Payment")}>
          {(
            [
              { v: "cash", icon: <Wallet />, ar: kind === "delivery" ? "كاش عند الاستلام" : "كاش في الفرع", en: kind === "delivery" ? "Cash on delivery" : "Cash at pickup" },
              { v: "card", icon: <CreditCard />, ar: "كارت عند الاستلام", en: "Card on arrival" },
              ...(online ? [{ v: "online", icon: <Smartphone />, ar: "ادفع أونلاين", en: "Pay online" }] : []),
            ] as { v: PayChoice; icon: React.ReactNode; ar: string; en: string }[]
          ).map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={payment === o.v} onClick={() => setPayment(o.v)} className={cn("flex h-12 items-center gap-2.5 rounded-xl border px-3 text-start text-[14px] font-semibold transition-colors [&_svg]:size-5", payment === o.v ? "border-primary bg-primary-soft text-primary" : "border-line hover:border-line-strong [&_svg]:text-muted")}>
              {o.icon}
              {L(o.ar, o.en)}
            </button>
          ))}
        </div>
      </div>
      <CouponBox mode={mode} channel="online" deliveryFee={fee} phone={profile.phone} onChange={(c, r) => {
          setCodes(c);
          setPromoSeen(r);
        }} />
      {!minOk && zone ? (
        <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] font-semibold text-warn">
          {L("أقل طلب للمنطقة دي", "Minimum order for this area is")} <Money value={zone.minOrder} compact /> — {L("زوّد", "add")} <Money value={zone.minOrder - totals.subtotal} />
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-dvh bg-bg pb-32">
      <header className="relative">
        <Photo src={HERO_IMAGE} alt="" eager className="h-[300px] w-full sm:h-[360px]">
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(0_0_0/0.5)_0%,rgb(0_0_0/0.08)_35%,rgb(0_0_0/0.78)_100%)]" />
        </Photo>
        <div className="absolute inset-x-0 top-0 mx-auto flex max-w-6xl items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+12px)]">
          <span className="rounded-full bg-black/30 p-1 backdrop-blur-md">
            <Mark className="size-8" />
          </span>
          <div className="flex items-center gap-1.5">
            <ContactRestaurant glass slug={slug} fallbackPhone={venue.branch?.phone ?? venue.phone} />
            <GuestToggles glass />
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-4 pb-6 text-white">
          <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-bold backdrop-blur-md", st.open ? "bg-ok/85" : "bg-black/50")}>
            <span className={cn("size-2 rounded-full", st.open ? "animate-pulse bg-white" : "bg-danger")} />
            {st.open ? L("مفتوح دلوقتي", "Open now") : L("مقفول دلوقتي", "Closed now")}
            {hours ? <span className="num font-semibold opacity-85">· <span dir="ltr">{hours.open}–{hours.close}</span></span> : null}
          </span>
          <h1 className="mt-2 text-[32px] leading-tight drop-shadow-sm sm:text-[40px]">{loc(menu.restaurant.name)}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-white/85">
            {venue.branch ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" />
                {loc(venue.branch.address)}
              </span>
            ) : null}
            {venue.phone ? (
              <a href={`tel:${venue.phone}`} className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                <Phone className="size-3.5" />
                <span className="num" dir="ltr">{venue.phone}</span>
              </a>
            ) : null}
          </p>
          <div className="mt-3 flex gap-2">
            <Link to={`/r/${slug}/book`} className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-[14px] font-bold text-[#16211e] shadow transition active:scale-95">
              <CalendarDays className="size-4" />
              {L("احجز ترابيزة", "Book a table")}
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-6 lg:px-4">
        <div className="min-w-0">
          <div className="mx-auto -mt-3 max-w-2xl px-4 pb-1 lg:px-0 relative z-10">{orderType}</div>
          {!st.open ? (
            <div className="mx-auto mt-3 max-w-2xl px-4 lg:px-0">
              <p className="flex items-center gap-2 rounded-2xl bg-warn-soft px-4 py-3 text-[13.5px] font-semibold text-warn">
                <Clock3 className="size-4" />
                {st.opensInMin !== null ? L(`بنفتح كمان ${Math.floor(st.opensInMin / 60)}س ${st.opensInMin % 60}د — تقدر تتفرج على المنيو`, `Opens in ${Math.floor(st.opensInMin / 60)}h ${st.opensInMin % 60}m — browse the menu meanwhile`) : L("مقفول دلوقتي", "Closed now")}
              </p>
            </div>
          ) : null}
          <MenuBrowser onOpen={setItem} header={<PromoStrip slug={slug} placement="online_top" mode={mode} className="mb-5" onItem={(id) => { const it = menu.items.find((x) => x.id === id); if (it) setItem(it); }} />} />
        </div>

        {/* desktop cart */}
        <aside className="hidden lg:block">
          <div className="sticky top-4 mt-6 grid max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto rounded-[24px] border border-line bg-surface p-5 shadow-sf thin-scrollbar">
            <p className="font-display text-[20px]">{L("طلبك", "Your order")}</p>
            {n ? (
              <>
                <ul className="grid gap-2 text-[14px]">
                  {cart.map((l) => {
                    const it = menu.items.find((i) => i.id === l.itemId);
                    return (
                      <li key={l.key} className="flex justify-between gap-2">
                        <span>
                          <span className="num text-muted">{l.qty}× </span>
                          {loc(it?.name)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <TotalsList totals={totals} vatRate={venue.tax.vatRate} big={false} />
                <Button size="lg" block onClick={() => setCartOpen(true)} disabled={!st.open}>
                  {L("كمّل الطلب", "Checkout")}
                </Button>
              </>
            ) : (
              <p className="py-6 text-center text-[14px] text-muted">{L("اختار أكلك من المنيو", "Pick something from the menu")}</p>
            )}
          </div>
        </aside>
      </div>
      <p className="mt-10 text-center text-[12px] text-faint">{L("بنظام سُفرة", "Powered by Sufra")}</p>

      <div className="lg:hidden">
        <CartBar onOpen={() => setCartOpen(true)} mode={mode} deliveryFee={fee} />
      </div>
      <SmartWaiter mode="online" settings={guestSettings} offset={n ? 72 : 0} speakSlot={<VoiceChatLink />} loyaltySlot={<LoyaltyBadge svc={svc} slug={slug} />} />
      <ItemSheet item={item} onClose={() => setItem(null)} />
      <CartSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        mode={mode}
        deliveryFee={fee}
        action={
          <Button size="lg" block loading={placing} disabled={!st.open || !n} onClick={place}>
            {!st.open ? L("مقفول دلوقتي", "Closed now") : payment === "online" ? L("كمّل للدفع", "Continue to payment") : L("أكّد الطلب", "Place order")}
          </Button>
        }
      >
        {checkoutFields}
      </CartSheet>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-2 px-2 py-2">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="text-[14.5px] font-bold">{value}</p>
    </div>
  );
}
