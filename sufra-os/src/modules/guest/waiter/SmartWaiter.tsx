/**
 * Entry point used by the guest pages: loads the owner's settings, shows the launcher, and lazy-loads the chat
 * (so the QR page stays light on cheap phones — the chat code is only fetched on first tap).
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { DEFAULT_GUEST_SETTINGS, type GuestExperienceSettings } from "@/data/guestTypes";
import type { GuestService } from "../api/service";
import { waiterOn } from "./client";
import type { ServiceAction } from "./protocol";

const WaiterChat = lazy(() => import("./WaiterChat"));

/** the restaurant's guest-experience settings (defaults until loaded / when not set) */
export function useGuestSettings(svc: GuestService, slug: string): GuestExperienceSettings {
  const [s, setS] = useState<GuestExperienceSettings>(DEFAULT_GUEST_SETTINGS);
  useEffect(() => {
    let live = true;
    void svc.guestSettings(slug).then((v) => live && setS(v));
    return () => {
      live = false;
    };
  }, [svc, slug]);
  return s;
}

export function SmartWaiter({ mode, settings, offset = 0, onService, speakSlot, loyaltySlot }: { mode: "table" | "online"; settings: GuestExperienceSettings; offset?: number; onService?: (a: ServiceAction) => Promise<boolean>; speakSlot?: ReactNode; loyaltySlot?: ReactNode }) {
  const { L } = useT();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (!waiterOn(settings.waiter, mode)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
        style={{ bottom: `calc(env(safe-area-inset-bottom) + ${offset + 84}px)` }}
        className="fixed end-4 z-30 flex h-12 items-center gap-2 rounded-full bg-[linear-gradient(135deg,var(--sf-primary),color-mix(in_srgb,var(--sf-primary)_55%,var(--sf-brass)))] ps-3 pe-4 text-[14px] font-bold text-white shadow-sf-lg transition active:scale-95"
      >
        <Sparkles className="size-5" aria-hidden />
        {L("الجرسون الذكي", "Smart waiter")}
      </button>
      {loaded ? (
        <Suspense fallback={null}>
          <WaiterChat open={open} onClose={() => setOpen(false)} mode={mode} settings={settings.waiter} onService={onService} speakSlot={speakSlot} loyaltySlot={loyaltySlot} />
        </Suspense>
      ) : null}
    </>
  );
}
