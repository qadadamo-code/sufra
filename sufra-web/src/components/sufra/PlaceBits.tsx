/**
 * Real-data building blocks for place pages and cards: the place's logo (with a monogram fallback), Commons photo
 * credits, keyless Google Maps (click-to-load embed + links), social links, hotel stars and the "claim this place" CTA.
 * Nothing here needs a Google key: the embed is the public `output=embed` map and the links are Maps URLs.
 */
import { useState } from "react";
import { AtSign, Camera, ExternalLink, MapPinned, Music2, Navigation, Store, ThumbsUp } from "lucide-react";
import { areaName, cityName, cityOf, type RealPhoto, type Restaurant } from "@/lib/data";
import { directionsUrl, type LatLng } from "@/lib/geo";
import { useLang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** "© Marsupium · CC BY 4.0" */
export const photoCredit = (p: RealPhoto) => `${p.author ? `© ${p.author} · ` : ""}${p.license}`;

/** Small round logo: the place's own icon (website / Wikidata), else a monogram in a stable tint. */
export function PlaceLogo({ r, size = 40, className }: { r: Restaurant; size?: number; className?: string }) {
  const { lang } = useLang();
  const [broken, setBroken] = useState(false);
  const name = r[lang] || r.en;
  const initial = (name || "؟").trim().replace(/^(ال|the\s+)/i, "").charAt(0).toUpperCase();
  const show = r.logo?.url && !broken;
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center overflow-hidden rounded-full border bg-card shadow-sm", className)}
      style={{ width: size, height: size }}
      title={show ? (r.logo?.source === "wikidata" ? "Logo: Wikimedia Commons" : lang === "ar" ? "اللوجو من موقع المكان" : "Logo from the place's website") : undefined}
    >
      {show ? (
        <img src={r.logo!.url} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-contain p-[12%]" />
      ) : (
        <span aria-hidden className="font-display font-bold text-primary" style={{ fontSize: size * 0.42 }}>
          {initial}
        </span>
      )}
    </span>
  );
}

/** Keyless Google Maps links. "Open" searches by name + area (finds the listing); directions go to the exact pin. */
export function googleMapsUrls(r: Restaurant, origin: LatLng | null) {
  const q = `${r.en}, ${areaName(r.area, "en")}, ${cityName(cityOf(r), "en")}, Egypt`;
  return {
    open: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`,
    directions: directionsUrl(origin, r, "driving"),
    embed: `https://www.google.com/maps?q=${r.lat.toFixed(6)},${r.lng.toFixed(6)}(${encodeURIComponent(r.en)})&z=17&output=embed`,
  };
}

/** A Google map of the place — loaded only when the visitor asks for it (keeps the page light; no key). */
export function GoogleMapEmbed({ r, origin, className }: { r: Restaurant; origin: LatLng | null; className?: string }) {
  const { L, lang } = useLang();
  const [on, setOn] = useState(false);
  const u = googleMapsUrls(r, origin);
  return (
    <div className={cn("relative overflow-hidden rounded-[24px] border bg-surface-2", className)}>
      {on ? (
        <iframe
          title={L(`خريطة جوجل لـ ${r.ar}`, `Google map of ${r.en}`)}
          src={`${u.embed}&hl=${lang}`}
          className="absolute inset-0 size-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      ) : (
        <button type="button" onClick={() => setOn(true)} className="group absolute inset-0 grid place-items-center p-6 text-center paper-grain">
          <span className="grid justify-items-center gap-2">
            <span className="grid size-14 place-items-center rounded-full bg-card text-primary shadow-sm transition-transform group-hover:scale-105">
              <MapPinned className="size-6" aria-hidden />
            </span>
            <span className="text-[15px] font-semibold">{L("اعرض المكان على خرائط جوجل", "Show on Google Maps")}</span>
            <span className="max-w-xs text-xs text-muted-foreground">{L("بتتحمّل لما تدوس بس — عشان الصفحة تفضل خفيفة.", "Loads only when you tap — keeps the page light.")}</span>
          </span>
        </button>
      )}
    </div>
  );
}

export function GoogleMapsButtons({ r, origin, className }: { r: Restaurant; origin: LatLng | null; className?: string }) {
  const { L } = useLang();
  const u = googleMapsUrls(r, origin);
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <a href={u.directions} target="_blank" rel="noopener noreferrer" className="sf-btn sf-btn-primary sf-btn-sm">
        <Navigation className="size-4" aria-hidden />
        {L("الاتجاهات على جوجل", "Directions")}
      </a>
      <a href={u.open} target="_blank" rel="noopener noreferrer" className="sf-btn sf-btn-ghost sf-btn-sm bg-card">
        <ExternalLink className="size-4" aria-hidden />
        {L("افتح في خرائط جوجل", "Open in Google Maps")}
      </a>
    </div>
  );
}

// (Lucide has no brand logos any more — neutral glyphs + the network name)
const SOCIAL_ICON = { facebook: ThumbsUp, instagram: Camera, twitter: AtSign, tiktok: Music2 } as const;
const SOCIAL_NAME = { facebook: "Facebook", instagram: "Instagram", twitter: "X", tiktok: "TikTok" } as const;
export function SocialLinks({ r, className }: { r: Restaurant; className?: string }) {
  const entries = Object.entries(r.socials ?? {}) as [keyof typeof SOCIAL_ICON, string][];
  if (!entries.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {entries.map(([k, url]) => {
        const Icon = SOCIAL_ICON[k] ?? ExternalLink;
        return (
          <a key={k} href={url} target="_blank" rel="noopener noreferrer" className="sf-btn sf-btn-ghost sf-btn-sm bg-card" lang="en">
            <Icon className="size-4" aria-hidden />
            {SOCIAL_NAME[k] ?? k}
          </a>
        );
      })}
    </div>
  );
}

export function HotelStars({ stars, className }: { stars: number | null | undefined; className?: string }) {
  const { L } = useLang();
  if (!stars) return null;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[13px] font-semibold text-brass", className)} aria-label={L(`${stars} نجوم`, `${stars} stars`)} title={L("التصنيف حسب OpenStreetMap", "Rating per OpenStreetMap")}>
      {"★".repeat(Math.round(stars))}
    </span>
  );
}

/** "هل أنت صاحب المطعم؟" → the existing business sign-up. */
export function ClaimCta({ r, className }: { r: Restaurant; className?: string }) {
  const { L } = useLang();
  const hotel = r.kind === "hotel";
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-primary/40 bg-primary-soft/40 p-4", className)}>
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-full bg-card text-primary">
          <Store className="size-5" aria-hidden />
        </span>
        <div>
          <p className="font-semibold">{hotel ? L("هل أنت صاحب الفندق؟", "Do you run this hotel?") : L("هل أنت صاحب المطعم؟", "Do you own this place?")}</p>
          <p className="text-sm text-muted-foreground">{hotel ? L("سجّل وحدّث بياناتك وصورك على سُفرة.", "Sign up to update your details and photos on Sufra.") : L("سجّل وأضف منيوك وصورك الحقيقية — ببلاش.", "Sign up and add your real menu and photos — free.")}</p>
        </div>
      </div>
      <a href={`#/business/signup?claim=${encodeURIComponent(r.slug)}`} className="sf-btn sf-btn-primary sf-btn-sm">
        {hotel ? L("سجّل الفندق", "Claim this hotel") : L("سجّل وأضف منيوك", "Claim & add your menu")}
      </a>
    </div>
  );
}
