/**
 * The readable & audible menu (spec headline 1): every category and item has «اسمع», screen-reader labels, optional
 * auto-read on focus, large text / high contrast. Needs a GuestProvider above it.
 */
import { useMemo, useRef } from "react";
import { Accessibility, Contrast, Type, Volume2, VolumeX } from "lucide-react";
import type { Dialect, VoiceSettings } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { Switch } from "@/ui";
import { useGuest } from "@/modules/guest/ui/context";
import { fromGuestMenu } from "../lib/menuMatch";
import { ariaForItem, speakableCategory, speakableItem } from "../lib/tts";
import { SpeakButton } from "../ui/SpeakButton";
import { a11yStyle, useA11y, useDevicePrefs } from "../ui/prefs";
import { speaker } from "../ui/speech";

export function AudibleMenu({ settings, dialect, onPlayed }: { settings: VoiceSettings; dialect: Dialect; onPlayed?: (key: string) => void }) {
  const { L, lang } = useT();
  const { menu, venue } = useGuest();
  const vmenu = useMemo(() => fromGuestMenu(menu), [menu]);
  const [a11y] = useA11y(settings.a11y.defaultOn);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const opts = { dialect, readPrices: settings.menu.readPrices, readDescriptions: settings.menu.readDescriptions, readAllergens: settings.menu.readAllergens };
  const autoRead = a11y.on && (a11y.autoReadOnFocus || settings.a11y.autoReadOnFocus);

  if (!settings.menu.enabled) return null;
  return (
    <div style={a11yStyle(a11y)} className={cn("grid gap-6", a11y.on && a11y.highContrast && "[&_*]:!shadow-none")}>
      {vmenu.categories.map((c) => {
        const items = vmenu.items.filter((i) => i.categoryId === c.id);
        if (!items.length) return null;
        return (
          <section key={c.id} aria-labelledby={`vc-${c.id}`}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 id={`vc-${c.id}`} className="text-[20px]">
                {L(c.name.ar, c.name.en)}
              </h2>
              <SpeakButton variant="chip" speakKey={`cat:${c.id}`} label={L("اسمع القسم", "Hear section")} text={() => speakableCategory(vmenu, c.id, opts)} dialect={dialect} settings={settings} restaurantId={venue.restaurantId} onPlayed={() => onPlayed?.(`cat:${c.id}`)} />
            </div>
            <ul className="grid gap-2">
              {items.map((i) => (
                <li
                  key={i.id}
                  tabIndex={0}
                  aria-label={ariaForItem(i, vmenu.currency, lang)}
                  onFocus={() => {
                    if (!autoRead) return;
                    if (focusTimer.current) clearTimeout(focusTimer.current);
                    // name + price only on focus; the button reads the whole card
                    focusTimer.current = setTimeout(() => void speaker.speak({ key: `focus:${i.id}`, text: speakableItem(i, vmenu.currency, { ...opts, readDescriptions: false, readAllergens: false }), dialect, rate: settings.rate, provider: "browser" }), 350);
                  }}
                  className={cn("flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 outline-none focus-visible:border-primary focus-visible:shadow-[var(--sf-glow)]", !i.available && "opacity-60")}
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{L(i.name.ar, i.name.en)}</p>
                    {L(i.description.ar, i.description.en) ? <p className="line-clamp-2 text-[13px] text-muted">{L(i.description.ar, i.description.en)}</p> : null}
                    <p className="num mt-0.5 text-[14px] font-semibold">
                      {formatMoney(Math.round(i.price * 100_000), { lang })}
                      {!i.available ? <span className="ms-2 text-danger">{L("خلصان", "Sold out")}</span> : null}
                    </p>
                  </div>
                  <SpeakButton speakKey={`item:${i.id}`} itemId={i.id} text={() => speakableItem(i, vmenu.currency, opts)} dialect={dialect} settings={settings} restaurantId={venue.restaurantId} label={L(`اسمع ${i.name.ar}`, `Hear ${i.name.en}`)} variant="soft" onPlayed={() => onPlayed?.(`item:${i.id}`)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Device accessibility + voice toggles (never saved to the server). */
export function A11yPanel({ settings }: { settings: VoiceSettings }) {
  const { L } = useT();
  const [a, setA] = useA11y(settings.a11y.defaultOn);
  const [dev, setDev] = useDevicePrefs();
  return (
    <div className="grid gap-3 rounded-[20px] border border-line bg-surface p-4">
      <p className="flex items-center gap-2 font-bold">
        <Accessibility className="size-5 text-primary" aria-hidden /> {L("سهولة الوصول", "Accessibility")}
      </p>
      <Switch checked={a.on} onChange={(on) => setA({ on })} label={L("وضع سهولة الوصول", "Accessibility mode")} description={L("خط أكبر وأزرار أوضح", "Larger text and clearer controls")} />
      {a.on ? (
        <>
          <label className="grid gap-1 text-[13px]">
            <span className="flex items-center gap-1.5 font-semibold">
              <Type className="size-4" aria-hidden /> {L("حجم الخط", "Text size")} <span className="num">{Math.round(a.textScale * 100)}%</span>
            </span>
            <input type="range" min={1} max={1.6} step={0.05} value={a.textScale} onChange={(e) => setA({ textScale: Number(e.target.value) })} aria-label={L("حجم الخط", "Text size")} />
          </label>
          <Switch checked={a.highContrast} onChange={(highContrast) => setA({ highContrast })} label={<span className="inline-flex items-center gap-1.5"><Contrast className="size-4" aria-hidden />{L("تباين عالي", "High contrast")}</span>} />
          <Switch checked={a.autoReadOnFocus} onChange={(autoReadOnFocus) => setA({ autoReadOnFocus })} label={L("اقرا الصنف لما أقف عليه", "Read an item when focused")} />
        </>
      ) : null}
      <label className="grid gap-1 text-[13px]">
        <span className="font-semibold">
          {L("سرعة الصوت", "Speech speed")} <span className="num">{(dev.rate ?? settings.rate).toFixed(2)}×</span>
        </span>
        <input type="range" min={0.5} max={2} step={0.05} value={dev.rate ?? settings.rate} onChange={(e) => setDev({ rate: Number(e.target.value) })} aria-label={L("سرعة الصوت", "Speech speed")} />
      </label>
      <Switch checked={dev.muted} onChange={(muted) => (muted && speaker.stop(), setDev({ muted }))} label={<span className="inline-flex items-center gap-1.5">{dev.muted ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}{L("اكتم الصوت على الجهاز ده", "Mute on this device")}</span>} />
    </div>
  );
}
