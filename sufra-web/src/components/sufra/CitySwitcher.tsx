import { cities, type CityId } from "@/lib/data";
import { setCity } from "@/lib/city";
import { useLang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** القاهرة / الجيزة / الإسكندرية — shared by Home and Explore. */
export function CitySwitcher({ city, className }: { city: CityId; className?: string }) {
  const { L, lang } = useLang();
  return (
    <div className={cn("inline-flex rounded-full border bg-card p-1 shadow-sm", className)} role="radiogroup" aria-label={L("المدينة", "City")}>
      {cities.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={city === c.id}
          onClick={() => setCity(c.id)}
          className={cn("h-9 rounded-full px-4 text-sm font-semibold transition-colors", city === c.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {c[lang]}
        </button>
      ))}
    </div>
  );
}
