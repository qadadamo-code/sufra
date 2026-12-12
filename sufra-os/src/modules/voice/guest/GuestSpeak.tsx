/**
 * Small pieces the Guest team's pages mount (additive): «اسمع القسم» next to a category title, «اسمع» in the item
 * sheet, and a mic link to the voice waiter (the smart waiter's `speakSlot`). Need a GuestProvider above them.
 */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Mic } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { useGuest } from "@/modules/guest/ui/context";
import { fromGuestMenu } from "../lib/menuMatch";
import { speakableCategory, speakableItem } from "../lib/tts";
import { SpeakButton } from "../ui/SpeakButton";
import { useGuestVoiceSettings } from "../ui/guestVoice";

function useGuestVoice() {
  const { menu, venue, slug, tableCode } = useGuest();
  const { lang } = useT();
  const vmenu = useMemo(() => fromGuestMenu(menu), [menu]);
  // the restaurant's saved voice settings (public allow-list), currency defaults until they load
  const settings = useGuestVoiceSettings(slug, tableCode, menu.restaurant.currency);
  const dialect = lang === "en" ? ("en" as const) : settings.dialect;
  return { vmenu, settings, dialect, restaurantId: venue.restaurantId };
}

export function CategorySpeak({ categoryId, className }: { categoryId: string; className?: string }) {
  const { L } = useT();
  const { vmenu, settings, dialect, restaurantId } = useGuestVoice();
  if (!settings.menu.enabled) return null;
  return <SpeakButton size="sm" className={className} speakKey={`cat:${categoryId}`} label={L("اسمع القسم", "Hear this section")} text={() => speakableCategory(vmenu, categoryId, { dialect, readPrices: settings.menu.readPrices })} dialect={dialect} settings={settings} restaurantId={restaurantId} />;
}

export function ItemSpeak({ itemId, className }: { itemId: string; className?: string }) {
  const { L } = useT();
  const { vmenu, settings, dialect, restaurantId } = useGuestVoice();
  const item = vmenu.items.find((i) => i.id === itemId);
  if (!item || !settings.menu.enabled) return null;
  return <SpeakButton variant="chip" className={className} speakKey={`item:${itemId}`} itemId={itemId} label={L("اسمع", "Listen")} text={() => speakableItem(item, vmenu.currency, { dialect, readPrices: settings.menu.readPrices, readDescriptions: settings.menu.readDescriptions, readAllergens: settings.menu.readAllergens })} dialect={dialect} settings={settings} restaurantId={restaurantId} />;
}

/** mic button for the smart waiter's composer: opens the voice waiter */
export function VoiceChatLink() {
  const { L } = useT();
  const { slug, tableCode } = useGuest();
  return (
    <Link to={tableCode ? `/r/${slug}/t/${tableCode}/voice` : `/r/${slug}/voice`} aria-label={L("كلّم الجرسون بصوتك", "Talk to the waiter by voice")} title={L("كلّم الجرسون بصوتك", "Talk to the waiter by voice")} className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft text-primary hover:bg-primary-soft/80">
      <Mic className="size-5" />
    </Link>
  );
}
