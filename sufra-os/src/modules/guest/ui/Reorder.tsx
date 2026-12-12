import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { loadJSON } from "@/lib/storage";
import { itemImage } from "../data/images";
import { favKey, favourites, type FavEntry } from "../favourites";
import { useGuest } from "./context";
import { Photo } from "./bits";

/** "اطلب تاني" strip — the dishes this phone ordered here before, one tap to add (same options) */
export function ReorderStrip() {
  const { L, loc, lang } = useT();
  const { slug, menu, add } = useGuest();
  const [entries] = useState<FavEntry[]>(() => loadJSON<FavEntry[]>(favKey(slug), []));
  const [added, setAdded] = useState<string[]>([]);
  const favs = favourites(entries, (id) => !!menu.items.find((i) => i.id === id && i.available));
  if (!favs.length) return null;
  return (
    <section aria-label={L("اطلب تاني", "Order again")}>
      <h2 className="mb-2 flex items-center gap-1.5 text-[15px] font-bold">
        <RotateCcw className="size-4 text-primary" /> {L("اطلب تاني", "Order again")}
      </h2>
      <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1">
        {favs.map((f) => {
          const it = menu.items.find((i) => i.id === f.itemId)!;
          const k = f.itemId + f.modifierIds.join();
          const done = added.includes(k);
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                add({ itemId: f.itemId, qty: 1, modifierIds: f.modifierIds.filter((m) => menu.modifiers.some((x) => x.id === m)), notes: "" });
                setAdded((a) => [...a, k]);
              }}
              className="flex w-52 shrink-0 items-center gap-2.5 rounded-2xl border border-line bg-surface p-2 text-start shadow-sf-sm transition active:scale-[0.98]"
            >
              <Photo src={itemImage(it)} alt="" className="size-12 shrink-0 rounded-xl" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold">{loc(it.name)}</span>
                <span className="num block text-[12px] text-muted">{done ? L("اتضاف ✓", "Added ✓") : formatMoney(it.price, { lang })}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
