/**
 * Security: an email (owner/manager) session left open on a shared screen locks back to the PIN screen after
 * `settings.security.idleLockMin` idle minutes (default 120). PIN sessions keep their own pause (autoLockMinutes).
 */
import { useEffect } from "react";
import { useLive } from "@/data/hooks";
import { useSession } from "./session";

export const EMAIL_IDLE_DEFAULT_MIN = 120;

export function idleMinutes(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 720) : EMAIL_IDLE_DEFAULT_MIN;
}

export function useEmailIdleLock() {
  const s = useSession();
  const settings = useLive("settings").data[0];
  const minutes = idleMinutes(settings?.security?.idleLockMin);
  useEffect(() => {
    if (s.method !== "password") return;
    let timer: ReturnType<typeof setTimeout>;
    let last = Date.now();
    const fire = () => s.lock();
    const arm = () => {
      last = Date.now();
      clearTimeout(timer);
      timer = setTimeout(fire, minutes * 60_000);
    };
    // a laptop that slept: timers don't run while asleep, so check the wall clock when the tab comes back
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - last > minutes * 60_000) fire();
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    arm();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, arm));
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [s.method, minutes]); // eslint-disable-line react-hooks/exhaustive-deps
}
