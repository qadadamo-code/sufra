/** Opening screen: the Sufra mark is revealed through a drop of liquid glass, once per browser session. */
import { useEffect, useState } from "react";
import { SUFRA_BRASS, SUFRA_MARK_SVG } from "@/shell/logoPaths";
import { GlassIconReveal } from "./GlassIconReveal";

import { SPLASH_KEY as KEY } from "./splashGate";

// short: the app is ready behind it, so a long show only feels like waiting
const PLAY_MS = 2200;
const FADE_MS = 400;

function seen() {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function Splash() {
  const [phase, setPhase] = useState<"play" | "fade" | "done">(() => (seen() ? "done" : "play"));
  const logo = SUFRA_MARK_SVG;

  useEffect(() => {
    if (phase !== "play") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = window.setTimeout(() => setPhase("fade"), reduced ? 900 : PLAY_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  useEffect(() => {
    if (phase !== "fade") return;
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      /* private mode: the splash simply plays again next time */
    }
    const t = window.setTimeout(() => setPhase("done"), FADE_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === "done") return null;
  return (
    <div
      className="fixed inset-0 z-[200] bg-[#0e1412] transition-opacity ease-out"
      style={{ opacity: phase === "fade" ? 0 : 1, transitionDuration: `${FADE_MS}ms`, pointerEvents: phase === "fade" ? "none" : "auto" }}
      onClick={() => setPhase("fade")}
    >
      <GlassIconReveal
        logo={logo}
        label="Sufra"
        look="light"
        background="#0e1412"
        logoColor={SUFRA_BRASS}
        originalColors
        tileSize={300}
        logoScale={0.74}
        finalScale={0.92}
        loop={false}
        className="size-full"
      />
      <p dir="ltr" className="pointer-events-none absolute inset-x-0 bottom-[9svh] text-center text-[11px] font-bold tracking-[0.42em] text-[#e2a93c]/70">
        SUFRA OS
      </p>
    </div>
  );
}
