/**
 * Public voice page: /r/:slug/voice (online) and /r/:slug/t/:code/voice (at a table) — the audible menu, the voice
 * waiter and the device accessibility panel. Uses the restaurant's saved voice settings (public allow-list, branch dialect
 * for the table; currency defaults otherwise) and the guest's own device preferences. Sessions are logged as counts only
 * (transcript only when the restaurant enabled guest transcripts); no audio, nothing that identifies the guest.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, BookOpenText, Mic } from "lucide-react";
import type { Dialect } from "@/data/voiceTypes";
import { useT } from "@/i18n/i18n";
import { Tabs } from "@/ui";
import { GuestProvider, useGuest } from "@/modules/guest/ui/context";
import { GuestToggles } from "@/modules/guest/ui/bits";
import { useGuestSettings } from "@/modules/guest/waiter/SmartWaiter";
import { useRepo } from "@/data/hooks";
import { logGuestSession, useGuestVoiceSettings } from "../ui/guestVoice";
import { useA11y, useDevicePrefs } from "../ui/prefs";
import { A11yPanel, AudibleMenu } from "./AudibleMenu";
import { VoiceWaiter } from "./VoiceWaiter";

export default function VoiceGuestPage() {
  const { restaurantSlug = "", tableCode = "" } = useParams();
  return (
    <GuestProvider slug={restaurantSlug} tableCode={tableCode ? tableCode.toUpperCase() : null}>
      <VoiceGuestView />
    </GuestProvider>
  );
}

function VoiceGuestView() {
  const { L, loc, lang } = useT();
  const { slug, tableCode, menu, svc } = useGuest();
  const guestSettings = useGuestSettings(svc, slug);
  const repo = useRepo();
  // the restaurant's saved voice settings (guest_voice_settings, 0113), currency defaults until they load
  const settings = useGuestVoiceSettings(slug, tableCode, menu.restaurant.currency);
  const [dev] = useDevicePrefs();
  const [a11y, setA11y] = useA11y(settings.a11y.defaultOn);
  const dialect: Dialect = dev.dialect ?? (lang === "en" ? "en" : settings.dialect);
  const [tab, setTab] = useState<"talk" | "menu">("talk");
  const back = tableCode ? `/r/${slug}/t/${tableCode}` : `/r/${slug}`;

  // Alt+Shift+A toggles accessibility mode (spec 1.8)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && (e.key === "A" || e.key === "a")) setA11y({ on: !a11y.on });
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [a11y.on, setA11y]);

  return (
    <div className="mx-auto grid max-w-2xl gap-4 px-4 pb-24 pt-4">
      <header className="flex items-center gap-3">
        <Link to={back} className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-3" aria-label={L("رجوع للمنيو", "Back to the menu")}>
          <ArrowRight className="size-5 ltr:rotate-180" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[22px]">{loc(menu.restaurant.name)}</h1>
          <p className="text-[13px] text-muted">{tableCode ? L(`ترابيزة ${menu.table?.label ?? tableCode} · المنيو المسموع والجرسون الصوتي`, `Table ${menu.table?.label ?? tableCode} · Audible menu & voice waiter`) : L("المنيو المسموع والجرسون الصوتي", "Audible menu & voice waiter")}</p>
        </div>
        <GuestToggles />
      </header>
      <Tabs
        label={L("الصوت", "Voice")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "talk", label: L("اتكلم مع الجرسون", "Talk to the waiter"), icon: <Mic /> },
          { value: "menu", label: L("المنيو المسموع", "Audible menu"), icon: <BookOpenText /> },
        ]}
      />
      {tab === "talk" ? <VoiceWaiter mode={tableCode ? "table" : "online"} settings={settings} waiter={guestSettings.waiter} onSessionEnd={(st) => logGuestSession(repo, slug, tableCode, st, settings.chat.guestTranscripts)} /> : <AudibleMenu settings={settings} dialect={dialect} />}
      <A11yPanel settings={settings} />
    </div>
  );
}
