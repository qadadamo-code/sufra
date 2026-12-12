/** Small hooks shared by the Partners & Trust screens. */
import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { useToast } from "@/ui";
import { now } from "./store";

/** the store clock, refreshed every minute (SLA countdowns) */
export function useNow(): string {
  const [t, setT] = useState(now);
  useEffect(() => {
    const id = window.setInterval(() => setT(now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return t;
}

/** who is acting (audit trail, four-eyes) */
export function useActor(): string {
  const s = useSession();
  return s.staff?.name || s.user?.email || "platform";
}

/** run an action; errors become a toast (messages from the rules are English: shown under a localized title) */
export function useRun() {
  const { L } = useT();
  const { toast } = useToast();
  return useCallback(
    <T,>(fn: () => T, ok?: string): T | undefined => {
      try {
        const r = fn();
        if (ok) toast({ title: ok, tone: "success" });
        return r;
      } catch (e) {
        toast({ title: L("مينفعش دلوقتي", "Not possible"), description: e instanceof Error ? e.message : String(e), tone: "error" });
        return undefined;
      }
    },
    [L, toast],
  );
}
