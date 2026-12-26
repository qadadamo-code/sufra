import { cities, type CityId } from "@/lib/data";
import { setCity } from "@/lib/city";
import { useLang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const MAIN = ["cairo", "giza", "alex"];

/** القاهرة / الجيزة / الإسكندرية as buttons, every other governorate in a list — shared by Home and Explore. */
export function CitySwitcher({ city, className }: { city: CityId; className?: string }) {
  const { L, lang } = useLang();
  const main = cities.filter((c) => MAIN.includes(c.id));
  const others = cities.filter((c) => !MAIN.includes(c.id));
  const otherOn = others.some((c) => c.id === city);
  return (
    <div className={cn("inline-flex flex-wrap items-center gap-1 rounded-full border bg-card p-1 shadow-sm", className)} role="group" aria-label={L("المحافظة", "Governorate")}>
      {main.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={city === c.id}
          onClick={() => setCity(c.id)}
          className={cn("h-9 rounded-full px-4 text-sm font-semibold transition-colors", city === c.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {c[lang]}
        </button>
      ))}
      {others.length ? (
        <label className="relative">
          <span className="sr-only">{L("محافظات تانية", "Other governorates")}</span>
          <select
            value={otherOn ? city : ""}
            onChange={(e) => e.target.value && setCity(e.target.value)}
            className={cn(
              "h-9 max-w-[12rem] cursor-pointer appearance-none rounded-full bg-transparent pe-7 ps-4 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              otherOn ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <option value="" disabled>{L("محافظات تانية…", "Other governorates…")}</option>
            {others.map((c) => (
              <option key={c.id} value={c.id} className="bg-card text-foreground">{c[lang]}</option>
            ))}
          </select>
          <span aria-hidden className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[10px]">▾</span>
        </label>
      ) : null}
    </div>
  );
}
