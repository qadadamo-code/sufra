/** Tour progress per person on this device + a tiny bus to start a tour from anywhere (user menu, help, ⌘K). */
import type { TourProgress, TourStatus } from "./model";

const key = (who: string) => `sufra.tour:${who || "anon"}`;
/** set by screenshots/tests and by "don't show tours" — no tour starts by itself */
export const TOUR_OFF_KEY = "sufra.tour.off";

export function readProgress(who: string): TourProgress {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(key(who)) ?? "{}") as TourProgress;
  } catch {
    return {};
  }
}
export function writeProgress(who: string, tourId: string, status: TourStatus, step: number) {
  const p = readProgress(who);
  p[tourId] = { status, step, at: Date.now() };
  try {
    globalThis.localStorage?.setItem(key(who), JSON.stringify(p));
  } catch {
    /* blocked */
  }
}
export function autoToursOff(): boolean {
  // automated browsers (screenshots, e2e) never get a tour on top of the screen
  if (typeof navigator !== "undefined" && navigator.webdriver) return true;
  try {
    return globalThis.localStorage?.getItem(TOUR_OFF_KEY) === "1";
  } catch {
    return true;
  }
}

type Start = { tourId?: string; restart?: boolean };
const subs = new Set<(s: Start) => void>();
/** start (or restart) a tour from anywhere; no id = the person's own tour */
export function startTour(s: Start = {}) {
  subs.forEach((f) => f(s));
}
export function onTourStart(f: (s: Start) => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
