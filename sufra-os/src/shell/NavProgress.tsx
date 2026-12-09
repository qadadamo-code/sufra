/**
 * NavProgress — a thin brass bar at the very top that moves the instant you press a link (src/lib/ux/navProgress).
 * Starts on pointerdown of an in-app link (before the router even reacts), and on every route change; a lazy screen's
 * Suspense fallback holds it until its code is in. Reduced motion: a static bar while loading.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { navDone, navHold, navStart, navState, subscribeNav } from "@/lib/ux/navProgress";
import { useReduced } from "@/ui";

export function NavProgress() {
  const s = useSyncExternalStore(subscribeNav, navState, navState);
  const reduced = useReduced();
  const loc = useLocation();
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    navStart();
  }, [loc.pathname]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      navStart();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, []);
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[130] h-[3px] overflow-hidden">
      <div
        key={s.started}
        className="h-full origin-[100%_50%] bg-[linear-gradient(90deg,var(--sf-brass),var(--sf-primary))] shadow-[0_0_10px_var(--sf-brass)] ltr:origin-[0%_50%]"
        style={
          s.active
            ? { opacity: 1, transform: reduced ? "scaleX(0.6)" : undefined, animation: reduced ? undefined : "sf-nav-run 2.4s cubic-bezier(0.1, 0.7, 0.2, 1) forwards" }
            : { opacity: 0, transform: "scaleX(1)", transition: "transform 180ms ease-out, opacity 260ms 160ms ease-out" }
        }
      />
    </div>
  );
}

/** Put inside a Suspense fallback: holds the bar while the screen loads. */
export function useNavHold() {
  useEffect(() => navHold(), []);
}

export { navDone };
