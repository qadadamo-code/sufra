import { useEffect, useState } from "react";

/**
 * true while the page scrolls DOWN past `after` px (hide the phone bars and the floating +), false as soon as it scrolls up
 * or nears the top. Uses one passive listener and rAF; small jitters (< `slack` px) are ignored.
 */
export function useHideOnScroll(after = 80, slack = 8): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let raf = 0;
    const on = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = window.scrollY;
        const d = y - last;
        if (Math.abs(d) < slack) return;
        setHidden(d > 0 && y > after);
        last = y;
      });
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      cancelAnimationFrame(raf);
    };
  }, [after, slack]);
  return hidden;
}

/** scroll the page (and the main column) back to the top — tap-to-top */
export function scrollToTop() {
  const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
}
