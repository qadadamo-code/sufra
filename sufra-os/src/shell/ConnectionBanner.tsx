/**
 * Two different problems, two different banners (src/lib/ux/connection):
 *  • offline — calm, informative: "you are offline, your work is saved on this device and syncs when the network is back".
 *    Shows how many changes are waiting; turns into a short "back online" note when the network returns.
 *  • session ended — needs action: "your sign-in ended, sign in again" with a button. Waiting does not fix it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { CloudOff, KeyRound, Wifi } from "lucide-react";
import { useSync } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { connState, sessionEnded, subscribeSession } from "@/lib/ux/connection";
import { cn } from "@/lib/cn";
import { Button, spring, useReduced } from "@/ui";

export function ConnectionBanner() {
  const s = useSync();
  const ended = useSyncExternalStore(subscribeSession, sessionEnded, sessionEnded);
  const { L } = useT();
  const nav = useNavigate();
  const reduced = useReduced();
  const state = connState({ online: s.online, error: s.error, ended });
  const [back, setBack] = useState(false);
  const was = useRef(state);
  useEffect(() => {
    if (was.current === "offline" && state === "ok") {
      setBack(true);
      const t = setTimeout(() => setBack(false), 2600);
      was.current = state;
      return () => clearTimeout(t);
    }
    was.current = state;
  }, [state]);
  const show = state !== "ok" || back;
  return (
    <AnimatePresence>
      {show ? (
        <motion.div
          key={state === "ok" ? "back" : state}
          role={state === "session-ended" ? "alert" : "status"}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: -12, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -8, transition: { duration: 0.15 } }}
          transition={spring.snappy}
          className="pointer-events-none fixed inset-x-0 top-2 z-[110] flex justify-center px-3"
        >
          <div
            className={cn(
              "pointer-events-auto flex max-w-xl items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-[13.5px] shadow-sf-lg backdrop-blur-xl",
              state === "session-ended" ? "border-danger/40 bg-danger-soft text-ink" : state === "offline" ? "border-warn/40 bg-surface/95 text-ink" : "border-ok/40 bg-surface/95 text-ink",
            )}
          >
            {state === "session-ended" ? (
              <>
                <KeyRound className="size-5 shrink-0 text-danger" aria-hidden />
                <span className="min-w-0 flex-1">
                  <b className="font-semibold">{L("انتهت جلستك", "Your session ended")}</b> — {L("سجّل دخول تاني عشان تكمّل. شغلك اللي ماتبعتش محفوظ على الجهاز.", "sign in again to continue. Unsent work is kept on this device.")}
                </span>
                <Button size="sm" variant="danger" onClick={() => nav("/login")}>
                  {L("سجّل دخول", "Sign in")}
                </Button>
              </>
            ) : state === "offline" ? (
              <>
                <CloudOff className="size-5 shrink-0 text-warn" aria-hidden />
                <span className="min-w-0 flex-1">
                  <b className="font-semibold">{L("مفيش نت", "You're offline")}</b> — {L("كمّل شغلك عادي، هيتزامن لوحده أول ما النت يرجع", "keep working, it syncs by itself when the network is back")}
                  {s.pending ? <span className="num ms-1 rounded-full bg-warn-soft px-1.5 text-[11.5px] font-bold text-warn">{s.pending}</span> : null}
                </span>
              </>
            ) : (
              <>
                <Wifi className="size-5 shrink-0 text-ok" aria-hidden />
                <span>{L("النت رجع — بنزامن", "Back online — syncing")}</span>
              </>
            )}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
