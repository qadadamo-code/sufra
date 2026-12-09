import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { pageQueryToRestore, rememberPageQuery, rememberPlace, rememberScroll, scrollToRestore } from "@/lib/ux/lastPlace";

/**
 * Reopen where you left off (src/lib/ux/lastPlace):
 *  • a page opened from the menu without a query gets its last filters/tab back (keys that open dialogs are never restored);
 *  • Back/Forward puts the scroll position back;
 *  • the device remembers the last place (the per-user screen on sign-in stays src/auth/lastScreen.ts).
 */
export function useLastPlace() {
  const loc = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  const path = loc.pathname;
  const restored = useRef<string | null>(null);

  // put the saved query back on a bare page (PUSH from the menu, or a fresh load)
  useLayoutEffect(() => {
    if (restored.current === path) return;
    restored.current = path;
    if (navType === "POP" && loc.search) return;
    const q = pageQueryToRestore(path, loc.search);
    if (q) navigate({ pathname: path, search: q, hash: loc.hash }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // remember the query and the place
  useEffect(() => {
    rememberPageQuery(path, loc.search);
    rememberPlace(path + loc.search);
  }, [path, loc.search]);

  // scroll: remember while you scroll, restore on Back/Forward
  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => rememberScroll(path, window.scrollY));
    };
    window.addEventListener("scroll", on, { passive: true });
    if (navType === "POP") {
      const y = scrollToRestore(path);
      if (y) {
        // the screen may still be loading: try a few frames
        let n = 0;
        const go = () => {
          window.scrollTo(0, y);
          if (Math.abs(window.scrollY - y) > 4 && n++ < 20) setTimeout(go, 60);
        };
        setTimeout(go, 30);
      }
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", on);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
}
