/** Sponsored slots on the marketplace — always labelled «مُموَّل» / Sponsored (spec §6). */
import { useEffect, useMemo, useState } from "react";
import { Megaphone } from "lucide-react";
import { RestaurantCard } from "@/components/sufra/bits";
import { bySlug, places, type Restaurant } from "@/lib/data";
import { useLang } from "@/lib/i18n";
import { load, save } from "@/lib/storage";
import { cairoDate, pickSponsored, recordSeen, SPONSORED_LABEL, type SponsoredAd, type SponsoredPlacement } from "@/lib/sponsored";
import { SPONSORED_ADS } from "@/lib/sponsored-config";
import { loadSponsoredFeed, reportAdEvent } from "@/lib/sponsored-remote";

const KEY = "sufra.sponsored.seen";
const KNOWN = new Set(places.map((p) => p.slug));

function useSponsored(placement: SponsoredPlacement, city: string, now: Date, filters: { area?: string | null; cuisine?: string | null; exclude?: string[] } = {}) {
  const date = cairoDate(now);
  const key = `${placement}|${city}|${filters.area ?? ""}|${filters.cuisine ?? ""}|${(filters.exclude ?? []).join(",")}|${date}`;
  // static list first (instant, works offline); swapped for lg_public_sponsored when configured and reachable
  const [ads, setAds] = useState<SponsoredAd[]>(SPONSORED_ADS);
  useEffect(() => {
    let alive = true;
    loadSponsoredFeed({ city, area: filters.area, cuisine: filters.cuisine }).then((list) => alive && setAds(list), () => undefined);
    return () => {
      alive = false;
    };
  }, [city, filters.area, filters.cuisine]);
  const picked = useMemo(() => {
    const st = load<{ date: string; seen: Record<string, number> } | null>(KEY, null);
    return pickSponsored(ads, { placement, city, area: filters.area, cuisine: filters.cuisine, date }, { known: KNOWN, seen: st && st.date === date ? st.seen : {}, exclude: new Set(filters.exclude ?? []) });
  }, [key, ads]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picked.length) return;
    save(KEY, recordSeen(load(KEY, null), date, picked.map((a) => a.id)));
    for (const a of picked) reportAdEvent("impression", a);
  }, [picked, date]);
  return picked.map((a) => ({ ad: a, r: bySlug[a.slug] as Restaurant })).filter((x) => x.r);
}

export function SponsoredTag({ className = "" }: { className?: string }) {
  const { L } = useLang();
  return <span className={`inline-flex items-center gap-1 rounded-full border border-brass/40 bg-brass-soft px-2 py-0.5 text-[11px] font-semibold ${className}`}><Megaphone className="size-3" aria-hidden />{L(SPONSORED_LABEL.ar, SPONSORED_LABEL.en)}</span>;
}

/** Top of the Explore results (grid or list). */
export function SponsoredRow({ city, now, area, cuisine, exclude, layout = "grid" }: { city: string; now: Date; area?: string | null; cuisine?: string | null; exclude?: string[]; layout?: "grid" | "list" }) {
  const { L } = useLang();
  const items = useSponsored("search_top", city, now, { area, cuisine, exclude });
  if (!items.length) return null;
  return (
    <div className="mb-6" aria-label={L("أماكن مُموَّلة", "Sponsored places")} role="region">
      <div className={layout === "list" ? "grid gap-3 xl:grid-cols-2" : "grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 xl:grid-cols-3"}>
        {items.map(({ ad, r }) => (
          <div key={ad.id} className="relative" onClickCapture={() => reportAdEvent("click", ad)}>
            <RestaurantCard r={r} now={now} layout={layout} />
            <SponsoredTag className="absolute start-3 top-3 z-10 shadow-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** One wide banner on Home. */
export function SponsoredBanner({ city, now }: { city: string; now: Date }) {
  const { L, lang } = useLang();
  const [item] = useSponsored("home_banner", city, now);
  if (!item) return null;
  const { ad, r } = item;
  return (
    <section className="wrap gutter mt-14 sm:mt-20" aria-label={L("إعلان مُموَّل", "Sponsored")}>
      <a href={`#/r/${r.slug}`} onClick={() => reportAdEvent("click", ad)} className="group flex flex-wrap items-center gap-4 rounded-3xl border bg-card p-4 transition-shadow hover:shadow-sf sm:p-5">
        {r.cover ? <img src={r.cover} alt="" loading="lazy" className="size-20 shrink-0 rounded-2xl object-cover sm:size-24" /> : null}
        <div className="min-w-0 flex-1">
          <SponsoredTag />
          <p className="mt-1.5 font-display text-xl font-semibold">{r[lang]}</p>
          {ad.headline ? <p className="text-muted-foreground">{L(ad.headline.ar, ad.headline.en)}</p> : null}
        </div>
        <span className="sf-btn sf-btn-primary h-10 px-4 text-sm">{L("شوف المكان", "See place")}</span>
      </a>
    </section>
  );
}

/** "مقترح ليك" sponsored rail. */
export function SponsoredRail({ city, now }: { city: string; now: Date }) {
  const { L } = useLang();
  const items = useSponsored("suggested", city, now);
  if (!items.length) return null;
  return (
    <section className="wrap gutter mt-16 sm:mt-24" aria-labelledby="sp-rail-title">
      <div className="flex items-end justify-between gap-3">
        <div>
          <SponsoredTag />
          <h2 id="sp-rail-title" className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{L("مقترح ليك", "Suggested for you")}</h2>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ ad, r }) => (
          <div key={ad.id} onClickCapture={() => reportAdEvent("click", ad)}>
            <RestaurantCard r={r} now={now} />
          </div>
        ))}
      </div>
    </section>
  );
}
